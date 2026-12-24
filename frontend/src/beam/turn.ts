import { BASE } from '../lib/api'

export interface TurnStatus {
  authenticated?: boolean
  expires?: number
  checkedAt?: number
  bytes?: number
  reserved?: number
  warning?: number
  stop?: number
  warn?: boolean
  reason?: string | null
}

interface Reply extends TurnStatus {
  iceServers?: RTCIceServer[]
  turn?: boolean
}

export const reasons: Record<string, string> = {
  disabled: '本站未启用中继，仍可直接传输。',
  login: '需要先验证中继访问码。',
  denied: '访问码不正确。',
  busy: '签发或访问次数已达上限，请稍后重试。',
  analytics: '无法核实账户用量，已暂停签发。',
  upstream: '暂时无法获取中继凭证，请稍后重试。',
  origin: '请从本站进入中继设置。',
  budget: '已触发月度额度保护，暂停签发和续期。',
  network: '无法连接中继管理服务。',
}

export async function turnRequest(action: 'status' | 'issue' | 'login' | 'logout', code?: string): Promise<Reply> {
  try {
    const headers: Record<string, string> = { 'X-Clip-Turn': '1' }
    if (code) headers.Authorization = 'Bearer ' + encodeURIComponent(code)
    const r = await fetch(BASE + '/api/beam/turn/' + action, {
      method: 'POST', cache: 'no-store', credentials: 'same-origin', headers,
      signal: AbortSignal.timeout(9500),
    })
    const result = await r.json() as Reply
    if (!r.ok && !result.reason) throw Error('response')
    return result
  } catch { return { reason: 'network' } }
}

export function routeLabel(stats: RTCStatsReport) {
  let pairId: string | undefined
  stats.forEach(s => {
    if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId
  })
  let label: string | null = null
  stats.forEach(s => {
    if (s.type !== 'candidate-pair' || !(pairId ? s.id === pairId : s.nominated && s.state === 'succeeded')) return
    const local = stats.get(s.localCandidateId)?.candidateType
    const remote = stats.get(s.remoteCandidateId)?.candidateType
    label = local === 'relay' || remote === 'relay' ? 'TURN 中继'
      : local === 'host' && remote === 'host' ? '局域网直连' : '互联网直连'
  })
  return label
}
