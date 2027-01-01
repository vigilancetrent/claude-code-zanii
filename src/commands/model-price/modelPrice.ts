import type { LocalCommandCall } from '../../types/command.js'
import {
  getSettingsForSource,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'

import { type ModelPrice, parseModelPriceArgs } from './parseModelPrice.js'

export function saveModelPrice(model: string, price: ModelPrice): string {
  const modelId = model.trim()
  if (!modelId) return 'No model id was given.'
  const existing = getSettingsForSource('userSettings')?.modelPricing ?? {}
  const { error } = updateSettingsForSource('userSettings', {
    modelPricing: { ...existing, [modelId]: price },
  })
  if (error) return `Could not save the price: ${error.message}`
  return `Price saved for ${modelId}: $${price.input} input and $${price.output} output per million tokens. It is stored as modelPricing in your user settings and counts from the next model request.`
}

export const call: LocalCommandCall = async (args, context) => {
  const parsed = parseModelPriceArgs(args)
  if ('error' in parsed) return { type: 'text', value: parsed.error }
  return {
    type: 'text',
    value: saveModelPrice(context.options.mainLoopModel, parsed),
  }
}
