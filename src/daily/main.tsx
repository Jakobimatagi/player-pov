// The 2D Daily Read at /daily. Theme first, as in the app, so its styles land in the right layer.
import '../index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DailyPage } from './DailyPage'

const root = document.getElementById('root')
if (root == null) throw new Error('Missing #root')

createRoot(root).render(
  <StrictMode>
    <DailyPage />
  </StrictMode>,
)
