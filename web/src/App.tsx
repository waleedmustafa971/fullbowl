import { lazy, Suspense, type ComponentType } from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import Dashboard from './pages/Dashboard'
import Models from './pages/Models'
import Feed from './pages/Feed'
import PetPage from './pages/PetPage'
import Thanks from './pages/Thanks'

// The on-device model runtime (onnxruntime-web) is only downloaded when this page is opened.
const ListPet = lazy(() => import('./pages/ListPet'))
const Studio = lazy(() => import('./pages/Studio'))
const Missions = lazy(() => import('./pages/Missions'))

const NAV: { to: string; label: string; page: ComponentType }[] = [
  { to: '/', label: 'Overlooked pets', page: Feed },
  { to: '/list', label: 'List a pet', page: ListPet },
  { to: '/studio', label: 'Pawtrait Studio', page: Studio },
  { to: '/missions', label: 'Missions', page: Missions },
  { to: '/dashboard', label: 'Shelter dashboard', page: Dashboard },
  { to: '/models', label: 'How the models work', page: Models },
]

export default function App() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-bowl-200 bg-white/80 backdrop-blur">
        <nav className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
          <span className="mr-4 text-xl font-bold text-bowl-600">FullBowl</span>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end
              className={({ isActive }) =>
                `text-sm ${isActive ? 'font-semibold text-bowl-700' : 'text-ink/70 hover:text-ink'}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Suspense fallback={<p className="text-ink/60">Loading…</p>}>
        <Routes>
          {NAV.map(({ to, page: Page }) => (
            <Route key={to} path={to} element={<Page />} />
          ))}
          <Route path="/pet/:id" element={<PetPage />} />
          <Route path="/thanks" element={<Thanks />} />
        </Routes>
        </Suspense>
      </main>
    </div>
  )
}
