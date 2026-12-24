import { getMcpConfigByName } from '../../services/mcp/config.js'
import { ZANII_CONNECT_SERVER_NAME } from '../../services/mcp/zaniiConnect.js'
import { logForDebugging } from '../../utils/debug.js'
import { parseFrontmatter } from '../../utils/frontmatterParser.js'
import { registerBundledSkill } from '../bundledSkills.js'
import { SKILL_FILES, SKILL_MD } from './zaniiConnectContent.js'

const { frontmatter, content: SKILL_BODY } = parseFrontmatter(SKILL_MD)

const DESCRIPTION =
  typeof frontmatter.description === 'string'
    ? frontmatter.description
    : 'Act in linked SaaS apps through the Zanii Connect MCP server.'

export function isZaniiConnectSkillAvailable(): boolean {
  try {
    return getMcpConfigByName(ZANII_CONNECT_SERVER_NAME) !== null
  } catch (error) {
    logForDebugging(`[zanii-connect] availability check failed: ${error}`, {
      level: 'error',
    })
    return false
  }
}

export function registerZaniiConnectSkill(): void {
  registerBundledSkill({
    name: 'zanii-connect',
    description: DESCRIPTION,
    userInvocable: true,
    isEnabled: isZaniiConnectSkillAvailable,
    files: SKILL_FILES,
    async getPromptForCommand(args) {
      const parts: string[] = [SKILL_BODY.trimStart()]
      if (args) {
        parts.push(`## User Request\n\n${args}`)
      }
      return [{ type: 'text', text: parts.join('\n\n') }]
    },
  })
}
