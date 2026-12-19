import { setTimeout as sleep } from 'node:timers/promises'
import type { NativeImage } from 'electron'
import {
  deviceOf,
  isLandscapeViewport,
  type TurnDevice,
  type TurnEvent,
  type Viewport,
} from '../shared/types'
import { prefersReducedMotion } from './panel-flight'
import { trackMotion } from './preview-morph'

/*
 * A tablet or phone turning on its side, or back upright, as a device would in the hand. A
 * native view can't be turned, so its picture is:
 *
 * 1. Every device on screen (the preview, and side by side the copies beside it) is
 *    photographed, and the chrome draws the pictures under the live views (`hold`), where
 *    they look the same.
 * 2. Once they're drawn, the turn happens: the views hide, and the chrome carries each picture
 *    to its new place (`go`), the device that turns turning a quarter as it goes.
 * 3. On the way, the pages laid out in their new places are photographed, upright (`settled`),
 *    and the chrome fades them in as the turn lands.
 * 4. The live views come back over them (`end`).
 *
 * Anything else that moves the preview lands the turn first (`finish`).
 */

/** How long the pictures take to turn and move into place */
const TURN_MS = 520
/** The longest wait for the chrome to draw the pictures, or for one picture */
const DRAW_MS = 250
const CAPTURE_MS = 250
/** How far into the turn the pages are photographed in their new places */
const SETTLE_AT = 0.3
/** The live views come back this long after the pictures land, so they're there to cover */
const LAND_MS = 40

/** A device on screen, and how to photograph it. */
export interface TurnShot extends TurnDevice {
  capture: () => Promise<NativeImage | null>
}

export interface TurnHost {
  send(event: TurnEvent): void
  /** Lays the tab out again: the live views are hidden while `hiding` */
  layout(): void
}

type Phase = 'idle' | 'holding' | 'turning'

export class DeviceTurn {
  private phase: Phase = 'idle'
  private id = 0
  /** The turn, until it's made (holding) */
  private change: (() => void) | null = null
  private drawnNow: (() => void) | null = null
  private release: (() => void) | null = null
  private readonly timers = new Set<NodeJS.Timeout>()

  constructor(private readonly host: TurnHost) {}

  /** The live views are out of sight, their pictures turning in their place. */
  get hiding() {
    return this.phase === 'turning'
  }

  /**
   * `change` turns a device and lays the tab out. With `before` the devices on screen now, it's
   * drawn turning: `after` says where they are once it has. With Reduce motion on, it simply
   * happens.
   */
  async run(before: TurnShot[], change: () => void, after: () => TurnShot[]) {
    this.finish()
    if (before.length === 0 || prefersReducedMotion()) return change()
    const motion = trackMotion()
    const id = motion.id
    this.id = id
    this.phase = 'holding'
    this.change = change
    this.release = motion.release
    const current = (phase: Phase) => this.id === id && this.phase === phase

    const images = await Promise.all(before.map((shot) => picture(shot)))
    if (!current('holding')) return
    // Without a picture of each, there's nothing to turn: it simply happens.
    if (!images.every((image) => image !== null)) return this.finish()
    const drawn = new Promise<void>((resolve) => {
      this.drawnNow = resolve
    })
    this.host.send({
      type: 'hold',
      id,
      devices: before.map(({ viewport, rect, scale }, index) => ({
        viewport,
        rect,
        scale,
        image: images[index] ?? '',
      })),
    })
    await Promise.race([drawn, sleep(DRAW_MS)])
    if (!current('holding')) return

    this.phase = 'turning'
    this.change = null
    this.drawnNow = null
    change()
    const placed = after()
    const to = before.map(
      (shot) => placed.find((each) => deviceOf(each.viewport) === deviceOf(shot.viewport)) ?? null,
    )
    this.host.send({
      type: 'go',
      id,
      ms: TURN_MS,
      devices: to.map((shot, index) =>
        shot
          ? {
              viewport: shot.viewport,
              rect: shot.rect,
              scale: shot.scale,
              quarter: quarter(before[index]?.viewport, shot.viewport),
            }
          : null,
      ),
    })
    this.later(TURN_MS * SETTLE_AT, async () => {
      const upright = await Promise.all(to.map((shot) => (shot ? picture(shot) : null)))
      if (current('turning')) this.host.send({ type: 'settled', id, images: upright })
    })
    this.later(TURN_MS + LAND_MS, () => this.finish())
  }

  /** The chrome has drawn turn `id`'s pictures under the live views. */
  drawn(id: number) {
    if (id === this.id) this.drawnNow?.()
  }

  /**
   * The turn landed now: made, if it was still waiting to be, and the live views back in sight.
   * `relayout` false from inside a layout, which places them.
   */
  finish(relayout = true) {
    if (this.phase === 'idle') return
    const { change, id } = this
    const turned = this.phase === 'turning'
    this.stop()
    // Made without the motion, which lays the tab out.
    change?.()
    if (turned && relayout) this.host.layout()
    this.host.send({ type: 'end', id })
  }

  dispose() {
    this.stop()
  }

  private stop() {
    this.phase = 'idle'
    this.change = null
    this.drawnNow = null
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    this.release?.()
    this.release = null
  }

  private later(ms: number, run: () => void) {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      run()
    }, ms)
    this.timers.add(timer)
  }
}

/** Onto its side (clockwise), back upright, or neither. */
function quarter(from: Viewport | undefined, to: Viewport): -1 | 0 | 1 {
  if (!from || from === to) return 0
  const was = isLandscapeViewport(from)
  const is = isLandscapeViewport(to)
  if (was === is) return 0
  return is ? 1 : -1
}

/** A picture of `shot`'s page as it's drawn, as a data URL; null without one in time. */
async function picture(shot: TurnShot): Promise<string | null> {
  try {
    const image = await Promise.race([shot.capture(), sleep(CAPTURE_MS, null)])
    if (!image || image.isEmpty()) return null
    return `data:image/jpeg;base64,${image.toJPEG(90).toString('base64')}`
  } catch {
    return null
  }
}
