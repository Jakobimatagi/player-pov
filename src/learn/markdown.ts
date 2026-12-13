/**
 * The small Markdown subset lessons are written in (course/football-iq/*.md). Parsed to
 * blocks and rendered as React elements, never as HTML, so lesson text cannot inject markup.
 *
 *   ## Heading / ### Subheading
 *   - item / 1. item
 *   > a coach's note
 *   | a | b |   (first row is the header, second row is the --- separator)
 *   Q: question / A: answer   (pairs, rendered as tap-to-reveal checks)
 *   **bold** and *italic* (or _italic_, as Prettier writes it) inside any text
 */

export type Inline = { kind: 'text' | 'bold' | 'italic'; text: string }

export type Block =
  | { kind: 'h2' | 'h3'; text: string }
  | { kind: 'p'; inline: Inline[] }
  | { kind: 'note'; inline: Inline[] }
  | { kind: 'ul' | 'ol'; items: Inline[][] }
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { kind: 'check'; question: Inline[]; answer: Inline[] }

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  // _italic_ only at word edges, so snake_case words stay plain.
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|(?<![\w_])_([^_\s](?:[^_]*?[^_\s])?)_(?![\w_])/g
  let last = 0
  for (const m of text.matchAll(re)) {
    const at = m.index
    if (at > last) out.push({ kind: 'text', text: text.slice(last, at) })
    if (m[1] != null) out.push({ kind: 'bold', text: m[1] })
    else if (m[2] != null) out.push({ kind: 'italic', text: m[2] })
    else if (m[3] != null) out.push({ kind: 'italic', text: m[3] })
    last = at + m[0].length
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => parseInline(c.trim()))

export function parseLesson(source: string): Block[] {
  const blocks: Block[] = []
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  const at = (n: number) => lines[n] ?? ''
  while (i < lines.length) {
    const line = at(i)
    const trimmed = line.trim()
    if (trimmed === '') {
      i++
      continue
    }
    if (trimmed.startsWith('### ')) {
      blocks.push({ kind: 'h3', text: trimmed.slice(4) })
      i++
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ kind: 'h2', text: trimmed.slice(3) })
      i++
    } else if (trimmed.startsWith('>')) {
      const parts: string[] = []
      while (i < lines.length && at(i).trim().startsWith('>')) {
        parts.push(at(i).trim().replace(/^>\s?/, ''))
        i++
      }
      blocks.push({ kind: 'note', inline: parseInline(parts.join(' ')) })
    } else if (/^[-*] /.test(trimmed)) {
      const items: Inline[][] = []
      while (i < lines.length && /^[-*] /.test(at(i).trim())) {
        items.push(parseInline(at(i).trim().slice(2)))
        i++
      }
      blocks.push({ kind: 'ul', items })
    } else if (/^\d+\. /.test(trimmed)) {
      const items: Inline[][] = []
      while (i < lines.length && /^\d+\. /.test(at(i).trim())) {
        items.push(
          parseInline(
            at(i)
              .trim()
              .replace(/^\d+\. /, ''),
          ),
        )
        i++
      }
      blocks.push({ kind: 'ol', items })
    } else if (trimmed.startsWith('|') && /^\|?\s*:?-{3,}/.test(at(i + 1).trim())) {
      const head = cells(trimmed)
      i += 2
      const rows: Inline[][][] = []
      while (i < lines.length && at(i).trim().startsWith('|')) {
        rows.push(cells(at(i)))
        i++
      }
      blocks.push({ kind: 'table', head, rows })
    } else if (
      trimmed.startsWith('Q: ') &&
      at(i + 1)
        .trim()
        .startsWith('A: ')
    ) {
      blocks.push({
        kind: 'check',
        question: parseInline(trimmed.slice(3)),
        answer: parseInline(
          at(i + 1)
            .trim()
            .slice(3),
        ),
      })
      i += 2
    } else {
      const parts: string[] = []
      while (i < lines.length && isParagraphLine(at(i), at(i + 1))) {
        parts.push(at(i).trim())
        i++
      }
      blocks.push({ kind: 'p', inline: parseInline(parts.join(' ')) })
    }
  }
  return blocks
}

function isParagraphLine(line: string, next: string): boolean {
  const t = line.trim()
  if (t === '' || t.startsWith('#') || t.startsWith('>') || /^[-*] /.test(t)) return false
  if (/^\d+\. /.test(t)) return false
  if (t.startsWith('|') && /^\|?\s*:?-{3,}/.test(next.trim())) return false
  if (t.startsWith('Q: ') && next.trim().startsWith('A: ')) return false
  return true
}
