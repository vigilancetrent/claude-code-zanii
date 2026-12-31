import { afterEach, describe, expect, test } from 'bun:test'
import { clearBundledSkills, getBundledSkills } from '../../bundledSkills.js'
import {
  buildConductorJobPrompt,
  CONDUCTOR_JOB_SKILL_NAME,
  registerConductorJobSkill,
} from '../conductorJob.js'

const previousHome = process.env.CCZ_CONDUCTOR_HOME

afterEach(() => {
  clearBundledSkills()
  if (previousHome === undefined) delete process.env.CCZ_CONDUCTOR_HOME
  else process.env.CCZ_CONDUCTOR_HOME = previousHome
})

function registeredNames(): string[] {
  return getBundledSkills().map(command => command.name)
}

describe('conductor-job skill', () => {
  test('does not exist without CCZ_CONDUCTOR_HOME', () => {
    delete process.env.CCZ_CONDUCTOR_HOME
    registerConductorJobSkill()
    expect(registeredNames()).not.toContain(CONDUCTOR_JOB_SKILL_NAME)
  })

  test('is registered when CCZ_CONDUCTOR_HOME is set', () => {
    process.env.CCZ_CONDUCTOR_HOME = '/opt/conductor'
    registerConductorJobSkill()
    expect(registeredNames()).toContain(CONDUCTOR_JOB_SKILL_NAME)
  })

  test('prompt names both commands and the verified_done rule', () => {
    const prompt = buildConductorJobPrompt('/opt/conductor', 'run the tests')
    expect(prompt).toContain('python -m conductor_app submit --json <file>')
    expect(prompt).toContain('python -m conductor_app verdict <job_id> --json')
    expect(prompt).toContain('`verified_done`')
    expect(prompt).toContain('run the tests')
  })
})
