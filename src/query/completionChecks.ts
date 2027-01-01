import { isEnvTruthy } from '../utils/envUtils.js'
import { isLeanMode } from '../utils/model/leanMode.js'

export function wantsFinalCheck(): boolean {
  return isLeanMode() || isEnvTruthy(process.env.CCZ_FINAL_CHECK)
}

export function wantsMainEvidenceCheck(): boolean {
  return isEnvTruthy(process.env.CCZ_MAIN_EVIDENCE_CHECK)
}
