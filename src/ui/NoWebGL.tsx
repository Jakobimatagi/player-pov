import { BRAND } from '@/lib/brand'
import type { CompiledPlay } from '../play/types'
import { Diagram2D } from './Diagram2D'
import { webglTips } from './flatPlay'

/** Shown when WebGL is missing, or after context loss gives up (§8a.1). */
export function NoWebGL({
  showReload,
  play,
  back,
}: {
  showReload: boolean
  /** The play that was opened, drawn flat. Without one, no diagram is shown. */
  play?: CompiledPlay
  /** Where the viewer was opened from: the playbook, or the editor for a draft. */
  back?: { label: string; onClick: () => void }
}) {
  const tips = webglTips(typeof navigator === 'undefined' ? '' : navigator.userAgent)
  return (
    <div className="fallback" data-testid="no-webgl">
      <header className="topbar">
        <span className="wordmark">{BRAND.name}</span>
        <span className="topbar-muted">Film Room</span>
      </header>
      <div className="fallback-grid">
        <section>
          <h1>This device or browser can't show 3D</h1>
          {play != null ? <p>You can still study the play on the 2D diagram.</p> : null}
          <ol>
            {tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ol>
          {showReload || back != null ? (
            <p className="row">
              {back != null ? (
                <button type="button" className="btn" onClick={back.onClick}>
                  {back.label}
                </button>
              ) : null}
              {showReload ? (
                <button type="button" className="btn" onClick={() => window.location.reload()}>
                  Reload
                </button>
              ) : null}
            </p>
          ) : null}
        </section>
        {play != null ? <Diagram2D play={play} /> : null}
      </div>
    </div>
  )
}
