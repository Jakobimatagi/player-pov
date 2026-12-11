// Theme first, as in the app, so the game's styles land in the right layer.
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
