/**
 * What the account menu shows: the signed-in email, else the demo coach's name in the demo,
 * else '' while the session is still loading (the menu draws a placeholder for that). Never a
 * made-up name on a real account, so nobody sees someone else's name flash up.
 */
export function accountLabel(email: string | null | undefined, demoName: string | null): string {
  if (email != null && email !== '') return email
  return demoName ?? ''
}
