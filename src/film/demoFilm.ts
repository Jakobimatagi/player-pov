import type { Film } from '../data/film'

/** Shown with no backend, so the page can be reviewed and tested. */
export const DEMO_FILMS: Film[] = [
  {
    id: 'demo-1',
    teamId: 'demo',
    folderId: 'demo-week',
    title: 'Lincoln at Central',
    opponent: 'Lincoln High',
    gameDate: '2026-11-20',
    source: 'hudl_export',
    durationMs: null,
    status: 'charting',
    createdAt: '2026-11-21T15:00:00Z',
  },
  {
    id: 'demo-2',
    teamId: 'demo',
    folderId: null,
    title: 'Week 11 vs Eastside',
    opponent: 'Eastside',
    gameDate: '2026-11-13',
    source: 'hudl_export',
    durationMs: null,
    status: 'done',
    createdAt: '2026-11-14T15:00:00Z',
  },
  {
    id: 'demo-3',
    teamId: 'demo',
    folderId: null,
    title: 'Scrimmage end zone',
    opponent: null,
    gameDate: '2026-08-15',
    source: 'upload',
    durationMs: 4_980_000,
    status: 'charting',
    createdAt: '2026-08-16T15:00:00Z',
  },
]
