import { describe, expect, test } from 'bun:test'
import { placeGroup } from '../src/main/viewport'
import { FRAME_LABEL_HEIGHT, FRAME_MARGIN, placeSideBySide } from '../src/shared/layout'
import {
  deviceOf,
  frameLabel,
  isLandscapeViewport,
  oriented,
  rotated,
  SIDE_BY_SIDE_VIEWPORTS,
  viewportSpec,
} from '../src/shared/types'

const area = (width: number, height: number) => ({ x: 0, y: 0, width, height })

describe('a device on its side', () => {
  test('a tablet and a phone turn; Desktop and Laptop stay as they are', () => {
    expect(rotated('tablet')).toBe('tablet-landscape')
    expect(rotated('tablet-landscape')).toBe('tablet')
    expect(rotated('mobile')).toBe('mobile-landscape')
    expect(rotated('laptop')).toBe('laptop')
    expect(rotated('desktop')).toBe('desktop')
    expect(rotated('1080x1080')).toBe('1080x1080')
    expect(oriented('mobile', true)).toBe('mobile-landscape')
    expect(oriented('laptop', true)).toBe('laptop')
    expect(isLandscapeViewport('laptop-landscape')).toBe(false)
    expect(isLandscapeViewport('mobile-landscape')).toBe(true)
    expect(deviceOf('mobile-landscape')).toBe('mobile')
    expect(deviceOf('1080x1080')).toBeNull()
  })

  test('swaps its width and height, and is still a touch device named as itself', () => {
    expect(viewportSpec('mobile-landscape')).toEqual({
      id: 'mobile-landscape',
      name: 'Mobile',
      size: { width: 844, height: 390 },
      mobile: true,
    })
    expect(frameLabel('tablet-landscape', 1)).toEqual({ name: 'Tablet', detail: ' · 1180 × 820' })
  })
})

describe('devices side by side', () => {
  test('only devices with a size of their own can be ticked', () => {
    expect(SIDE_BY_SIDE_VIEWPORTS).toEqual(['laptop', 'tablet', 'mobile'])
  })

  test('share one scale, line up their tops, and sit in a centered row', () => {
    const sizes = [
      { width: 1440, height: 900 },
      { width: 820, height: 1180 },
      { width: 390, height: 844 },
    ]
    const room = area(3440, 1300)
    const places = placeSideBySide(sizes, room)
    const [laptop, tablet, mobile] = places
    if (!laptop || !tablet || !mobile) throw new Error('three places')
    const tallest = (1300 - FRAME_MARGIN * 2 - FRAME_LABEL_HEIGHT) / 1180
    const widest = (3440 - FRAME_MARGIN * 4) / (1440 + 820 + 390)
    const scale = Math.floor(Math.min(1, tallest, widest) * 1000) / 1000
    for (const place of places) expect(place.scale).toBe(scale)
    expect(laptop.bounds.y).toBe(tablet.bounds.y)
    expect(mobile.bounds.y).toBe(tablet.bounds.y)
    // In order, a margin apart, never overlapping.
    expect(tablet.bounds.x).toBe(laptop.bounds.x + laptop.bounds.width + FRAME_MARGIN)
    expect(mobile.bounds.x).toBe(tablet.bounds.x + tablet.bounds.width + FRAME_MARGIN)
    // Centered: as much room on the left as on the right (to the pixel).
    const right = room.width - (mobile.bounds.x + mobile.bounds.width)
    expect(Math.abs(right - laptop.bounds.x)).toBeLessThanOrEqual(1)
    // Every label has room above its frame.
    expect(tablet.bounds.y).toBeGreaterThanOrEqual(FRAME_LABEL_HEIGHT)
  })

  test('never draw larger than 100%', () => {
    const places = placeSideBySide([{ width: 390, height: 844 }], area(4000, 2000))
    expect(places[0]?.scale).toBe(1)
    expect(places[0]?.bounds).toMatchObject({ width: 390, height: 844 })
  })

  test('emulate each page at its own size, either way up, at the row’s scale', () => {
    const row = placeGroup(['laptop', 'tablet-landscape', 'mobile'], area(2400, 1000))
    expect(row.map(({ viewport }) => viewport)).toEqual(['laptop', 'tablet-landscape', 'mobile'])
    const [laptop, tablet, mobile] = row
    expect(tablet?.emulation).toMatchObject({ width: 1180, height: 820, mobile: true })
    expect(mobile?.emulation).toMatchObject({ width: 390, height: 844, mobile: true })
    expect(laptop?.emulation).toMatchObject({ width: 1440, height: 900, mobile: false })
    expect(laptop?.emulation.scale).toBe(tablet?.emulation.scale ?? -1)
    // Desktop fills the canvas, so it has no place in a row.
    expect(placeGroup(['desktop', 'mobile'], area(2400, 1000)).map((p) => p.viewport)).toEqual([
      'mobile',
    ])
  })
})
