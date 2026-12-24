import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { timingSafeEqual } from 'node:crypto'
import { build } from '../worker/node_modules/esbuild/lib/main.js'
import { budgetState, GB, parseUsage, status, TTL } from '../worker/src/lib/turnBudget.ts'

const now = Date.parse('2026-12-31T23:59:00Z')
const state = (n, issued = []) => ({ month: '2026-12', peak: n * GB, issued })
test('rejects missing account, partial GraphQL errors and invalid totals', () => {
  const entry = groups => ({ data: { viewer: { accounts: [{ callsTurnUsageAdaptiveGroups: groups }] } } })
  for (const bad of [null, {}, { ...entry([]), errors: [{}] }, entry([{}]), entry([{ sum: { egressBytes: -1 } }])])
    assert.throws(() => parseUsage(bad))
  assert.equal(parseUsage(entry([])), 0)
  assert.equal(parseUsage(entry([{ sum: { egressBytes: 123 } }])), 123)
})
test('warns at 800 GB and blocks before new exposure would exceed 900 GB', () => {
  assert.equal(status(state(799)).warn, false)
  assert.equal(status(state(800)).warn, true)
  assert.equal(status(state(895)).reason, null)
  assert.equal(status(state(895, [now])).reason, 'budget')
  assert.equal(status(state(900)).reason, 'budget')
  assert.equal(status(state(0, Array(32).fill(now))).reason, 'busy')
})
test('high water mark survives delayed reports, reservations survive UTC rollover', () => {
  const current = budgetState(state(900, [now]), 1, now)
  assert.equal(current.peak, 900 * GB)
  const next = budgetState(current, 10, now + 60000)
  assert.equal(next.peak, 10)
  assert.equal(next.issued.length, 1)
  assert.equal(budgetState(next, 12, now + 720000).issued.length, 0)
})

// Exercise the real Hono middleware, with only the external services mocked.
const bundle = await build({
  stdin: { contents: `
    import { Hono } from 'hono'
    import { mountTurn } from './src/handlers/turn'
    export const app = new Hono()
    mountTurn(app)
  `, resolveDir: fileURLToPath(new URL('../worker/', import.meta.url)) },
  write: false, bundle: true, format: 'esm', platform: 'node',
})
const { app } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
test('authentication, origin, signed cookies, budget and failed analytics gate all issuance', async () => {
  const url = 'https://clip.example'
  const code = 'fixture-access-code'
  let calls = 0, cookie = '', usage = status(state(10))
  const env = {
    FRONTEND_ORIGIN: url, TURN_ENABLED: 'true', APP_PEPPER: 'test',
    TURN_ACCOUNT_ID: 'a'.repeat(32), TURN_KEY_ID: 'id', TURN_API_TOKEN: 'secret',
    TURN_ACCESS_CODE: code, TURN_ANALYTICS_TOKEN: 'analytics',
    TURN_BUDGET: { idFromName: () => 1, get: () => ({ check: async () => usage }) },
    PASTE_KV: { get: async () => null, put: async () => {} },
  }
  const call = (action, pass = '', origin = url) => app.request(url + '/api/beam/turn/' + action, {
    method: 'POST', headers: { Origin: origin, 'X-Clip-Turn': '1', Authorization: 'Bearer ' + pass, Cookie: cookie },
  }, env)
  const native = globalThis.fetch
  crypto.subtle.timingSafeEqual = timingSafeEqual
  globalThis.fetch = async (endpoint, init) => {
    calls++
    assert.equal(JSON.parse(init.body).ttl, 600)
    return Response.json({ iceServers: { urls: ['turn:turn.cloudflare.com:3478'], username: 'test', credential: 'short' } })
  }
  try {
    assert.equal((await (await app.request(url + '/api/beam/ice', {}, env)).json()).turn, false)
    assert.equal((await call('issue')).status, 401)
    assert.equal((await call('login', code, 'https://other.example')).status, 403)
    assert.equal((await call('login', 'wrong')).status, 401)
    const login = await call('login', code)
    assert.equal(login.status, 200)
    const set = login.headers.get('set-cookie')
    assert.match(set, /HttpOnly/i)
    assert.match(set, /Secure/i)
    cookie = set.split(';')[0] + 'x'
    assert.equal((await call('issue')).status, 401)
    cookie = set.split(';')[0]
    usage = null
    assert.equal((await call('issue')).status, 503)
    usage = status(state(900))
    assert.equal((await (await call('issue')).json()).reason, 'budget')
    assert.equal(calls, 0)
    usage = status(state(1))
    const result = await (await call('issue')).json()
    assert.equal(result.turn, true)
    assert.equal(result.ttl, TTL)
    assert.equal(calls, 1)
    assert.match((await call('logout')).headers.get('set-cookie'), /Max-Age=0/i)
    env.TURN_ENABLED = 'false'
    assert.equal((await call('issue')).status, 503)
    assert.equal(calls, 1)
  } finally {
    globalThis.fetch = native
    delete crypto.subtle.timingSafeEqual
  }
})

test('a fresh peer stays STUN-only before and after a fallback, detects relay at either end', async () => {
  const mod = await build({
    stdin: { contents: `
      export { getRtcConfig } from './src/beam/beamProtocol'
      export { routeLabel } from './src/beam/turn'
    `, resolveDir: fileURLToPath(new URL('../frontend/', import.meta.url)) },
    write: false, bundle: true, format: 'esm', platform: 'browser',
  })
  const { getRtcConfig, routeLabel } = await import('data:text/javascript;base64,' + Buffer.from(mod.outputFiles[0].contents).toString('base64'))
  const native = globalThis.fetch
  globalThis.window = new EventTarget()
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    return Response.json({ authenticated: true, turn: true, iceServers: [{ urls: 'turn:turn.cloudflare.com:3478' }] })
  }
  try {
    assert.equal((await getRtcConfig()).iceServers.every(x => x.urls.startsWith('stun:')), true)
    assert.equal(calls, 0)
    assert.equal((await getRtcConfig(true)).iceServers[0].urls.startsWith('turn:'), true)
    assert.equal((await getRtcConfig()).iceServers.every(x => x.urls.startsWith('stun:')), true)
    assert.equal(calls, 1)
    const pair = (a, b) => routeLabel(new Map([
      ['t', { type: 'transport', selectedCandidatePairId: 'p' }],
      ['p', { type: 'candidate-pair', id: 'p', localCandidateId: 'a', remoteCandidateId: 'b' }],
      ['a', { candidateType: a }], ['b', { candidateType: b }],
    ]))
    assert.equal(pair('host', 'host'), '局域网直连')
    assert.equal(pair('srflx', 'host'), '互联网直连')
    assert.equal(pair('host', 'relay'), 'TURN 中继')
    assert.equal(pair('relay', 'host'), 'TURN 中继')
    globalThis.fetch = async () => { throw Error('offline') }
    assert.equal((await getRtcConfig(true)).iceServers.every(x => x.urls.startsWith('stun:')), true)
  } finally {
    globalThis.fetch = native
    delete globalThis.window
  }
})
