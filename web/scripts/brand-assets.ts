// Writes the static brand SVGs in public/ from the shared geometry in src/lib/brand.ts.
// Usage (from web/): npx tsx scripts/brand-assets.ts
// The PNG icons (apple-touch-icon, icon-192/512, favicon-32, og-image) were rendered from these SVGs in a browser
// canvas (so the og-image text uses the same Inter font as the site).
import { writeFileSync } from 'node:fs'
import { appIconSvg, logoMarkSvg } from '../src/lib/brand.ts'

writeFileSync('public/logo.svg', logoMarkSvg() + '\n')
writeFileSync('public/favicon.svg', appIconSvg() + '\n')
writeFileSync('public/icon-full-bleed.svg', appIconSvg(0) + '\n') // square source for PNG app icons (platforms round them)
console.log('wrote public/logo.svg, public/favicon.svg, public/icon-full-bleed.svg')
