import { type RefObject, useLayoutEffect } from 'react'
import { FRAME_LABEL_HEIGHT } from '../../../shared/layout'
import { frameLabel, type TurnDevice, type TurnEvent } from '../../../shared/types'
import { gui } from '../lib/api'
import { motionMs } from '../lib/motion'

/*
 * The chrome's side of a tablet or phone turning (main/device-turn.ts). A native view can't
 * turn, so main hides the live pages and this draws their pictures in their place: the device
 * that turns spins a quarter onto its side (or back) as it takes its new shape, the devices
 * beside it slide over to make room, and pictures of the pages laid out anew fade in as they
 * land, just before the live pages come back over them.
 */

/** Its name above a device's screen at `rect`, as DeviceFrame draws it. */
function nameLabel(device: TurnDevice) {
  const { name, detail } = frameLabel(device.viewport, device.scale)
  const label = document.createElement('div')
  label.className =
    'absolute flex items-center text-caption whitespace-nowrap text-subtle tabular-nums'
  Object.assign(label.style, {
    left: `${device.rect.x}px`,
    top: `${device.rect.y - FRAME_LABEL_HEIGHT}px`,
    height: `${FRAME_LABEL_HEIGHT}px`,
  })
  const strong = document.createElement('span')
  strong.className = 'font-medium text-muted'
  strong.textContent = name
  label.append(strong, detail)
  return label
}

function image(src: string) {
  const img = document.createElement('img')
  img.alt = ''
  img.draggable = false
  img.src = src
  return img
}

/** One device's picture: its edge and screen, and its name above. */
class Picture {
  readonly box = document.createElement('div')
  readonly screen: HTMLImageElement
  label: HTMLElement
  /** Where it's going, once it goes */
  to: TurnDevice | null = null
  private readonly added: HTMLElement[] = []

  constructor(
    private readonly root: HTMLElement,
    readonly from: TurnDevice & { image: string },
  ) {
    const { rect } = from
    this.box.dataset.deviceTurn = ''
    this.box.className =
      'absolute overflow-hidden border border-line-strong bg-white shadow-raised will-change-transform'
    Object.assign(this.box.style, {
      left: `${rect.x - 1}px`,
      top: `${rect.y - 1}px`,
      width: `${rect.width + 2}px`,
      height: `${rect.height + 2}px`,
    })
    this.screen = image(from.image)
    this.screen.className = 'block size-full'
    this.box.append(this.screen)
    this.label = nameLabel(from)
    root.append(this.box, this.label)
  }

  /** Carries it to `to` over `ms`, turning it a quarter there when it turns. */
  go(to: TurnDevice & { quarter: -1 | 0 | 1 }, ms: number, easing: string, fade: number) {
    this.to = to
    const a = this.from.rect
    const b = to.rect
    // Its own width ends up its height when it turns.
    const [sx, sy] = to.quarter
      ? [(b.height + 2) / (a.width + 2), (b.width + 2) / (a.height + 2)]
      : [(b.width + 2) / (a.width + 2), (b.height + 2) / (a.height + 2)]
    const dx = b.x + b.width / 2 - (a.x + a.width / 2)
    const dy = b.y + b.height / 2 - (a.y + a.height / 2)
    this.box.animate(
      [
        { transform: 'translate(0px, 0px) rotate(0deg) scale(1, 1)' },
        {
          transform: `translate(${dx}px, ${dy}px) rotate(${to.quarter * 90}deg) scale(${sx}, ${sy})`,
        },
      ],
      { duration: ms, easing, fill: 'forwards' },
    )
    const before = this.label.textContent
    const after = nameLabel(to)
    if (!to.quarter && after.textContent === before) {
      // The same name: it moves with its device.
      this.label.animate(
        [
          { transform: 'translate(0px, 0px)' },
          { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px)` },
        ],
        { duration: ms, easing, fill: 'forwards' },
      )
      return
    }
    // Another name: the old one goes as it starts, the new one comes as it lands.
    this.label.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, fill: 'forwards' })
    after.style.opacity = '0'
    this.add(after)
    after.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: fade,
      delay: Math.max(0, ms - fade),
      fill: 'forwards',
    })
  }

  /** It's no longer shown: it fades where it is. */
  leave(fade: number) {
    for (const el of [this.box, this.label])
      el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fade, fill: 'forwards' })
  }

  /** Its page laid out where it's going, upright, fading in over `fade` after `delay`. */
  settle(src: string, delay: number, fade: number) {
    const rect = this.to?.rect
    if (!rect) return
    const page = image(src)
    page.className = 'absolute block'
    Object.assign(page.style, {
      left: `${rect.x}px`,
      top: `${rect.y}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      opacity: '0',
    })
    this.add(page)
    page.animate([{ opacity: 0 }, { opacity: 1 }], { duration: fade, delay, fill: 'forwards' })
  }

  remove() {
    this.box.remove()
    this.label.remove()
    for (const el of this.added) el.remove()
  }

  private add(el: HTMLElement) {
    this.added.push(el)
    this.root.append(el)
  }
}

/** The spring the app's morphs move on, as a CSS curve. */
function springEasing() {
  const curve = getComputedStyle(document.documentElement).getPropertyValue('--ease-spring').trim()
  return curve || 'cubic-bezier(0.23, 1, 0.32, 1)'
}

/** The turns the chrome draws, one at a time, from main's `TurnEvent`s. */
class TurnLayer {
  private id = 0
  private pictures: Picture[] = []
  /** When the pictures set off, and how long they take */
  private started = 0
  private ms = 0

  constructor(private readonly root: HTMLElement) {}

  handle(event: TurnEvent) {
    if (event.type === 'hold') {
      this.clear()
      this.id = event.id
      this.pictures = event.devices.map((device) => new Picture(this.root, device))
      void this.drawn(event.id)
      return
    }
    if (event.id !== this.id) return
    switch (event.type) {
      case 'go': {
        this.started = performance.now()
        this.ms = event.ms
        const easing = springEasing()
        const fade = motionMs('--motion-fade')
        for (const [index, picture] of this.pictures.entries()) {
          const to = event.devices[index]
          if (to) picture.go(to, event.ms, easing, fade)
          else picture.leave(fade)
        }
        break
      }
      case 'settled':
        void this.settle(event.id, event.images)
        break
      case 'end': {
        // The live pages are back over the pictures: they go once that's drawn.
        const pictures = this.pictures
        this.pictures = []
        this.id = 0
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            for (const picture of pictures) picture.remove()
          }),
        )
        break
      }
    }
  }

  dispose() {
    this.clear()
  }

  /** Tells main once the pictures are on screen, under the live pages, so they can hide. */
  private async drawn(id: number) {
    await Promise.all(this.pictures.map(({ screen }) => screen.decode().catch(() => undefined)))
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    if (this.id === id) gui.turnDrawn(id)
  }

  /** The pages laid out anew fade in over the turned pictures, finishing as they land. */
  private async settle(id: number, images: (string | null)[]) {
    const pages = images.map((src) => {
      if (!src) return null
      const img = new Image()
      img.src = src
      return img.decode().then(
        () => src,
        () => null,
      )
    })
    const decoded = await Promise.all(pages)
    if (this.id !== id) return
    const fade = motionMs('--motion-panel')
    const left = this.ms - (performance.now() - this.started)
    const delay = Math.max(0, left - fade)
    const duration = Math.max(60, Math.min(fade, left))
    for (const [index, picture] of this.pictures.entries()) {
      const src = decoded[index]
      if (src) picture.settle(src, delay, duration)
    }
  }

  private clear() {
    for (const picture of this.pictures) picture.remove()
    this.pictures = []
    this.id = 0
  }
}

/** Draws the active tab's device turns in `ref`, over the canvas. */
export function useDeviceTurns(ref: RefObject<HTMLElement | null>, tab: string | null) {
  useLayoutEffect(() => {
    const root = ref.current
    if (!root || tab === null) return
    const layer = new TurnLayer(root)
    const off = gui.onTurn((event) => layer.handle(event))
    return () => {
      off()
      layer.dispose()
    }
  }, [ref, tab])
}
