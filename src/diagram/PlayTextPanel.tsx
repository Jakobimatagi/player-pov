import { useState } from 'react'
import { applyPlayText, formatPlay } from '../agent/playText'
import type { Preset } from './presets'
import type { Diagram } from './types'

/**
 * The open drawing as text, both ways: read it, change it, apply it. For a coach who would
 * rather type than drag, and for a browser agent, which can't see or drag what is on a canvas.
 */
export function PlayTextPanel({
  id,
  diagram,
  presets,
  onApply,
}: {
  id: string
  diagram: Diagram
  presets: readonly Preset[]
  onApply: (diagram: Diagram) => void
}) {
  // Null follows the drawing. Typing holds the coach's own words until they apply or reset.
  const [draft, setDraft] = useState<string | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [done, setDone] = useState(false)
  const current = formatPlay(diagram, presets)
  const text = draft ?? current

  function apply() {
    const result = applyPlayText(diagram, text, presets)
    if (!result.ok) {
      setErrors(result.errors)
      setDone(false)
      return
    }
    setErrors([])
    setDraft(null)
    setDone(true)
    onApply(result.diagram)
  }

  function reset() {
    setDraft(null)
    setErrors([])
    setDone(false)
  }

  return (
    <section id={id} className="dge-text" aria-label="Play as text">
      <p id={`${id}-help`} className="dge-text-help">
        One line per player. Name a route (<code>Z: post 12</code>), or give steps in yards (
        <code>X: up 10, out 5</code>). Move a player with <code>Z at up -1, left -14: go</code>.
        Change a whole side with <code>Offense: Gun Trips Right</code>. Players you leave out stay
        as they are.
      </p>
      <textarea
        className="dge-text-box"
        aria-label="Play text"
        aria-describedby={`${id}-help`}
        aria-invalid={errors.length > 0}
        spellCheck={false}
        rows={14}
        value={text}
        onChange={(event) => {
          setDraft(event.target.value)
          setDone(false)
        }}
      />
      {errors.length > 0 ? (
        <ul className="dge-text-errors" role="alert">
          {errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      ) : null}
      <div className="dge-text-actions">
        <button type="button" className="dge-btn" onClick={apply}>
          Apply text to drawing
        </button>
        <button type="button" className="dge-btn" disabled={draft == null} onClick={reset}>
          Reset to drawing
        </button>
        <span className="dge-saved" role="status">
          {done ? 'Applied. Undo takes it back.' : draft != null ? 'Not applied yet.' : ''}
        </span>
      </div>
    </section>
  )
}
