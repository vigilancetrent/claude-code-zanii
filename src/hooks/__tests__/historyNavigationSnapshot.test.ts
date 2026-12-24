import { describe, expect, test } from 'bun:test'
import {
  saveHistoryNavigation,
  takeHistoryNavigation,
} from '../historyNavigationSnapshot.js'

const draft = {
  display: 'half written',
  pastedContents: {},
  mode: 'prompt' as const,
}

describe('historyNavigationSnapshot', () => {
  test('keeps the draft across a prompt remount once', () => {
    saveHistoryNavigation({
      index: 1,
      draft,
      cache: [{ display: 'older', pastedContents: {} }],
      cacheModeFilter: undefined,
      initialModeFilter: undefined,
    })
    expect(takeHistoryNavigation()?.draft).toBe(draft)
    expect(takeHistoryNavigation()).toBeUndefined()
  })

  test('saves nothing when not browsing history', () => {
    saveHistoryNavigation({
      index: 0,
      draft,
      cache: [],
      cacheModeFilter: undefined,
      initialModeFilter: undefined,
    })
    expect(takeHistoryNavigation()).toBeUndefined()
  })
})
