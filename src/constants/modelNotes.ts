import { activeServerProfile } from '../utils/model/serverProfile.js'

const OPEN_MODEL = /qwen|glm|deepseek|llama|mistral|gemma|mimo|gpt-oss/i

const OPEN_MODEL_NOTES = `# Working notes for this model
- Call tools by their exact names and give every argument as valid JSON of the right type.
- Create and change files with Write and Edit, not with shell redirection or heredocs. Read a file before you change it.
- Think as much as the step needs, then act. When a question about behaviour can be answered by running the code, run it instead of reasoning it out.
- Once the code does what was asked and a check has passed, stop. Do not rewrite working code or test the same thing again.
- If a command is refused or fails twice for the same reason, use a different way.
- Before you finish, compare the result with each point of the request.`

export function getModelNotes(model: string): string | null {
  const own = activeServerProfile()?.notes?.trim()
  const notes = OPEN_MODEL.test(model) ? OPEN_MODEL_NOTES : null
  return [notes, own].filter(Boolean).join('\n\n') || null
}
