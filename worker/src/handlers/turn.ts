import type { Hono } from 'hono'
import { getSignedCookie, setSignedCookie, deleteCookie } from 'hono/cookie'
import { extractTurnRelays } from '../lib/beam'
import { checkRateLimit, getClientIp } from '../lib/rateLimit'
import { TTL } from '../lib/turnBudget'
import type { Env } from '../lib/types'

const COOKIE = '__Host-clip-turn'
const SESSION = 3600
const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }]

export function mountTurn(app: Hono<{ Bindings: Env }>) {
  // Legacy clients may discover STUN here but cannot obtain a relay through an anonymous GET.
  app.get('/api/beam/ice', c => c.json({ iceServers: STUN, turn: false }))
  app.post('/api/beam/turn/:action', async c => {
    c.header('Cache-Control', 'private, no-store')
    const env = c.env
    const action = c.req.param('action')
    if (c.req.header('Origin') !== new URL(c.req.url).origin || c.req.header('X-Clip-Turn') !== '1')
      return c.json({ reason: 'origin' }, 403)
    if (action === 'logout') {
      deleteCookie(c, COOKIE, { path: '/', secure: true })
      return c.json({ authenticated: false })
    }
    const code = env.TURN_ACCESS_CODE
    if (!env.APP_PEPPER || env.TURN_ENABLED !== 'true' || !code || code.length < 16 || !env.TURN_API_TOKEN ||
        !env.TURN_KEY_ID || !env.TURN_ACCOUNT_ID || !env.TURN_ANALYTICS_TOKEN || !env.TURN_BUDGET)
      return c.json({ reason: 'disabled', authenticated: false }, 503)

    const ip = getClientIp(c.req.raw)
    const key = env.APP_PEPPER + ':clip-turn:' + code
    let expires = Number(await getSignedCookie(c, key, COOKIE))
    if (action === 'login') {
      if ((await checkRateLimit(env.PASTE_KV, 'turn:login', ip)).limited) return c.json({ reason: 'busy' }, 429)
      const digest = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
      const [expected, supplied] = await Promise.all([digest(encodeURIComponent(code)), digest(c.req.header('Authorization')?.replace(/^Bearer /, '') ?? '')])
      if (!crypto.subtle.timingSafeEqual(expected, supplied)) return c.json({ reason: 'denied' }, 401)
      expires = Date.now() + SESSION * 1000
      await setSignedCookie(c, COOKIE, String(expires), key, {
        httpOnly: true, secure: true, sameSite: 'Strict', path: '/', maxAge: SESSION,
      })
    }
    if (!(expires > Date.now())) return c.json({ reason: 'login', authenticated: false }, 401)
    if (!['login', 'status', 'issue'].includes(action)) return c.notFound()
    const issue = action === 'issue'
    if (issue && (await checkRateLimit(env.PASTE_KV, 'turn:issue', ip)).limited)
      return c.json({ reason: 'busy', authenticated: true }, 429)
    const gate = env.TURN_BUDGET.get(env.TURN_BUDGET.idFromName('account'))
    const usage = await gate.check(issue).catch(() => null)
    if (!usage) return c.json({ authenticated: true, reason: 'analytics' }, 503)
    const info = { ...usage, authenticated: true, expires }
    if (!issue || usage.reason) return c.json(info)
    try {
      const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID)}/credentials/generate-ice-servers`, {
        method: 'POST', headers: { Authorization: 'Bearer ' + env.TURN_API_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: TTL }), signal: AbortSignal.timeout(4000),
      })
      if (!response.ok) throw Error('upstream')
      const relays = extractTurnRelays(await response.json())
      if (!relays.length) throw Error('no relay')
      return c.json({ ...info, turn: true, ttl: TTL, iceServers: [...STUN, ...relays] })
    } catch {
      return c.json({ ...info, reason: 'upstream' }, 503)
    }
  })
}
