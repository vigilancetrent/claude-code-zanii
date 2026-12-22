import { describe, expect, test } from 'bun:test'
import { parseRef, tagRefs } from '../../chrome-extension/background/frames.js'

describe('frame refs', () => {
  test('a ref from an iframe carries its frame', () => {
    expect(parseRef('f12_ref_3')).toEqual({ frameId: 12, ref: 'ref_3' })
    expect(parseRef('ref_3')).toEqual({ frameId: 0, ref: 'ref_3' })
    expect(parseRef(undefined)).toEqual({ frameId: 0, ref: undefined })
  })

  test('refs in iframe output are tagged, top frame output is not', () => {
    const line = 'button "Pay" [ref_2] and link "Help" [ref_10]'
    expect(tagRefs(line, 7)).toBe(
      'button "Pay" [f7_ref_2] and link "Help" [f7_ref_10]',
    )
    expect(tagRefs(line, 0)).toBe(line)
    expect(parseRef('f7_ref_2')).toEqual({ frameId: 7, ref: 'ref_2' })
  })
})
