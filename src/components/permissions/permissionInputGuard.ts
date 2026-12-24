export const PERMISSION_INPUT_GUARD_MS = 400

export function createPermissionInputGuard(
  shownAtMs: number,
  now: () => number = Date.now,
) {
  return <Args extends unknown[]>(callback: (...args: Args) => void) =>
    (...args: Args): void => {
      if (now() - shownAtMs < PERMISSION_INPUT_GUARD_MS) return
      callback(...args)
    }
}
