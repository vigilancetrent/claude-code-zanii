import type { WorkflowInput } from '@claude-code-best/workflow-engine'

const MAX_SCRIPT_PREVIEW_LINES = 12

export type WorkflowCallSummary = {
  source: string
  scriptPreview: string
  hiddenLineCount: number
}

export function workflowSource(input: Partial<WorkflowInput>): string {
  if (input.resumeFromRunId && !input.script && !input.scriptPath) {
    return `resume run ${input.resumeFromRunId}`
  }
  if (input.name) return `saved workflow "${input.name}"`
  if (input.scriptPath) return `script file ${input.scriptPath}`
  if (input.script) return 'script written by the model'
  return 'unknown source'
}

export function summarizeWorkflowCall(
  input: Partial<WorkflowInput>,
): WorkflowCallSummary {
  const lines = (input.script ?? '').split('\n')
  const shown = lines.slice(0, MAX_SCRIPT_PREVIEW_LINES)
  return {
    source: workflowSource(input),
    scriptPreview: input.script ? shown.join('\n') : '',
    hiddenLineCount: Math.max(0, lines.length - shown.length),
  }
}

export function workflowClassifierInput(input: Partial<WorkflowInput>): string {
  const header = `Workflow: run JavaScript inside the agent process, from ${workflowSource(input)}`
  return input.script ? `${header}\n${input.script}` : header
}
