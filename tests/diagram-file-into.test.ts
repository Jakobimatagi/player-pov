import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { canEditSide } from '../src/auth/sides'
import { RedoIcon, UndoIcon } from '../src/diagram/icons'
import { drawTargets } from '../src/diagram/saveTarget'
import {
  addPlay,
  appendScript,
  forgetScript,
  newScript,
  renameCurrent,
} from '../src/diagram/script'
import type { Folder } from '../src/playbook/folders'

const folder = (id: string, parentId: string | null, extra: Partial<Folder> = {}): Folder => ({
  id,
  name: id,
  parentId,
  kind: 'playbook',
  archived: false,
  ...extra,
})

describe('saving a loose drawing into a playbook', () => {
  it('starts the book with the drawing when the book has none', () => {
    const drawn = renameCurrent(newScript(), 'Mesh')
    expect(appendScript(null, drawn)).toBe(drawn)
  })

  it('adds the drawing after the book’s plays, with fresh ids, and opens it', () => {
    const book = addPlay(newScript(), undefined)
    const drawn = addPlay(renameCurrent(newScript(), 'Mesh'), undefined)
    const next = appendScript(book, drawn)
    expect(next.plays.map((play) => play.name)).toEqual(['Play 1', 'Play 2', 'Mesh', 'Play 2'])
    expect(new Set(next.plays.map((play) => play.id)).size).toBe(4)
    expect(next.index).toBe(2)
    expect(next.plays[2]?.diagram).toBe(drawn.plays[0]?.diagram)
    // The book's own plays are untouched.
    expect(next.plays.slice(0, 2)).toEqual(book.plays)
  })

  it('offers our own live books on sides the coach can edit, by path', () => {
    const folders: Folder[] = [
      folder('Offense', null, { side: 'offense' }),
      folder('Red zone', 'Offense'),
      folder('Defense', null, { side: 'defense' }),
      folder('Shared', null),
      folder('Old', null, { archived: true }),
      folder('Under old', 'Old'),
      folder('Lincoln', null, { kind: 'opponent' }),
    ]
    const head = drawTargets(folders, (side) => canEditSide('head_coach', null, side))
    expect(head.map((target) => target.label)).toEqual([
      'Defense',
      'Offense',
      'Offense / Red zone',
      'Shared',
    ])
    const oc = drawTargets(folders, (side) => canEditSide('coach', 'offense', side))
    expect(oc.map((target) => target.id)).toEqual(['Offense', 'Red zone', 'Shared'])
    expect(drawTargets(folders, (side) => canEditSide('player', null, side))).toEqual([])
  })

  it('forgets the device copy once it is in the book, even with storage blocked', () => {
    const removed: string[] = []
    forgetScript('pov:diagram-script:sandbox', { removeItem: (key) => removed.push(key) })
    expect(removed).toEqual(['pov:diagram-script:sandbox'])
    expect(() =>
      forgetScript('k', {
        removeItem: () => {
          throw new Error('blocked')
        },
      }),
    ).not.toThrow()
    expect(() => forgetScript('k', null)).not.toThrow()
  })
})

describe('diagram toolbar', () => {
  it('draws Undo turning back to the left and Redo turning on to the right', () => {
    const undo = renderToStaticMarkup(createElement(UndoIcon))
    const redo = renderToStaticMarkup(createElement(RedoIcon))
    // The arrowhead sits on the side the arrow turns towards.
    expect(undo).toContain('points="6,2 6,8 12,8"')
    expect(redo).toContain('points="18,2 18,8 12,8"')
  })

  it('does not nest a second main landmark inside the app shell', () => {
    const source = readFileSync('src/diagram/DiagramEditorPage.tsx', 'utf8')
    expect(source).not.toContain('<main')
  })

  it('keeps the search box whole and the shortcuts button off phones', () => {
    const css = readFileSync('src/diagram/editor-ui.css', 'utf8')
    expect(css).toMatch(/\.dge-search \{\s*flex-basis: 100%;/)
    expect(css).toMatch(/\(max-width: 767px\), \(pointer: coarse\) \{\s*\.dge-shortcuts,/)
  })
})
