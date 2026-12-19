import { type View, type WebContents, WebContentsView } from 'electron'
import { type DeviceViewport, deviceOf } from '../shared/types'
import { Inspector } from './inspector'
import { type Emulation, type Placement, ViewportEmulation } from './viewport'

/**
 * The side-by-side view's copies of the preview: with Laptop, Tablet and Mobile ticked, the
 * preview is one of them and each other is a page of its own beside it, at its own device's
 * size, showing the address the preview is at. They're the user's to scroll and click; Design
 * mode, the agent and the page tools stay on the preview.
 *
 * A copy runs in the preview's session, so it's signed in where the preview is, and with no
 * preload: it gets nothing of Gui's. It stays on the app's own addresses, opens no windows,
 * and answers its own dialogs (alert, confirm) at once, so they come up once, from the preview.
 */

export interface MirrorHooks {
  /** The preview's session, which the copies share */
  partition: () => string
  /** An address of the app's, which a copy may load and go to (as the preview may) */
  allowed: (url: string) => boolean
  /** Gui's own view that has the keyboard, if one has: a copy's load mustn't take it */
  keyboardOwner: () => WebContents | null
}

/** One copy: its view, and its page kept at its device's size. */
class Mirror {
  readonly view: WebContentsView
  private readonly inspector: Inspector
  private readonly emulation: ViewportEmulation
  /** Gui's view that had the keyboard as a load began, to give it back when the load takes it */
  private keyboard: WebContents | null = null
  /** The view this copy is in, if it's in one */
  parent: View | null = null

  constructor(
    readonly partition: string,
    private readonly hooks: MirrorHooks,
  ) {
    this.view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        disableDialogs: true,
        partition,
      },
    })
    // Chromium's white behind the page, as the preview has: a page without a background of
    // its own looks the same in both.
    this.view.setVisible(false)
    const wc = this.view.webContents
    this.inspector = new Inspector(wc, () => this.emulation.scale)
    this.emulation = new ViewportEmulation(this.inspector)
    this.guard(wc)
  }

  private guard(wc: WebContents) {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    const stay = (event: { preventDefault: () => void }, url: string) => {
      if (url !== 'about:blank' && !this.hooks.allowed(url)) event.preventDefault()
    }
    wc.on('will-navigate', stay)
    wc.on('will-redirect', (event, url, _inPlace, isMainFrame) => {
      if (isMainFrame) stay(event, url)
    })
    wc.on('select-bluetooth-device', (event, _devices, callback) => {
      event.preventDefault()
      callback('')
    })
    // A new document takes the keyboard as it loads (tab.ts keepKeyboard does the same for
    // the preview): whoever had it gets it straight back, unless the user clicks in the copy.
    wc.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) this.keyboard = this.hooks.keyboardOwner()
    })
    wc.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown') this.keyboard = null
    })
    wc.on('focus', () => this.keepKeyboard())
    wc.on('dom-ready', () => this.keepKeyboard())
    wc.on('did-stop-loading', () => {
      this.keepKeyboard()
      this.keyboard = null
    })
  }

  private keepKeyboard() {
    const owner = this.keyboard
    const wc = this.view.webContents
    if (!owner || owner.isDestroyed() || wc.isDestroyed() || !wc.isFocused()) return
    owner.focus()
  }

  /** Goes to `url`, unless it's there already. */
  load(url: string) {
    const wc = this.view.webContents
    if (wc.isDestroyed() || wc.getURL() === url) return
    wc.loadURL(url).catch(() => undefined)
  }

  reload(ignoreCache: boolean) {
    const wc = this.view.webContents
    if (wc.isDestroyed() || wc.getURL() === 'about:blank') return
    if (ignoreCache) wc.reloadIgnoringCache()
    else wc.reload()
  }

  place(bounds: Placement['bounds'], emulation: Emulation, shown: boolean) {
    this.view.setBounds(bounds)
    this.emulation.set(emulation)
    this.view.setVisible(shown)
  }

  /** Into `parent`, just under `below` (the preview), so it never covers Gui's own views. */
  attach(parent: View, below: View) {
    if (this.parent === parent) return
    this.detach()
    const index = parent.children.indexOf(below)
    parent.addChildView(this.view, index === -1 ? undefined : index)
    this.parent = parent
  }

  detach() {
    this.parent?.removeChildView(this.view)
    this.parent = null
  }

  dispose() {
    this.detach()
    this.emulation.dispose()
    this.inspector.dispose()
    const wc = this.view.webContents
    if (!wc.isDestroyed()) {
      wc.removeAllListeners()
      wc.close({ waitForBeforeUnload: false })
    }
  }
}

/**
 * A tab's copies, one per device beside the preview, kept while their device stays ticked (so
 * turning one on its side keeps its page), closed when it isn't.
 */
export class DeviceMirrors {
  private readonly mirrors = new Map<DeviceViewport, Mirror>()
  /** The address the preview is at, which every copy shows; about:blank off the app */
  private url = 'about:blank'
  private disposed = false

  constructor(private readonly hooks: MirrorHooks) {}

  /** The preview went to `url`: the copies follow. */
  follow(url: string) {
    this.url = this.hooks.allowed(url) ? url : 'about:blank'
    for (const mirror of this.mirrors.values()) mirror.load(this.url)
  }

  reload(ignoreCache: boolean) {
    for (const mirror of this.mirrors.values()) mirror.reload(ignoreCache)
  }

  /**
   * The copies at `placements` (the devices beside the preview) in `parent`, under `below`;
   * those no longer placed close. `shown` false hides them where they are.
   */
  place(parent: View, below: View, placements: Placement[], shown: boolean) {
    if (this.disposed) return
    const partition = this.hooks.partition()
    const wanted = new Map<DeviceViewport, Placement>()
    for (const placement of placements) {
      const device = deviceOf(placement.viewport)
      if (device) wanted.set(device, placement)
    }
    for (const [device, mirror] of this.mirrors) {
      // A copy in another session (the preview moved to a remote one) starts again in its new one.
      if (wanted.has(device) && mirror.partition === partition) continue
      mirror.dispose()
      this.mirrors.delete(device)
    }
    for (const [device, placement] of wanted) {
      let mirror = this.mirrors.get(device)
      if (!mirror) {
        mirror = new Mirror(partition, this.hooks)
        this.mirrors.set(device, mirror)
        mirror.load(this.url)
      }
      mirror.attach(parent, below)
      mirror.place(placement.bounds, placement.emulation, shown)
    }
  }

  /** A picture of the copy of `device` as it's drawn now, or null without one. */
  capture(device: DeviceViewport | null) {
    const mirror = device && this.mirrors.get(device)
    const wc = mirror?.view.webContents
    return wc && !wc.isDestroyed() ? wc.capturePage() : Promise.resolve(null)
  }

  /** Out of the window (the tab went to the background); their pages keep running. */
  detach() {
    for (const mirror of this.mirrors.values()) mirror.detach()
  }

  dispose() {
    this.disposed = true
    for (const mirror of this.mirrors.values()) mirror.dispose()
    this.mirrors.clear()
  }
}
