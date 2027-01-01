import { isAbsolute } from 'path'
import { buildTool, type ToolDef } from 'src/Tool.js'
import type { ToolUseContext, ValidationResult } from 'src/Tool.js'
import type { CanUseToolFn } from 'src/hooks/useCanUseTool.js'
import type { AssistantMessage } from 'src/types/message.js'
import { matchingRuleForInput } from 'src/utils/permissions/filesystem.js'
import { recordHarnessEvent } from 'src/utils/harnessEvents.js'
import { lazySchema } from 'src/utils/lazySchema.js'
import { isLeanMode } from 'src/utils/model/leanMode.js'
import { expandPath } from 'src/utils/path.js'
import { readFileSyncWithMetadata } from 'src/utils/fileRead.js'
import { semanticBoolean } from 'src/utils/semanticBoolean.js'
import { z } from 'zod/v4'
import { missingTextHint } from '../FileEditTool/closestText.js'
import { FileEditTool } from '../FileEditTool/FileEditTool.js'
import type { FileEditOutput } from '../FileEditTool/types.js'
import { matchEdit } from '../FileEditTool/editRepair.js'
import { applyEditToFile } from '../FileEditTool/utils.js'

export const MULTI_EDIT_TOOL_NAME = 'MultiEdit'
const MAX_EDITS = 50
const DESCRIPTION =
  'Make several exact replacements in one file in one call. The edits run in order and each one sees the result of the ones before it. If one edit does not match, nothing is changed. Read the file first.'

const inputSchema = lazySchema(() =>
  z.strictObject({
    file_path: z.string().describe('The absolute path to the file to modify'),
    edits: z
      .array(
        z.strictObject({
          old_string: z.string().min(1).describe('The exact text to replace'),
          new_string: z.string().describe('The new text'),
          replace_all: semanticBoolean(
            z.boolean().default(false).optional(),
          ).describe('Replace every occurrence (default false)'),
        }),
      )
      .min(1)
      .max(MAX_EDITS)
      .describe('The replacements, in order'),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>
type Input = z.output<InputSchema>
type EditResult =
  | { ok: true; content: string; notes: string[] }
  | { ok: false; message: string }

export function applyEdits(
  original: string,
  edits: Input['edits'],
): EditResult {
  let content = original
  const notes: string[] = []
  for (const [index, edit] of edits.entries()) {
    const fail = (reason: string): EditResult => ({
      ok: false,
      message: `Edit ${index + 1} of ${edits.length} was not applied, so nothing was changed. ${reason}`,
    })
    const matched = matchEdit(content, edit.old_string, edit.new_string)
    if (!matched)
      return fail(
        `Its old_string was not found. ${missingTextHint(content, edit.old_string, edit.new_string)}`,
      )
    const oldText = matched.oldString
    if (matched.note) notes.push(`edit ${index + 1} ${matched.note}`)
    const matches = content.split(oldText).length - 1
    if (matches > 1 && !edit.replace_all)
      return fail(
        `Its old_string appears ${matches} times. Add surrounding lines so it matches once, or set replace_all.`,
      )
    content = applyEditToFile(
      content,
      oldText,
      matched.newString,
      edit.replace_all ?? false,
    )
  }
  return content === original
    ? { ok: false, message: 'The edits do not change the file.' }
    : { ok: true, content, notes }
}

function toSingleEdit(input: Input) {
  const { content } = readFileSyncWithMetadata(expandPath(input.file_path))
  const result = applyEdits(content, input.edits)
  return result.ok
    ? {
        ok: true as const,
        notes: result.notes,
        edit: {
          file_path: input.file_path,
          old_string: content,
          new_string: result.content,
          replace_all: false,
        },
      }
    : result
}

export const MultiEditTool = buildTool({
  name: MULTI_EDIT_TOOL_NAME,
  searchHint: 'several replacements in one file',
  maxResultSizeChars: 100_000,
  isEnabled: () => isLeanMode(),
  async description() {
    return DESCRIPTION
  },
  async prompt() {
    return DESCRIPTION
  },
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  userFacingName: () => 'Update',
  getPath: (input: Input) => input.file_path,
  toAutoClassifierInput: (input: Input) =>
    `${input.file_path}: ${input.edits.map(edit => edit.new_string).join('\n')}`,
  backfillObservableInput(input: Record<string, unknown>) {
    if (typeof input.file_path === 'string')
      input.file_path = expandPath(input.file_path)
  },
  async checkPermissions(input: Input, context: ToolUseContext) {
    const decision = await FileEditTool.checkPermissions(
      { ...input, old_string: '', new_string: '' } as never,
      context,
    )
    return decision.behavior === 'allow'
      ? { ...decision, updatedInput: input }
      : decision
  },
  async validateInput(
    input: Input,
    context: ToolUseContext,
  ): Promise<ValidationResult> {
    const fullPath = expandPath(input.file_path)
    if (/^(?:\\\\|\/\/)/.test(fullPath) || !isAbsolute(fullPath))
      return { result: false, message: 'Use a local file path.', errorCode: 1 }
    const denied = matchingRuleForInput(
      fullPath,
      context.getAppState().toolPermissionContext,
      'edit',
      'deny',
    )
    if (denied)
      return {
        result: false,
        message:
          'File is in a directory that is denied by your permission settings.',
        errorCode: 4,
      }
    try {
      const single = toSingleEdit(input)
      if (!single.ok)
        return { result: false, message: single.message, errorCode: 2 }
      const checked = await FileEditTool.validateInput!(
        single.edit as never,
        context,
      )
      return checked
    } catch (error) {
      return {
        result: false,
        message: `The file could not be read: ${error instanceof Error ? error.message : String(error)}`,
        errorCode: 3,
      }
    }
  },
  async call(
    input: Input,
    context: ToolUseContext,
    canUseTool: CanUseToolFn,
    parent: AssistantMessage,
  ) {
    const single = toSingleEdit(input)
    if (!single.ok) throw new Error(single.message)
    const result = await FileEditTool.call(
      single.edit as never,
      context,
      canUseTool,
      parent,
    )
    if (single.notes.length === 0) return result
    for (const note of single.notes)
      recordHarnessEvent(
        'edit_repaired',
        `${note} model=${context.options.mainLoopModel}`,
      )
    return {
      ...result,
      data: { ...result.data, matchNote: single.notes.join('; ') },
    }
  },
  renderToolUseMessage(input: Partial<Input>) {
    return `${input.file_path ?? ''} (${input.edits?.length ?? 0} edits)`
  },
  renderToolResultMessage: FileEditTool.renderToolResultMessage as never,
  mapToolResultToToolResultBlockParam: (data: FileEditOutput, id: string) =>
    FileEditTool.mapToolResultToToolResultBlockParam(data as never, id),
} as unknown as ToolDef<InputSchema, FileEditOutput>)
