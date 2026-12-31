export type Edit = { file: string; find: string; put: string }

export type WrongAnswer = { name: string; edits: Edit[] }

export type Reference = {
  files: Record<string, string>
  removed?: string[]
  wrong: WrongAnswer[]
}
