import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Gamepad2 } from 'lucide-react'
import { padMap } from './padMap'
import { padInfo, padSupported, watchPadInfo } from '../input/padHub'

function usePadInfo() {
  return useSyncExternalStore(watchPadInfo, padInfo, padInfo)
}

/** Opens the button map, or how to connect one. Hidden where the browser has no support. */
export function PadButtonChip({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const pad = usePadInfo()
  if (!padSupported()) return null
  return (
    <button
      type="button"
      className="btn pad-chip"
      aria-expanded={open}
      aria-label={pad.connected ? 'Controller on: show its buttons' : 'Use a controller'}
      data-testid="pad-chip"
      data-pad={pad.connected ? 'on' : 'off'}
      onClick={onToggle}
    >
      <Gamepad2 aria-hidden="true" />
      <span className="pad-chip-label">{pad.connected ? 'Controller on' : 'Controller'}</span>
    </button>
  )
}

export function PadHelp({ onClose }: { onClose: () => void }) {
  const pad = usePadInfo()
  const close = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    close.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <section className="pad-help" aria-label="Controller buttons" data-testid="pad-help">
      <div className="pad-help-head">
        <h2>{pad.connected ? 'Controller buttons' : 'Connect a controller'}</h2>
        <button ref={close} type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
      {pad.connected ? null : (
        <ol className="pad-steps">
          <li>Pair it in your phone or computer’s Bluetooth settings.</li>
          <li>Come back to this play.</li>
          <li>Press any button on the controller to wake it up here.</li>
        </ol>
      )}
      <dl className="pad-map">
        {padMap(pad.family).map((row) => (
          <div key={row.does}>
            <dt>{row.keys}</dt>
            <dd>{row.does}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
