export function withoutQuery(url) {
  try {
    const { origin, pathname } = new URL(url)
    return `${origin}${pathname}`
  } catch {
    return 'a page'
  }
}
