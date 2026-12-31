import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router'
import {
  AcceptInvitePage,
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from '../auth/pages'
import { HomePage, SessionLayout, WatchPage } from './HomeGate'
import { NotFoundPage, RouteErrorPage } from './NotFoundPage'
import { ChartPage } from '../chart/ChartPage'
import { ChartImportPage } from '../film/ChartImportPage'
import { CutGamePage } from '../film/CutGamePage'
import { FilmPage } from '../film/FilmPage'
import { PlaybookPage } from '../playbook/PlaybookPage'
import { PlaySheetPage } from '../playsheet/PlaySheetPage'
import { HomeworkPage } from '../reps/HomeworkPage'
import { CatalogPage } from '../learn/CatalogPage'
import { CoursePage } from '../learn/CoursePage'
import { LessonPage } from '../learn/LessonPage'
import { RepsPage } from '../reps/RepsPage'
import { ActivityPage } from '../team/ActivityPage'
import { AdminPage } from '../admin/AdminPage'
import { BillingPage } from '../team/BillingPage'
import { DepthChartPage } from '../team/DepthChartPage'
import { RosterSheetPage } from '../team/RosterSheetPage'
import { TeamPage } from '../team/TeamPage'
import { READ_TRAINER_VISIBLE } from '../read/flags'
import { AGENTS_ENABLED } from '../agents/flags'
import { AgentsPage } from '../agents/AgentsPage'
import { ConsentPage } from '../agents/ConsentPage'

/** The old SVG draw board lived at /dev/editor and /draw. Both now open the diagram editor. */
function ToDiagram() {
  const { search } = useLocation()
  return <Navigate to={`/diagram${search}`} replace />
}

const router = createBrowserRouter([
  {
    element: <SessionLayout />,
    // A page that throws gets a branded error screen instead of the router's debug page.
    errorElement: <RouteErrorPage />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/login', element: <LoginPage /> },
      { path: '/signup', element: <SignupPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/accept-invite', element: <AcceptInvitePage /> },
      { path: '/watch/draft/:draftKey', element: <WatchPage /> },
      { path: '/watch/:playId', element: <WatchPage /> },
      { path: '/team', element: <TeamPage /> },
      { path: '/team/roster', element: <RosterSheetPage /> },
      { path: '/team/depth', element: <DepthChartPage /> },
      { path: '/team/activity', element: <ActivityPage /> },
      { path: '/team/billing', element: <BillingPage /> },
      // A coach's own AI agent (see agents/flags.ts).
      ...(AGENTS_ENABLED
        ? [
            { path: '/team/agents', element: <AgentsPage /> },
            { path: '/oauth/consent', element: <ConsentPage /> },
          ]
        : []),
      { path: '/playbook', element: <PlaybookPage /> },
      { path: '/film', element: <FilmPage /> },
      { path: '/chart', element: <ChartImportPage /> },
      // Cut a whole-game video into one clip per play, on the coach's computer.
      { path: '/chart/cut', element: <CutGamePage /> },
      { path: '/chart/:gameId', element: <ChartPage /> },
      { path: '/plays/:playId', element: <PlaySheetPage /> },
      { path: '/plays/:playId/reps', element: <RepsPage /> },
      { path: '/homework/:assignmentId', element: <HomeworkPage /> },
      { path: '/learn', element: <CatalogPage /> },
      // Also the old /learn/<lesson> links, which redirect to /learn/football-iq/<lesson>.
      { path: '/learn/:course', element: <CoursePage /> },
      { path: '/learn/:course/:slug', element: <LessonPage /> },
      // The owner's dashboard. Everyone else gets Page not found (see admin/AdminPage.tsx).
      { path: '/admin', element: <AdminPage /> },
      // The 3D QB read trainer, hidden for now (see read/flags.ts).
      ...(READ_TRAINER_VISIBLE
        ? [
            {
              path: '/read',
              lazy: async () => {
                const { ReadPage } = await import('../read/ReadPage')
                return { Component: ReadPage }
              },
            },
          ]
        : []),
      // Draw a play, optionally into a playbook: /diagram?playbook=<folder id>.
      {
        path: '/diagram',
        lazy: async () => {
          const { DiagramEditorPage } = await import('../diagram/DiagramEditorPage')
          return { Component: DiagramEditorPage }
        },
      },
      // Player detection timing on a local clip (#101), until assisted tracking hosts it.
      {
        path: '/dev/detect',
        lazy: async () => {
          const { DetectPage } = await import('../vision/DetectPage')
          return { Component: DetectPage }
        },
      },
      { path: '/draw', element: <ToDiagram /> },
      { path: '/dev/editor', element: <ToDiagram /> },
      // Anything else (an old link, a typo, a hidden page) gets a way back home.
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])

export function AppRouter() {
  return <RouterProvider router={router} />
}
