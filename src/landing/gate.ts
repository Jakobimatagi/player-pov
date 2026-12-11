/**
 * Decides, before any app code loads, whether this visit gets the public landing page.
 * Only a bare `/` with a configured backend and no saved Supabase session qualifies. A link to
 * one of the page's own sections (`/#plans`) counts as bare, so other pages can point at them.
 * Auth redirects (`?code=`, `#access_token=`), demo links (`?home=`) and every other path
 * load the app router as before, which still sends logged-out deep links to /login.
 */
/** Section anchors on the landing page that other pages link to. */
export const LANDING_SECTIONS: readonly string[] = ['#features', '#who', '#plans', '#faq']

export function showLanding(visit: {
  pathname: string
  search: string
  hash: string
  backend: boolean
  storageKeys: readonly string[]
}): boolean {
  if (!visit.backend) return false
  if (visit.pathname !== '/' || visit.search !== '') return false
  if (visit.hash !== '' && !LANDING_SECTIONS.includes(visit.hash)) return false
  return !visit.storageKeys.some((key) => key.startsWith('sb-') && key.endsWith('-auth-token'))
}

export function storageKeys(): string[] {
  try {
    return Object.keys(localStorage)
  } catch {
    return []
  }
}
