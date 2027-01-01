import { getHelperModelWarnings } from 'src/utils/model/helperModels.js'
import { useStartupNotification } from './useStartupNotification.js'

const HELPER_MODEL_WARNING_TIMEOUT_MS = 20000

export function useHelperModelWarnings(): void {
  useStartupNotification(async () => {
    const warnings = await getHelperModelWarnings()
    return warnings.map((text, index) => ({
      key: `helper-model-not-served-${index}`,
      text,
      color: 'warning' as const,
      priority: 'high' as const,
      timeoutMs: HELPER_MODEL_WARNING_TIMEOUT_MS,
    }))
  })
}
