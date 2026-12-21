import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import ErrorBoundary from './components/ErrorBoundary'
import { Logo, LogoMark } from './components/Logo'
import Dashboard from './pages/Dashboard'
import Models from './pages/Models'
import Feed from './pages/Feed'
import PetPage from './pages/PetPage'
import Thanks from './pages/Thanks'
import Privacy from './pages/Privacy'

// The on-device model runtime (onnxruntime-web) is only downloaded when this page is opened.
const ListPet = lazy(() => import('./pages/ListPet'))
const Studio = lazy(() => import('./pages/Studio'))
const Missions = lazy(() => import('./pages/Missions'))
const Rescuers = lazy(() => import('./pages/Rescuers'))

const NAV: { to: string; label: string; hint: string; page: ComponentType }[] = [
  { to: '/', label: 'Overlooked pets', hint: 'Pets most likely to wait longest', page: Feed },
  { to: '/list', label: 'Preview a listing', hint: 'Predict the wait and the care goal', page: ListPet },
  { to: '/studio', label: 'Pawtrait Studio', hint: 'Best photo and a share card', page: Studio },
  { to: '/missions', label: 'Missions', hint: 'Share links that help pets get seen', page: Missions },
  { to: '/dashboard', label: 'Shelter dashboard', hint: 'Live donation ledger', page: Dashboard },
  { to: '/rescuers', label: 'For rescuers', hint: 'Get verified, see where the money is', page: Rescuers },
  { to: '/models', label: 'How the models work', hint: 'Data, tests and honest numbers', page: Models },
]

function Header() {
  // The menu remembers the page it was opened on, so navigating closes it without an extra render.
  const { pathname } = useLocation()
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname
  const setOpen = (next: boolean | ((o: boolean) => boolean)) =>
    setOpenOn((typeof next === 'function' ? next(open) : next) ? pathname : null)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <header className="sticky top-0 z-40 border-b border-bowl-200/70 bg-white/90 backdrop-blur supports-[backdrop-filter]:bg-white/75">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 lg:h-16">
        <Link to="/" aria-label="FullBowl home" className="rounded-lg focus-visible:outline-2 focus-visible:outline-bowl-500">
          <Logo size={34} bg="#fff" />
        </Link>
        <nav aria-label="Main" className="hidden items-center gap-1 xl:flex">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end
              className={({ isActive }) => `rounded-full px-3 py-1.5 text-sm transition ${isActive
                ? 'bg-bowl-100 font-semibold text-bowl-700' : 'text-ink/70 hover:bg-bowl-50 hover:text-ink'}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="mobile-menu"
          aria-label={open ? 'Close menu' : 'Open menu'}
          className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink hover:bg-bowl-50 xl:hidden">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>
      {open && (
        <nav id="mobile-menu" aria-label="Main" className="border-t border-bowl-100 bg-white xl:hidden">
          <ul className="mx-auto max-w-6xl px-2 py-2">
            {NAV.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} end onClick={() => setOpenOn(null)}
                  className={({ isActive }) => `flex flex-col rounded-xl px-3 py-2.5 ${isActive ? 'bg-bowl-100' : 'active:bg-bowl-50'}`}>
                  {({ isActive }) => (<>
                    <span className={`text-base ${isActive ? 'font-semibold text-bowl-700' : 'font-medium text-ink'}`}>{n.label}</span>
                    <span className="text-xs text-ink/55">{n.hint}</span>
                  </>)}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  )
}

function Footer() {
  return (
    <footer className="mt-8 border-t border-bowl-200/70">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-xs text-ink/55 sm:flex-row sm:items-center sm:justify-between">
        <span className="inline-flex items-center gap-2">
          <LogoMark size={22} />
          <span><strong className="font-semibold text-ink/75">FullBowl</strong>: steady funding for overlooked rescue pets</span>
        </span>
        <span>A demo for PetFinder.my rescue pets · Stripe test mode: no real money moves ·{' '}
          <Link to="/privacy" className="underline underline-offset-2 hover:text-ink">Privacy</Link></span>
      </div>
    </footer>
  )
}

export default function App() {
  const { pathname } = useLocation()
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-8">
        <ErrorBoundary key={pathname}>
        <Suspense fallback={<p className="text-ink/60">Loading…</p>}>
        <Routes>
          {NAV.map(({ to, page: Page }) => (
            <Route key={to} path={to} element={<Page />} />
          ))}
          <Route path="/pet/:id" element={<PetPage />} />
          <Route path="/thanks" element={<Thanks />} />
          <Route path="/privacy" element={<Privacy />} />
        </Routes>
        </Suspense>
        </ErrorBoundary>
      </main>
      <Footer />
    </div>
  )
}
