/**
 * Reads a game controller into one shape, whatever the browser calls its sticks and buttons.
 * Pure: the browser side is `padHub.ts`.
 */

/** What this app reads off the browser's Gamepad. */
export interface RawPad {
  id: string
  index: number
  mapping: string
  axes: readonly number[]
  buttons: readonly { pressed: boolean; value: number }[]
}

/** Buttons by where they sit, using the Xbox letters. `south` is the bottom face button. */
export const PAD_BUTTONS = [
  'south',
  'east',
  'west',
  'north',
  'lb',
  'rb',
  'view',
  'menu',
  'ls',
  'rs',
  'up',
  'down',
  'left',
  'right',
] as const
export type PadButton = (typeof PAD_BUTTONS)[number]

export interface Stick {
  /** Right is positive. */
  x: number
  /** Up, away from the player holding it, is positive. */
  y: number
}

export interface PadReading {
  left: Stick
  right: Stick
  /** 0 to 1. A trigger that is only a button reads 0 or 1. */
  lt: number
  rt: number
  buttons: Record<PadButton, boolean>
}

export type PadFamily = 'xbox' | 'playstation' | 'nintendo' | 'other'

export function noButtons(): Record<PadButton, boolean> {
  return Object.fromEntries(PAD_BUTTONS.map((name) => [name, false])) as Record<PadButton, boolean>
}

export function createReading(): PadReading {
  return { left: { x: 0, y: 0 }, right: { x: 0, y: 0 }, lt: 0, rt: 0, buttons: noButtons() }
}

const SONY = /054c|sony|playstation|dualsense|dualshock|ps[345]\b/i

export function padFamily(id: string): PadFamily {
  if (/xbox|xinput|045e/i.test(id)) return 'xbox'
  if (SONY.test(id)) return 'playstation'
  if (/057e|nintendo|joy-?con|switch/i.test(id)) return 'nintendo'
  // A PlayStation 4 controller calls itself only "Wireless Controller" over Bluetooth.
  if (/^(\W*)wireless controller/i.test(id)) return 'playstation'
  return 'other'
}

const NAMES: Record<PadFamily, Record<PadButton | 'lt' | 'rt', string>> = {
  xbox: {
    south: 'A',
    east: 'B',
    west: 'X',
    north: 'Y',
    lb: 'LB',
    rb: 'RB',
    lt: 'LT',
    rt: 'RT',
    view: 'View',
    menu: 'Menu',
    ls: 'Left stick click',
    rs: 'Right stick click',
    up: 'D-pad up',
    down: 'D-pad down',
    left: 'D-pad left',
    right: 'D-pad right',
  },
  playstation: {
    south: '✕',
    east: '○',
    west: '□',
    north: '△',
    lb: 'L1',
    rb: 'R1',
    lt: 'L2',
    rt: 'R2',
    view: 'Create',
    menu: 'Options',
    ls: 'L3',
    rs: 'R3',
    up: 'D-pad up',
    down: 'D-pad down',
    left: 'D-pad left',
    right: 'D-pad right',
  },
  nintendo: {
    south: 'B',
    east: 'A',
    west: 'Y',
    north: 'X',
    lb: 'L',
    rb: 'R',
    lt: 'ZL',
    rt: 'ZR',
    view: '−',
    menu: '+',
    ls: 'Left stick click',
    rs: 'Right stick click',
    up: 'D-pad up',
    down: 'D-pad down',
    left: 'D-pad left',
    right: 'D-pad right',
  },
  other: {
    south: 'Bottom button',
    east: 'Right button',
    west: 'Left button',
    north: 'Top button',
    lb: 'Left bumper',
    rb: 'Right bumper',
    lt: 'Left trigger',
    rt: 'Right trigger',
    view: 'Select',
    menu: 'Start',
    ls: 'Left stick click',
    rs: 'Right stick click',
    up: 'D-pad up',
    down: 'D-pad down',
    left: 'D-pad left',
    right: 'D-pad right',
  },
}

/** What is printed on this controller for a button. */
export function buttonName(family: PadFamily, button: PadButton | 'lt' | 'rt'): string {
  return NAMES[family][button]
}

interface Layout {
  axes: { lx: number; ly: number; rx: number; ry: number }
  buttons: Partial<Record<PadButton, number>>
  /** Triggers as buttons, as axes that rest at -1, or both. */
  triggers: { lt: number; rt: number; axis: boolean }
  /** D-pad as two axes, for controllers that report it that way. */
  dpad?: { x: number; y: number }
}

/** https://www.w3.org/TR/gamepad/#remapping */
const STANDARD: Layout = {
  axes: { lx: 0, ly: 1, rx: 2, ry: 3 },
  buttons: {
    south: 0,
    east: 1,
    west: 2,
    north: 3,
    lb: 4,
    rb: 5,
    view: 8,
    menu: 9,
    ls: 10,
    rs: 11,
    up: 12,
    down: 13,
    left: 14,
    right: 15,
  },
  triggers: { lt: 6, rt: 7, axis: false },
}

/** A Sony controller the browser did not remap: the order its own report uses. */
const RAW_SONY: Layout = {
  axes: { lx: 0, ly: 1, rx: 2, ry: 5 },
  buttons: {
    west: 0,
    south: 1,
    east: 2,
    north: 3,
    lb: 4,
    rb: 5,
    view: 8,
    menu: 9,
    ls: 10,
    rs: 11,
  },
  triggers: { lt: 6, rt: 7, axis: false },
}

/** An Xbox-style controller read straight off the Linux driver. */
const RAW_XPAD: Layout = {
  axes: { lx: 0, ly: 1, rx: 3, ry: 4 },
  buttons: {
    south: 0,
    east: 1,
    west: 2,
    north: 3,
    lb: 4,
    rb: 5,
    view: 6,
    menu: 7,
    ls: 9,
    rs: 10,
  },
  triggers: { lt: 2, rt: 5, axis: true },
  dpad: { x: 6, y: 7 },
}

function layoutOf(pad: RawPad): Layout {
  if (pad.mapping === 'standard') return STANDARD
  if (SONY.test(pad.id) && pad.axes.length >= 6) return RAW_SONY
  if (pad.axes.length === 8 && pad.buttons.length <= 12) return RAW_XPAD
  return STANDARD
}

/** Inside this much of centre a stick reads zero. */
const DEAD = 0.14
/** A stick that reaches this far counts as full, since few reach 1 at every angle. */
const FULL = 0.94
/** How far off centre a worn stick may rest and still be read as "let go". */
const DRIFT_MAX = 0.3
/** A stick held within this much for DRIFT_TIME is resting, not held: a thumb wobbles more. */
const DRIFT_STILL = 0.012
const DRIFT_TIME = 1.2

/** Where one stick rests. It learns a worn stick's drift while nobody touches it. */
export interface StickRest {
  x: number
  y: number
  seenX: number
  seenY: number
  since: number
  /** No reading yet. The first one is where the stick rests, if it is near centre. */
  fresh: boolean
}

export function createRest(): StickRest {
  return { x: 0, y: 0, seenX: 0, seenY: 0, since: 0, fresh: true }
}

function clean(value: number | undefined): number {
  return value != null && Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0
}

/** Takes a stick's rest position off, drops the dead zone and rescales what is left. */
export function shapeStick(x: number, y: number, rest: StickRest, now: number, out: Stick): Stick {
  if (rest.fresh) {
    // Browsers show a controller on its first button press, with the thumbs off the sticks.
    rest.fresh = false
    rest.seenX = x
    rest.seenY = y
    rest.since = now
    if (Math.hypot(x, y) <= DRIFT_MAX) {
      rest.x = x
      rest.y = y
    }
  } else if (Math.hypot(x - rest.seenX, y - rest.seenY) > DRIFT_STILL) {
    rest.seenX = x
    rest.seenY = y
    rest.since = now
  } else if (now - rest.since >= DRIFT_TIME && Math.hypot(x, y) <= DRIFT_MAX) {
    rest.x = x
    rest.y = y
  }
  const dx = x - rest.x
  const dy = y - rest.y
  const size = Math.hypot(dx, dy)
  if (size <= DEAD) {
    out.x = 0
    out.y = 0
    return out
  }
  const power = Math.min(1, (size - DEAD) / (FULL - DEAD))
  out.x = (dx / size) * power
  out.y = (dy / size) * power
  return out
}

/** What has to be remembered between readings of one controller. */
export interface PadMemory {
  left: StickRest
  right: StickRest
  /** A trigger on an axis reads 0 (half pulled) until it is first touched. */
  ltSeen: boolean
  rtSeen: boolean
}

export function createMemory(): PadMemory {
  return { left: createRest(), right: createRest(), ltSeen: false, rtSeen: false }
}

const TRIGGER_DEAD = 0.06

function trigger(value: number): number {
  return value <= TRIGGER_DEAD ? 0 : Math.min(1, (value - TRIGGER_DEAD) / (1 - TRIGGER_DEAD))
}

/** Reads one controller. No allocation, so it can run every frame. `now` is seconds. */
export function readPad(pad: RawPad, memory: PadMemory, now: number, out: PadReading): PadReading {
  const layout = layoutOf(pad)
  const { axes, buttons } = pad
  const { lx, ly, rx, ry } = layout.axes
  // Browsers report down as positive.
  shapeStick(clean(axes[lx]), -clean(axes[ly]), memory.left, now, out.left)
  shapeStick(clean(axes[rx]), -clean(axes[ry]), memory.right, now, out.right)
  if (layout.triggers.axis) {
    const l = clean(axes[layout.triggers.lt])
    const r = clean(axes[layout.triggers.rt])
    if (l < -0.5) memory.ltSeen = true
    if (r < -0.5) memory.rtSeen = true
    out.lt = memory.ltSeen ? trigger((l + 1) / 2) : 0
    out.rt = memory.rtSeen ? trigger((r + 1) / 2) : 0
  } else {
    const l = buttons[layout.triggers.lt]
    const r = buttons[layout.triggers.rt]
    out.lt = trigger(Math.max(clean(l?.value), l?.pressed === true && l.value === 0 ? 1 : 0))
    out.rt = trigger(Math.max(clean(r?.value), r?.pressed === true && r.value === 0 ? 1 : 0))
  }
  for (const name of PAD_BUTTONS) {
    const at = layout.buttons[name]
    const button = at == null ? undefined : buttons[at]
    out.buttons[name] = button != null && (button.pressed || button.value > 0.5)
  }
  if (layout.dpad != null) {
    const x = clean(axes[layout.dpad.x])
    const y = clean(axes[layout.dpad.y])
    out.buttons.left = x < -0.5
    out.buttons.right = x > 0.5
    out.buttons.up = y < -0.5
    out.buttons.down = y > 0.5
  }
  return out
}

/** Someone is using this controller, not just holding it. */
export function isTouched(reading: PadReading): boolean {
  return (
    reading.left.x !== 0 ||
    reading.left.y !== 0 ||
    reading.right.x !== 0 ||
    reading.right.y !== 0 ||
    reading.lt > 0 ||
    reading.rt > 0 ||
    PAD_BUTTONS.some((name) => reading.buttons[name])
  )
}

export function clearReading(out: PadReading): void {
  out.left.x = 0
  out.left.y = 0
  out.right.x = 0
  out.right.y = 0
  out.lt = 0
  out.rt = 0
  for (const name of PAD_BUTTONS) out.buttons[name] = false
}
