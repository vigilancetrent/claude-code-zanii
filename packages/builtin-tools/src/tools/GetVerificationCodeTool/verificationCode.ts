export const VERIFICATION_EMAIL_MAX_AGE_MINUTES = 5

const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.nz',
  'org.nz',
  'co.jp',
  'ne.jp',
  'or.jp',
  'co.kr',
  'co.in',
  'net.in',
  'org.in',
  'co.za',
  'com.br',
  'com.mx',
  'com.ar',
  'com.cn',
  'com.hk',
  'com.sg',
  'com.my',
  'com.tr',
  'com.tw',
  'com.sa',
  'com.eg',
  'com.pk',
  'co.il',
  'co.id',
  'co.th',
  'com.ph',
  'com.vn',
  'com.ua',
  'com.pl',
  'co.ae',
])

const KEYWORD_PATTERN =
  /\b(?:code|codes|verification|verify|otp|one[\s-]?time|passcode|pin|security code|login code|sign[\s-]?in code)\b/gi
const KEYWORD_WINDOW_CHARS = 60
const DIGIT_CODE_PATTERN =
  /(?<![A-Za-z\d.,:/$£€¥+#-])(?<!\d[ \t])\d{4,8}(?![A-Za-z\d%]|[ \t.,:/-]\d)/g
const GROUPED_DIGIT_CODE_PATTERN =
  /(?<![A-Za-z\d.,:/$£€¥+#-])(?<!\d[ \t])\d{3}[ -]\d{3}(?![A-Za-z\d%]|[ \t.,:/-]\d)/g
const ALPHANUMERIC_CODE_PATTERN =
  /(?<![A-Za-z0-9-])[A-Z0-9]{6,8}(?![A-Za-z0-9-])/g
const URL_PATTERN = /\bhttps?:\/\/\S+|\bwww\.\S+/gi
const HTML_TAG_PATTERN = /<[^>]*>/g
const EMAIL_ADDRESS_PATTERN = /\S+@\S+/g
const YEAR_MIN = 1900
const YEAR_MAX = 2099

export function registrableDomain(url: string): string | null {
  let hostname: string
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    hostname = parsed.hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return null
  }
  return registrableDomainOfHost(hostname)
}

export function registrableDomainOfHost(host: string): string | null {
  const hostname = host.toLowerCase().replace(/\.$/, '')
  if (!/^[a-z0-9.-]+$/.test(hostname)) return null
  if (/^[\d.]+$/.test(hostname)) return null
  const labels = hostname.split('.')
  if (labels.length < 2 || labels.some(label => label.length === 0)) return null
  const lastTwo = labels.slice(-2).join('.')
  if (MULTI_LABEL_PUBLIC_SUFFIXES.has(lastTwo)) {
    if (labels.length < 3) return null
    return labels.slice(-3).join('.')
  }
  return lastTwo
}

export function senderAddressDomain(from: string): string | null {
  const bracketed = from.match(/<([^<>\s]+)>/)
  const address = (bracketed ? bracketed[1] : from.trim()) ?? ''
  const atIndex = address.lastIndexOf('@')
  if (atIndex <= 0 || atIndex === address.length - 1) return null
  const domain = address
    .slice(atIndex + 1)
    .toLowerCase()
    .replace(/\.$/, '')
  if (!/^[a-z0-9.-]+$/.test(domain)) return null
  return domain
}

export function senderMatchesDomain(
  senderDomain: string,
  siteDomain: string,
): boolean {
  const sender = senderDomain.toLowerCase()
  const site = siteDomain.toLowerCase()
  return sender === site || sender.endsWith(`.${site}`)
}

function isYear(token: string): boolean {
  if (token.length !== 4) return false
  const value = Number(token)
  return value >= YEAR_MIN && value <= YEAR_MAX
}

function cleanText(text: string): string {
  return text
    .replace(HTML_TAG_PATTERN, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(URL_PATTERN, ' ')
    .replace(EMAIL_ADDRESS_PATTERN, ' ')
}

function keywordPositions(text: string): number[] {
  return [...text.matchAll(KEYWORD_PATTERN)].map(match => match.index ?? 0)
}

function isNearKeyword(index: number, length: number, keywords: number[]) {
  return keywords.some(
    position =>
      position >= index - KEYWORD_WINDOW_CHARS &&
      position <= index + length + KEYWORD_WINDOW_CHARS,
  )
}

function collectCandidates(text: string): Set<string> {
  const cleaned = cleanText(text)
  const keywords = keywordPositions(cleaned)
  const found = new Set<string>()
  if (keywords.length === 0) return found
  for (const match of cleaned.matchAll(DIGIT_CODE_PATTERN)) {
    const token = match[0]
    if (isYear(token)) continue
    if (isNearKeyword(match.index ?? 0, token.length, keywords))
      found.add(token)
  }
  for (const match of cleaned.matchAll(GROUPED_DIGIT_CODE_PATTERN)) {
    if (isNearKeyword(match.index ?? 0, match[0].length, keywords))
      found.add(match[0].replace(/[\s-]/g, ''))
  }
  for (const match of cleaned.matchAll(ALPHANUMERIC_CODE_PATTERN)) {
    const token = match[0]
    if (!/\d/.test(token) || !/[A-Z]/.test(token)) continue
    if (isNearKeyword(match.index ?? 0, token.length, keywords))
      found.add(token)
  }
  return found
}

export type CodeExtraction =
  | { kind: 'one'; code: string }
  | { kind: 'none' }
  | { kind: 'ambiguous' }

export function extractVerificationCode(texts: string[]): CodeExtraction {
  const codes = new Set<string>()
  for (const text of texts) {
    for (const code of collectCandidates(text)) codes.add(code)
  }
  if (codes.size === 0) return { kind: 'none' }
  if (codes.size > 1) return { kind: 'ambiguous' }
  const [code] = [...codes]
  return code ? { kind: 'one', code } : { kind: 'none' }
}
