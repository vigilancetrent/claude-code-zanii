import {
  LOW_SCREENSHOT_QUALITY,
  MAX_SCREENSHOT_BASE64_CHARS,
  MAX_SCREENSHOT_WIDTH,
  SCREENSHOT_QUALITY,
} from './config.js'
import { cdp } from './debugger.js'

export async function viewport(tabId) {
  const { result } = await cdp(tabId, 'Runtime.evaluate', {
    expression:
      'JSON.stringify({width: innerWidth, height: innerHeight, ratio: devicePixelRatio, scrollX, scrollY})',
    returnByValue: true,
  })
  const size = JSON.parse(result.value)
  if (!size.width || !size.height)
    throw new Error(
      'The tab has no visible area yet. Wait a second and try again.',
    )
  return { ...size, scale: Math.min(1, MAX_SCREENSHOT_WIDTH / size.width) }
}

export function toPagePixels(values, scale) {
  return Array.isArray(values) ? values.map(value => value / scale) : values
}

export async function screenshot(tabId, region) {
  const { width, height, ratio, scale, scrollX, scrollY } =
    await viewport(tabId)
  const [x0, y0, x1, y1] = region ?? [0, 0, width, height]
  const capture = quality =>
    cdp(tabId, 'Page.captureScreenshot', {
      format: 'jpeg',
      quality,
      clip: {
        x: x0 + scrollX,
        y: y0 + scrollY,
        width: x1 - x0,
        height: y1 - y0,
        scale: region ? 1 : scale / ratio,
      },
    })
  const first = await capture(SCREENSHOT_QUALITY)
  const isTooLarge = first.data.length > MAX_SCREENSHOT_BASE64_CHARS
  const { data } = isTooLarge ? await capture(LOW_SCREENSHOT_QUALITY) : first
  const caption = region
    ? 'Zoomed region, shown larger than in the screenshot.'
    : `Screenshot ${Math.round(width * scale)}x${Math.round(height * scale)}. Image pixels are click coordinates.`
  return {
    content: [
      { type: 'text', text: caption },
      {
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data },
      },
    ],
  }
}
