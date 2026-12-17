// Minimal Chrome DevTools Protocol client for the measurement and screenshot scripts: launches headless Chrome with a
// fresh profile and drives one page over Node's built-in WebSocket. No packages.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function launch() {
  const exe = process.env.CHROME ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(existsSync)
  if (!exe) throw new Error('Chrome not found: set CHROME')
  const profile = mkdtempSync(join(tmpdir(), 'fb-cdp-'))
  const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars',
    '--no-first-run', '--no-default-browser-check', '--mute-audio', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const port = await new Promise((ok, fail) => {
    let err = ''
    chrome.stderr.on('data', (d) => { err += d; const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(err); if (m) ok(Number(m[1])) })
    chrome.on('exit', (c) => fail(new Error(`chrome exited ${c}: ${err.slice(-400)}`)))
  })
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((ok) => ws.addEventListener('open', ok, { once: true }))
  let seq = 0
  const pending = new Map(), waiters = []
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id)
      if (m.error) p.fail(new Error(m.error.message)); else p.ok(m.result)
    } else if (m.method) for (const w of [...waiters]) if (w.method === m.method) { waiters.splice(waiters.indexOf(w), 1); w.ok(m.params) }
  })
  const send = (method, params = {}) => new Promise((ok, fail) => { const id = ++seq; pending.set(id, { ok, fail }); ws.send(JSON.stringify({ id, method, params })) })
  const once = (method) => new Promise((ok) => waiters.push({ method, ok }))
  const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
  async function until(expression, what, ms = 60000) {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (await evaluate(expression)) return
    throw new Error(`timed out waiting for ${what}`)
  }
  async function viewport(width, height, scale) {
    const mobile = width < 600
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile })
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile })
  }
  async function open(url) {
    const loaded = once('Page.loadEventFired')
    await send('Page.navigate', { url })
    await loaded
  }
  async function setFiles(selector, files) {
    const { root } = await send('DOM.getDocument', { depth: -1 })
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
    if (!nodeId) throw new Error(`no ${selector}`)
    await send('DOM.setFileInputFiles', { nodeId, files })
  }
  async function close() {
    ws.close(); chrome.kill()
    await sleep(500)
    try { rmSync(profile, { recursive: true, force: true }) } catch { /* Chrome may hold files briefly */ }
  }
  await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable')
  return { send, once, evaluate, until, viewport, open, setFiles, close }
}
