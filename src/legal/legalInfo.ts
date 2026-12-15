/**
 * The business details the Terms of Service and Privacy Policy need. Anything still null shows
 * on the page as a highlighted placeholder, and `draft` adds a banner to both pages, so nothing
 * unfinished reads as final. Fill these in, have a lawyer review the text in LegalPages.tsx,
 * then set `draft` to false. tests/legal-pages.test.ts fails if `draft` is off while any
 * placeholder is still empty.
 */
export const LEGAL: {
  draft: boolean
  /** Shown as "Last updated" on both pages. */
  updated: string
  /** The legal name of the business that runs Scheme HQ, e.g. "Example Sports LLC". */
  company: string | null
  /** Where people send privacy requests, refund questions and anything else. */
  email: string | null
  /** The state whose law governs the Terms, e.g. "Utah". */
  governingState: string | null
  /** One or two sentences on refunds for yearly plans and one-time course purchases. */
  refunds: string | null
} = {
  draft: true,
  updated: 'December 15, 2026',
  company: 'Kobi Matagi, doing business as Scheme HQ',
  email: 'support@schemehq.app',
  governingState: 'Utah',
  refunds:
    'You can get a full refund for a yearly plan if you ask within 14 days of paying. You can get a full refund for a course or the course bundle if you ask within 7 days of buying and have not opened a paid lesson. After that, payments are not refundable unless the law requires it. To ask for a refund, email us.',
}

/** True when every business detail is filled in. */
export function legalDetailsComplete(info: typeof LEGAL): boolean {
  return [info.company, info.email, info.governingState, info.refunds].every(
    (value) => value != null && value.trim() !== '',
  )
}
