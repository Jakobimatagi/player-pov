let query: MediaQueryList | null | undefined

/** True when the device asks for less motion. Safe to call every frame. */
export function prefersStill(): boolean {
  query ??= globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null
  return query?.matches === true
}
