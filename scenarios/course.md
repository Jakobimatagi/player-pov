# Football IQ course

An original course on football fundamentals at `/learn`, written for high school players
and coaches. Module 1 is free; the rest comes with the Team and Program plans.

## Where the content lives

- `course/football-iq/outline.json`: modules and lessons in order (slug, title, summary,
  minutes, `free`). A lesson listed here without a `<slug>.md` shows as "Coming soon".
- `course/football-iq/<slug>.md`: one lesson, in the Markdown subset described in
  `src/learn/markdown.ts`. Every lesson ends with `## Check yourself` and `Q:` / `A:` pairs.
- `node scripts/build-course.mjs` writes a new `supabase/migrations/<ts>_course_content.sql`
  holding the whole course. `npm test` fails while that migration is stale.

## Who can read what

The paywall is in the database (`supabase/migrations/20261215000000_course.sql`):

- Anyone, signed in or not, reads the outline (`course_lessons`) and free lesson text.
- Locked lesson text (`course_lesson_bodies`) is readable only by members of a team whose
  plan has the `course` feature: Team, Program, and grandfathered manual plans.
- Players and coaches on a paid team both get the full course.
- `course_progress` holds finished lessons, one row per user and lesson.

## Scenarios

1. Signed out at `/learn`: the outline, Module 1 open, later lessons locked, a Sign in card.
2. Starter head coach: locked lessons, "See plans" goes to Team → Billing.
3. Starter player or assistant: locked lessons, told to ask the head coach.
4. Team plan player: every written lesson opens; Mark as finished updates the progress bar
   and the Continue button.
5. Opening a locked lesson by URL shows its summary and the upgrade card, never its text.
