import { getInitialSettings } from '../../utils/settings/settings.js'
import { resolveGoalMaxRounds } from './goalState.js'

export function getGoalMaxRounds(): number {
  return resolveGoalMaxRounds(getInitialSettings().goalContinuationMaxRounds)
}
