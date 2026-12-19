import { cn } from './cn'

declare const __GUI_MARK_PURPLE__: boolean | undefined

/** A build installed beside Gui (scripts/install-alongside.sh) has its mark in purple, as its icon. */
const PURPLE = typeof __GUI_MARK_PURPLE__ !== 'undefined' && __GUI_MARK_PURPLE__

const TILES = [
  { x: 0, y: 0, fill: PURPLE ? '#7700FF' : '#0066FF' },
  { x: 0, y: 30.6667, fill: PURPLE ? '#BA7CFF' : '#7CB0FF' },
  { x: 0, y: 61.3333, fill: PURPLE ? '#9B45FF' : '#4590FF' },
  { x: 30.6667, y: 61.3333, fill: PURPLE ? '#871EFF' : '#1E78FF' },
  { x: 61.3333, y: 30.6667, fill: PURPLE ? '#A75AFF' : '#5A9CFF' },
  { x: 61.3333, y: 0, fill: PURPLE ? '#881FFF' : '#1F78FF' },
]

/** Gui’s pixel G, from the app icon. */
export function GuiMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 92 92"
      fill="none"
      aria-hidden="true"
      className={cn('pointer-events-none size-8 overflow-hidden select-none', className)}
    >
      {TILES.map((tile) => (
        <rect key={`${tile.x}:${tile.y}`} {...tile} width="30.6667" height="30.6667" />
      ))}
    </svg>
  )
}
