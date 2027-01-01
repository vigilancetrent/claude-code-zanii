export const PROMPT_SECTIONS = [
  'identity',
  'system',
  'doing_tasks',
  'safety',
  'using_your_tools',
  'output_efficiency',
  'working_style',
  'lessons',
  'grant_rules',
  'mode_persona',
  'session_guidance',
  'repo_map',
  'frontend_verification',
  'focus_mode',
  'session_goal',
  'model_notes',
  'memory',
  'ant_model_override',
  'env_info_simple',
  'language',
  'output_style',
  'mcp_instructions',
  'scratchpad',
  'summarize_tool_results',
  'token_budget',
  'brief',
  'unattended_rules',
] as const

export type PromptSectionName = (typeof PROMPT_SECTIONS)[number]

const ALWAYS_INCLUDED = new Set<string>([
  'identity',
  'system',
  'safety',
  'lessons',
  'grant_rules',
  'unattended_rules',
] satisfies PromptSectionName[])

export function isSectionChosen(
  name: string,
  chosen: readonly string[] | null | undefined,
): boolean {
  return !chosen || ALWAYS_INCLUDED.has(name) || chosen.includes(name)
}
