import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain .mjs script without types
import { courseSql, loadCourse, newestContentMigration } from '../scripts/build-course.mjs'
import type { CourseLesson } from '../src/data/course'
import { CoursePage } from '../src/learn/CoursePage'
import {
  groupModules,
  lessonState,
  neighbours,
  nextLesson,
  progress,
  purchaseReturn,
  unlockCall,
} from '../src/learn/courseView'
import { LessonPage } from '../src/learn/LessonPage'
import { parseInline, parseLesson } from '../src/learn/markdown'

const lesson = (slug: string, m: number, p: number, extra: Partial<CourseLesson> = {}) => ({
  slug,
  modulePosition: m,
  moduleTitle: `Module ${m}`,
  position: p,
  title: slug,
  summary: `About ${slug}`,
  minutes: 5,
  free: m === 1,
  ready: true,
  ...extra,
})

const LESSONS: CourseLesson[] = [
  lesson('b', 1, 2),
  lesson('a', 1, 1),
  lesson('c', 2, 1),
  lesson('d', 2, 2, { ready: false }),
]

describe('lesson markdown', () => {
  it('parses bold and italic inside text', () => {
    expect(parseInline('The **field** is *wide*.')).toEqual([
      { kind: 'text', text: 'The ' },
      { kind: 'bold', text: 'field' },
      { kind: 'text', text: ' is ' },
      { kind: 'italic', text: 'wide' },
      { kind: 'text', text: '.' },
    ])
  })

  it('parses headings, lists, notes, tables and checks', () => {
    const blocks = parseLesson(
      [
        'Intro line one',
        'continues here.',
        '',
        '## Heading',
        '- one',
        '- two',
        '',
        '1. first',
        '2. second',
        '',
        '> A note',
        '> over two lines.',
        '',
        '| A | B |',
        '| --- | --- |',
        '| 1 | **2** |',
        '',
        'Q: Why?',
        'A: Because.',
      ].join('\n'),
    )
    expect(blocks.map((b) => b.kind)).toEqual(['p', 'h2', 'ul', 'ol', 'note', 'table', 'check'])
    expect(blocks[0]).toEqual({
      kind: 'p',
      inline: [{ kind: 'text', text: 'Intro line one continues here.' }],
    })
    expect(blocks[4]).toEqual({
      kind: 'note',
      inline: [{ kind: 'text', text: 'A note over two lines.' }],
    })
    expect(blocks[5]).toMatchObject({
      kind: 'table',
      rows: [[[{ text: '1' }], [{ kind: 'bold' }]]],
    })
  })

  it('renders lesson text as elements, not HTML', () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(LessonPage, {
          slug: 'a',
          initial: { lessons: LESSONS, access: false, finished: [] },
          initialBody: 'Hello <script>alert(1)</script>',
          role: 'player',
          signedIn: true,
        }),
      ),
    )
    expect(html).toContain('Hello &lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})

describe('course view', () => {
  const none = new Set<string>()

  it('groups lessons by module in order', () => {
    expect(groupModules(LESSONS).map((m) => [m.title, m.lessons.map((l) => l.slug)])).toEqual([
      ['Module 1', ['a', 'b']],
      ['Module 2', ['c', 'd']],
    ])
  })

  it('locks paid lessons without access and marks unwritten ones', () => {
    expect(lessonState(LESSONS[1]!, false, none)).toBe('open')
    expect(lessonState(LESSONS[2]!, false, none)).toBe('locked')
    expect(lessonState(LESSONS[2]!, true, none)).toBe('open')
    expect(lessonState(LESSONS[3]!, true, none)).toBe('soon')
    expect(lessonState(LESSONS[1]!, false, new Set(['a']))).toBe('done')
  })

  it('continues at the first open lesson and counts only lessons the reader can open', () => {
    expect(nextLesson(LESSONS, false, new Set(['a']))?.slug).toBe('b')
    expect(nextLesson(LESSONS, false, new Set(['a', 'b']))).toBeNull()
    expect(nextLesson(LESSONS, true, new Set(['a', 'b']))?.slug).toBe('c')
    expect(progress(LESSONS, false, new Set(['a']))).toEqual({ done: 1, total: 2, percent: 50 })
    expect(progress(LESSONS, true, new Set(['a']))).toEqual({ done: 1, total: 3, percent: 33 })
  })

  it('finds the lessons either side across modules', () => {
    expect(neighbours(LESSONS, 'b')).toMatchObject({ prev: { slug: 'a' }, next: { slug: 'c' } })
    expect(neighbours(LESSONS, 'a').prev).toBeNull()
  })

  it('offers the one-time purchase to anyone signed in, whatever their team or plan', () => {
    expect(unlockCall(true, true).action).toEqual({ kind: 'buy', label: 'Buy the course · $29' })
    expect(unlockCall(true, true).text).toContain('one-time $29')
    expect(unlockCall(false, true).action).toMatchObject({
      kind: 'sign-in',
      to: '/login?next=%2Flearn',
    })
    expect(unlockCall(true, false).action.kind).toBe('soon')
  })

  it('reads the purchase return from Stripe', () => {
    expect(purchaseReturn('?purchase=success')).toBe('success')
    expect(purchaseReturn('?purchase=canceled')).toBe('canceled')
    expect(purchaseReturn('?purchase=nope')).toBeNull()
    expect(purchaseReturn('')).toBeNull()
  })
})

describe('course pages', () => {
  const render = (el: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(createElement(MemoryRouter, null, el))

  it('says Coming soon while checkout is off', () => {
    const html = render(
      createElement(CoursePage, {
        initial: { lessons: LESSONS, access: false, finished: [] },
        role: null,
        signedIn: true,
        checkoutEnabled: false,
      }),
    )
    expect(html).toContain('Coming soon')
    expect(html).not.toContain('Buy the course')
  })

  it('shows locked lessons and the Buy button without access', () => {
    const html = render(
      createElement(CoursePage, {
        initial: { lessons: LESSONS, access: false, finished: [] },
        role: 'player',
        signedIn: true,
        checkoutEnabled: true,
      }),
    )
    expect(html).toContain('data-testid="unlock-card"')
    expect(html).toContain('Buy the course · $29')
    expect(html).toContain('data-state="locked"')
    expect(html).toContain('Coming soon')
    expect(html).toContain('Start: a')
  })

  it('hides the upgrade card with access and continues where the reader left off', () => {
    const html = render(
      createElement(CoursePage, {
        initial: { lessons: LESSONS, access: true, finished: ['a', 'b'] },
        role: 'player',
        signedIn: true,
      }),
    )
    expect(html).not.toContain('unlock-card')
    expect(html).not.toContain('data-state="locked"')
    expect(html).toContain('Continue: c')
    expect(html).toContain('2 of 3 lessons finished')
  })

  it('shows the summary and upgrade card on a locked lesson, never its text', () => {
    const html = render(
      createElement(LessonPage, {
        slug: 'c',
        initial: { lessons: LESSONS, access: false, finished: [] },
        initialBody: null,
        role: 'player',
        signedIn: true,
      }),
    )
    expect(html).toContain('About c')
    expect(html).toContain('This lesson is part of the full course')
    expect(html).not.toContain('lesson-body')
  })
})

describe('course content', () => {
  const course = loadCourse() as { lessons: (CourseLesson & { body: string | null })[] }

  it('has a free first module and only free lessons there', () => {
    const first = course.lessons.filter((l) => l.modulePosition === 1)
    expect(first.length).toBeGreaterThan(0)
    expect(first.every((l) => l.free && l.body != null)).toBe(true)
    expect(course.lessons.filter((l) => l.modulePosition > 1).some((l) => l.free)).toBe(false)
  })

  it('ends every written lesson with Check yourself questions that parse', () => {
    for (const l of course.lessons.filter((x) => x.body != null)) {
      const blocks = parseLesson(l.body!)
      const at = blocks.findIndex((b) => b.kind === 'h2' && b.text === 'Check yourself')
      expect(at, l.slug).toBeGreaterThan(0)
      expect(blocks.slice(at + 1).length, l.slug).toBeGreaterThan(0)
      expect(
        blocks.slice(at + 1).every((b) => b.kind === 'check'),
        l.slug,
      ).toBe(true)
    }
  })

  it('has an up-to-date content migration', () => {
    const newest = newestContentMigration() as string | null
    expect(newest, 'run node scripts/build-course.mjs').not.toBeNull()
    expect(readFileSync(newest!, 'utf8')).toBe(courseSql(course))
  })
})

describe('demo course', () => {
  it('bundles the text of free lessons only', async () => {
    const { DEMO_BODIES, DEMO_COURSE } = await import('../src/learn/demoCourse')
    const free = new Set(DEMO_COURSE.lessons.filter((l) => l.free).map((l) => l.slug))
    expect(Object.keys(DEMO_BODIES).every((slug) => free.has(slug))).toBe(true)
    expect(Object.keys(DEMO_BODIES)).toHaveLength(free.size)
  })
})
