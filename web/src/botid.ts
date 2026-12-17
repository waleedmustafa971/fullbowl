// Vercel BotID (invisible browser check) for the app's write endpoints. The server side calls isBot() in exactly
// these handlers (api/_lib/server.ts). Mission landing pages load src/botidLanding.ts for /api/visit.
import { initBotId } from 'botid/client/core'

initBotId({
  protect: [
    { path: '/api/checkout', method: 'POST' },
    { path: '/api/share', method: 'POST' },
    { path: '/api/rescuers', method: 'POST' }, // rescuer applications
  ],
})
