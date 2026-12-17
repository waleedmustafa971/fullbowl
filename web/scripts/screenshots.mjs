// Writeup images: the cover (docs/writeup/cover.html → img/cover.png) and screenshots of the running app, taken with
// headless Chrome over the DevTools protocol (Node's built-in WebSocket; no extra packages).
// Usage (from web/): node scripts/screenshots.mjs [BASE_URL]   default http://localhost:5199
//   CHROME=/path/to/chrome overrides the browser. Pet photos come from competition data, so every screenshot except
//   the cover is gitignored: upload them to the Kaggle writeup, never commit them.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch, sleep } from './_cdp.mjs'

const BASE = (process.argv[2] ?? 'http://localhost:5199').replace(/\/$/, '')
const OUT = resolve('../docs/writeup/img')
const { send, evaluate, until, viewport, open, setFiles, close } = await launch()

// Scroll so the heading that starts with `text` sits just under the sticky header.
const scrollTo = (text) => evaluate(`(() => {
  const h = [...document.querySelectorAll('h1,h2,h3')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}))
  if (!h) return false
  const header = document.querySelector('header'); window.scrollTo(0, h.getBoundingClientRect().top + scrollY - (header?.offsetHeight ?? 0) - 16)
  return true })()`)
async function capture(name) {
  await evaluate('document.fonts.ready.then(() => Promise.all([...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight).map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r })))).then(() => true)')
  await sleep(400)
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, 'base64'))
  console.log(`wrote docs/writeup/img/${name}.png`)
}
const textIs = (s) => `document.querySelector('main')?.innerText.includes(${JSON.stringify(s)})`

// Two photos from the demo catalogue with very different appeal (same species), for Studio.
const pets = JSON.parse(readFileSync('public/demo/pets.json', 'utf8'))
const list = Array.isArray(pets) ? pets : pets.pets
const dogs = list.filter((p) => p.type === 'Dog' || p.type === 1 || p.type === 'dog').sort((a, b) => b.appealPct - a.appealPct)
const photoPath = (p) => resolve('public', p.photo.replace(/^\//, ''))
const top = list.slice().sort((a, b) => b.proba?.[4] - a.proba?.[4] || b.longStay - a.longStay)[0]

try {
  await viewport(1120, 560, 2)
  await open(pathToFileURL(resolve('../docs/writeup/cover.html')).href)
  await capture('cover')

  await viewport(1440, 900, 1)
  await open(`${BASE}/`); await until(`document.querySelectorAll('main a[href^="/pet/"]').length >= 6`, 'feed'); await capture('01_feed_desktop')
  await open(`${BASE}/pet/${top.id}`); await until(textIs('raised of'), 'pet page'); await capture('02_pet_desktop')
  await open(`${BASE}/list`); await until(textIs('Chance of waiting more than 100 days'), 'listing model')
  await setFiles('main input[type=file]', [photoPath(dogs.at(-1))]); await until(textIs('Photo appeal: higher than'), 'listing photo', 120000)
  await capture('03_listing_preview')
  await open(`${BASE}/studio`); await until(`!!document.querySelector('main input[type=file]')`, 'studio')
  await setFiles('main input[type=file]', [photoPath(dogs[0]), photoPath(dogs.at(-1))]); await until(textIs('Best cover'), 'studio scores', 120000)
  await scrollTo('Pawtrait Studio'); await capture('04_studio')
  await open(`${BASE}/missions`); await until(textIs('verified human visit'), 'missions'); await capture('05_missions')
  await open(`${BASE}/rescuers`); await until(textIs('Where the money is'), 'rescuers'); await scrollTo('Where the money is'); await capture('06_rescuers_money')
  await open(`${BASE}/models`); await until(textIs('Limits we know about'), 'models')
  for (const [name, heading] of [['07_models_need', '1 ·'], ['08_models_appeal', '2 ·'], ['09_models_shield', '3 ·'], ['10_models_cost', '7 ·']]) {
    if (!(await scrollTo(heading))) throw new Error(`no section ${heading}`)
    await capture(name)
  }

  await viewport(390, 844, 2)
  await open(`${BASE}/`); await until(`document.querySelectorAll('main a[href^="/pet/"]').length >= 2`, 'feed'); await capture('11_feed_mobile')
  await open(`${BASE}/pet/${top.id}`); await until(textIs('raised of'), 'pet page'); await capture('12_pet_mobile')
} finally {
  await close()
}
