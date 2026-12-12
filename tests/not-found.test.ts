import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it } from 'vitest'
import { NotFoundPage, RouteErrorPage } from '../src/app/NotFoundPage'

describe('not-found page', () => {
  it('says the page is missing and links home', () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(NotFoundPage)),
    )
    expect(html).toContain('Page not found')
    expect(html).toContain('href="/"')
    expect(html).toContain('Go home')
    expect(html).not.toContain('Hey developer')
  })

  it('catches every unknown address inside the app layout', () => {
    const routes = [
      {
        id: 'root',
        children: [
          { path: '/', element: null },
          { path: '/playbook', element: null },
          { path: '*', element: null },
        ],
      },
    ]
    for (const path of ['/pricing', '/settings', '/read']) {
      const router = createMemoryRouter(routes, { initialEntries: [path] })
      expect(router.state.errors).toBeNull()
      expect(router.state.matches.at(-1)?.route.path).toBe('*')
    }
    const source = readFileSync('src/app/router.tsx', 'utf8')
    expect(source).toContain("{ path: '*', element: <NotFoundPage /> }")
    expect(source).toContain('errorElement: <RouteErrorPage />')
  })

  it('shows a branded error with a way home when a page throws', () => {
    const router = createMemoryRouter(
      [
        {
          id: 'root',
          errorElement: createElement(RouteErrorPage),
          children: [{ path: '/', element: null }],
        },
      ],
      { initialEntries: ['/'], hydrationData: { errors: { root: new Error('boom') } } },
    )
    const html = renderToStaticMarkup(createElement(RouterProvider, { router }))
    expect(html).toContain('Something went wrong')
    expect(html).toContain('href="/"')
    expect(html).not.toContain('Unexpected Application Error')
  })
})
