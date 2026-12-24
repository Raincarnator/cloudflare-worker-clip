import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import { turnRequest, reasons, type TurnStatus } from './turn'

const gb = (b: number) => (b / 1e9).toLocaleString('zh-CN', { maximumFractionDigits: 3 })

export default function TurnPanel() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [info, setInfo] = useState<TurnStatus>({})
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  async function refresh(action: 'status' | 'login' | 'logout' = 'status', code?: string) {
    const id = ++seq.current
    setBusy(true)
    const value = await turnRequest(action, code)
    if (seq.current === id) {
      setInfo(value)
      setBusy(false)
    }
  }
  useEffect(() => {
    void refresh()
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<TurnStatus>).detail
      setInfo(detail)
    }
    window.addEventListener('clip-turn', onChange)
    return () => window.removeEventListener('clip-turn', onChange)
  }, [])
  useEffect(() => {
    if (!info.authenticated) return
    const interval = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 60000)
    return () => clearInterval(interval)
  }, [info.authenticated])

  function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const field = event.currentTarget.elements.namedItem('code') as HTMLInputElement
    void refresh('login', field.value)
    field.value = ''
  }
  const label = info.reason === 'budget' ? '额度保护' : info.warn ? '用量预警'
    : info.authenticated && !info.reason ? '中继已授权' : '中继设置'
  return <>
    <button type="button" className="btn btn-ghost beam-top-btn" onClick={() => {
      dialog.current?.showModal()
      void refresh()
    }}><ShieldCheck size={15} />{label}</button>
    <dialog className="turn-panel" ref={dialog} aria-labelledby="turn-title">
      <div className="turn-heading"><h2 id="turn-title">中继与流量</h2>
        <button type="button" aria-label="关闭" className="btn btn-ghost" onClick={() => dialog.current?.close()}><X size={17} /></button>
      </div>
      <p>先尝试设备直连。直连失败或超时后，已授权的浏览器才能申请 Cloudflare TURN 中继。建议双方在配对前分别验证。</p>
      {info.reason && <p role="status">{reasons[info.reason] ?? '中继暂不可用。'}</p>}
      {!info.authenticated && info.reason !== 'disabled' && <form onSubmit={login}>
        <label>中继访问码<input name="code" className="input" type="password" autoComplete="current-password" maxLength={256} required /></label>
        <button className="btn btn-primary" disabled={busy}>验证访问码</button>
      </form>}
      {info.authenticated && <>
        {info.bytes != null && info.stop && <>
          <strong>本月账户 TURN 下行 · {gb(info.bytes)} GB</strong>
          <progress value={info.bytes} max={info.stop} />
          <p>另预留 {gb(info.reserved ?? 0)} GB。{gb(info.warning!)} GB 预警，{gb(info.stop)} GB 停发。统计按 UTC 月份计算，可能延迟，未计入共享额度的 SFU 用量。</p>
          {info.warn && <p role="alert">已接近中继上限。建议优先使用同一局域网。</p>}
          <small>查询时间 {new Date(info.checkedAt!).toLocaleTimeString('zh-CN')}</small>
        </>}
        <div className="turn-heading">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void refresh()}>刷新用量</button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void refresh('logout')}>退出中继授权</button>
        </div>
      </>}
      <small>验证有效期 1 小时。中继凭证有效期 10 分钟，使用中会尝试续期。退出后不再签发新凭证，已签发的凭证不会立即失效。</small>
    </dialog>
  </>
}
