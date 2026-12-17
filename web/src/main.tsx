import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './botid'
import '@fontsource-variable/inter/wght.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)

// Dev-only hook for the browser/Python parity test (tools/parity_test.md); stripped from production builds.
if (import.meta.env.DEV) {
  import('./lib/models').then((m) => { (window as unknown as Record<string, unknown>).__fullbowl = m })
}
