import { describe, expect, test } from 'bun:test'
import { computeWheelStep, initWheelAccel } from '../ScrollKeybindingHandler.js'

const FAST_SPIN_GAP_MS = 5

function rowsForFastSpin(
  state: ReturnType<typeof initWheelAccel>,
  events: number,
): number {
  let rows = 0
  for (let event = 0; event < events; event++) {
    rows += computeWheelStep(state, 1, 1000 + event * FAST_SPIN_GAP_MS)
  }
  return rows
}

describe('computeWheelStep', () => {
  test('a fast spin scrolls further than one row per event by default', () => {
    expect(rowsForFastSpin(initWheelAccel(false, 1), 20)).toBeGreaterThan(20)
  })

  test('with acceleration off every event moves the base distance', () => {
    expect(rowsForFastSpin(initWheelAccel(false, 1, false), 20)).toBe(20)
    expect(rowsForFastSpin(initWheelAccel(true, 3, false), 20)).toBe(60)
  })

  test('a fractional speed still scrolls, one row every few events', () => {
    expect(rowsForFastSpin(initWheelAccel(false, 0.25, false), 8)).toBe(2)
  })
})
