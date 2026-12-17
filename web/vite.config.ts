import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import type { IncomingMessage } from 'node:http'

/**
 * Dev-only: serve web/api/*.ts (Vercel functions with Web Request/Response exports) from the Vite
 * dev server, so `npm run dev` works without `vercel dev`. Production uses Vercel's own runtime.
 */
function devApi(): Plugin {
  return {
    name: 'fullbowl-dev-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res, next) => {
        // same rewrites as vercel.json: mission landing pages are served by api/v.ts
        const v = (req.url ?? '').match(/^\/v\/([^/?#]+)(?:\/(s\.css|a\.js|photo\.jpg))?(?:[?#].*)?$/)
        if (v) req.url = `/api/v?id=${v[1]}${v[2] ? `&a=${{ 's.css': 'css', 'a.js': 'js', 'photo.jpg': 'img' }[v[2]]}` : ''}`
        const url = new URL(req.url ?? '/', 'http://localhost')
        const m = url.pathname.match(/^\/api\/([a-z0-9-]+)$/i)
        if (!m) return next()
        try {
          const mod = await server.ssrLoadModule(`/api/${m[1]}.ts`)
          const handler = mod[req.method ?? 'GET']
          if (typeof handler !== 'function') { res.statusCode = 405; return res.end('method not allowed') }
          const chunks: Buffer[] = []
          for await (const c of req) chunks.push(c as Buffer)
          const headers = new Headers()
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v)
          if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', req.socket.remoteAddress ?? '127.0.0.1')
          const request = new Request(`http://${req.headers.host}${req.url}`, {
            method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
          })
          const response: Response = await handler(request)
          res.statusCode = response.status
          response.headers.forEach((v, k) => res.setHeader(k, v))
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (e) {
          server.config.logger.error(String((e as Error).stack ?? e))
          res.statusCode = 500
          res.end(JSON.stringify({ error: 'internal error' }))
        }
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  // expose .env.local (DATABASE_URL, STRIPE_*) to the dev API handlers only; never to client code
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''))
  return {
    plugins: [react(), tailwindcss(), devApi()],
    optimizeDeps: { exclude: ['onnxruntime-web'] },
    build: {
      rollupOptions: {
        // second entry: BotID for the server-rendered mission landing page, at a stable path api/v.ts can link to
        input: { main: 'index.html', botidLanding: 'src/botidLanding.ts' },
        output: { entryFileNames: (c: { name: string }) => (c.name === 'botidLanding' ? 'assets/botid-landing.js' : 'assets/[name]-[hash].js') },
      },
    },
  }
})
