import readmeMd from '../../../skills/zanii-connect/README.md'
import actionsMd from '../../../skills/zanii-connect/reference/actions.md'
import apiMd from '../../../skills/zanii-connect/reference/api.md'
import mcpMd from '../../../skills/zanii-connect/reference/mcp.md'
import patternsMd from '../../../skills/zanii-connect/reference/patterns.md'
import sdkMd from '../../../skills/zanii-connect/reference/sdk.md'
import skillMd from '../../../skills/zanii-connect/SKILL.md'

export const SKILL_MD: string = skillMd

export const SKILL_FILES: Record<string, string> = {
  'README.md': readmeMd,
  'reference/actions.md': actionsMd,
  'reference/api.md': apiMd,
  'reference/mcp.md': mcpMd,
  'reference/patterns.md': patternsMd,
  'reference/sdk.md': sdkMd,
}
