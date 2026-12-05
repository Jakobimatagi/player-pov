import { Fragment } from 'react'
import { ChevronDown, Lightbulb } from 'lucide-react'
import { parseLesson, type Block, type Inline } from './markdown'

function Text({ inline }: { inline: Inline[] }) {
  return (
    <>
      {inline.map((part, i) =>
        part.kind === 'bold' ? (
          <strong key={i} className="font-semibold text-foreground">
            {part.text}
          </strong>
        ) : part.kind === 'italic' ? (
          <em key={i}>{part.text}</em>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </>
  )
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case 'h2':
      return (
        <h2 className="mt-10 mb-3 font-display text-2xl font-extrabold tracking-wide uppercase">
          {block.text}
        </h2>
      )
    case 'h3':
      return <h3 className="mt-6 mb-2 text-lg font-semibold">{block.text}</h3>
    case 'p':
      return (
        <p className="my-4 leading-7 text-foreground/90">
          <Text inline={block.inline} />
        </p>
      )
    case 'note':
      return (
        <aside className="my-6 flex gap-3 rounded-xl border border-primary/30 bg-primary/10 p-4 leading-7">
          <Lightbulb className="mt-1 size-5 shrink-0 text-primary" aria-hidden />
          <p>
            <Text inline={block.inline} />
          </p>
        </aside>
      )
    case 'ul':
    case 'ol': {
      const List = block.kind
      return (
        <List
          className={`my-4 space-y-2 pl-6 leading-7 text-foreground/90 ${block.kind === 'ul' ? 'list-disc' : 'list-decimal'}`}
        >
          {block.items.map((item, i) => (
            <li key={i}>
              <Text inline={item} />
            </li>
          ))}
        </List>
      )
    }
    case 'table':
      return (
        <div className="my-6 overflow-x-auto rounded-xl border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/60">
              <tr>
                {block.head.map((cell, i) => (
                  <th key={i} className="px-4 py-2.5 font-semibold">
                    <Text inline={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r} className="border-t">
                  {row.map((cell, i) => (
                    <td key={i} className="px-4 py-2.5 align-top text-foreground/90">
                      <Text inline={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'check':
      return (
        <details className="group my-3 rounded-xl border bg-card">
          <summary className="flex cursor-pointer list-none items-start gap-3 p-4 font-medium [&::-webkit-details-marker]:hidden">
            <span className="flex-1">
              <Text inline={block.question} />
            </span>
            <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
              <span className="group-open:hidden">Show answer</span>
              <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
            </span>
          </summary>
          <p className="border-t px-4 py-3 leading-7 text-foreground/90">
            <Text inline={block.answer} />
          </p>
        </details>
      )
  }
}

/** A lesson's text. "Check yourself" questions render as tap-to-reveal answers. */
export function LessonBody({ source }: { source: string }) {
  return (
    <div data-testid="lesson-body">
      {parseLesson(source).map((block, i) => (
        <BlockView key={i} block={block} />
      ))}
    </div>
  )
}
