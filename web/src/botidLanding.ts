// Built as a fixed-name bundle (assets/botid-landing.js, see vite.config.ts) and loaded by the server-rendered
// mission landing page (api/v.ts) before its visit script, so the visit beacon carries BotID's challenge headers.
import { initBotId } from 'botid/client/core'

initBotId({ protect: [{ path: '/api/visit', method: 'POST' }] })
