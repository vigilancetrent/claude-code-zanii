import { getOriginalCwd, getSessionId } from 'src/bootstrap/state.js'
import { buildTool, type ToolDef } from 'src/Tool.js'
import { lazySchema } from 'src/utils/lazySchema.js'
import { getProjectDir } from 'src/utils/sessionStorage.js'
import { z } from 'zod/v4'
import { type SessionMatch, searchSessions } from './searchSessions.js'

const DESCRIPTION =
  'Search earlier chats of this project by words. Use it when the user refers to earlier work, or to find how a problem was solved before. It returns short excerpts with the date. They show what was said then, so check the current code before you rely on them.'

const inputSchema = lazySchema(() =>
  z.strictObject({
    query: z.string().min(2).describe('Words to look for'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5)
      .describe('Most chats to return (default 5)'),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>
type Output = { matches: SessionMatch[] }

export const SessionSearchTool = buildTool({
  name: 'SessionSearch',
  searchHint: 'search past chats history earlier conversations',
  maxResultSizeChars: 20_000,
  isReadOnly: () => true,
  isConcurrencySafe: () => true,
  userFacingName: () => 'Search past chats',
  async description() {
    return DESCRIPTION
  },
  async prompt() {
    return DESCRIPTION
  },
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  renderToolUseMessage: (input: { query?: string }) => input.query ?? '',
  async call({ query, limit }: z.output<InputSchema>) {
    const matches = await searchSessions(
      getProjectDir(getOriginalCwd()),
      query,
      limit,
      getSessionId(),
    )
    return { data: { matches } }
  },
  mapToolResultToToolResultBlockParam: ({ matches }: Output, id: string) => ({
    type: 'tool_result',
    tool_use_id: id,
    content: matches.length
      ? matches
          .map(
            match =>
              `${match.date} ${match.role} (chat ${match.session})\n${match.excerpt}`,
          )
          .join('\n\n')
      : 'No earlier chat in this project matches.',
  }),
} as unknown as ToolDef<InputSchema, Output>)
