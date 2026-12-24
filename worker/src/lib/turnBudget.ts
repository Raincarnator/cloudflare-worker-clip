// Decimal GB, matching the provider's pricing units. This reserve is not a byte cap.
export const GB = 1_000_000_000
export const TTL = 600
export const WARN = 800 * GB
export const STOP = 900 * GB
export const RESERVE = 5 * GB
const WINDOW = (TTL + 120) * 1000

export interface Budget {
  month: string
  peak: number
  issued: number[]
}

export function budgetState(previous: Budget | undefined, bytes: number, now: number): Budget {
  const month = new Date(now).toISOString().slice(0, 7)
  return {
    month,
    peak: Math.max(previous?.month === month ? previous.peak : 0, bytes),
    // Outstanding credentials can still relay after midnight UTC.
    issued: (previous?.issued ?? []).filter(at => at > now - WINDOW),
  }
}

export function status(state: Budget) {
  const reserved = state.issued.length * RESERVE
  const blocked = state.peak + reserved + RESERVE > STOP
  return {
    month: state.month, bytes: state.peak, reserved, warning: WARN, stop: STOP,
    reason: blocked ? 'budget' : state.issued.length >= 32 ? 'busy' : null,
    warn: state.peak + reserved >= WARN,
  }
}

export function parseUsage(payload: unknown): number {
  const json = payload as { errors?: unknown[]; data?: { viewer?: { accounts?: {
    callsTurnUsageAdaptiveGroups?: { sum?: { egressBytes?: number } }[]
  }[] } } }
  const accounts = json?.data?.viewer?.accounts
  if (json?.errors?.length || !Array.isArray(accounts) || accounts.length !== 1) throw Error('analytics')
  const groups = accounts[0]?.callsTurnUsageAdaptiveGroups
  if (!Array.isArray(groups) || groups.length > 1) throw Error('analytics')
  if (!groups.length) return 0
  const bytes = groups[0]?.sum?.egressBytes
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0) throw Error('analytics')
  return bytes
}

export async function readUsage(account: string, token: string, now: number) {
  const today = new Date(now).toISOString().slice(0, 10)
  // No dimensions or key filter: cumulative TURN egress across the entire account.
  if (!/^[a-f0-9]{32}$/.test(account)) throw Error('account')
  const query = `{ viewer { accounts(filter:{accountTag:"${account}"}) {
    callsTurnUsageAdaptiveGroups(limit:1, filter:{date_geq:"${today.slice(0,7)}-01",date_leq:"${today}"}) {
      sum { egressBytes }
    }
  } } }`
  const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }), signal: AbortSignal.timeout(4500),
  })
  if (!response.ok) throw Error('analytics')
  return parseUsage(await response.json())
}
