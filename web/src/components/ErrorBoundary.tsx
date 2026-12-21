import { Component, type ReactNode } from 'react'

// Shows a recoverable message instead of a blank page if a page throws while rendering (for example, a data file
// from an older deploy still sitting in the browser cache). Keyed by route in App, so navigating away resets it.
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.error('page failed to render', error)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="max-w-xl rounded-2xl bg-white p-6 ring-1 ring-bowl-100">
        <p className="font-semibold">This page did not load properly.</p>
        <p className="mt-1 text-sm text-ink/70">The site was probably updated while an older copy was open. Reloading fetches the latest version.</p>
        <button type="button" onClick={() => location.reload()} className="mt-3 rounded-lg bg-bowl-600 px-4 py-2 text-sm font-semibold text-white">
          Reload
        </button>
      </div>
    )
  }
}
