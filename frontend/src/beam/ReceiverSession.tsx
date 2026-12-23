import { ArrowDownToLine, Check, File as FileIcon, FolderOpen, RotateCcw, ShieldCheck, TriangleAlert, X } from 'lucide-react'
import { canPickFolder, canStreamToDisk, MEMORY_LIMIT } from './diskWriter'
import { formatBytes, formatDuration } from './beamProtocol'
import { Person, Progress } from './BeamBits'
import type { ReceivedFile, ReceiverState } from './beamReceiver'

export interface ReceiverActions {
  onAccept: () => void
  onDecline: () => void
  onAcceptAll: (on: boolean) => void
  onCancelFile: () => void
  onDisconnect: () => void
  onReconnect: () => void
  onReset: () => void
}

/** The receiver's whole visit: connecting, then files arriving one at a time, until someone ends it. */
export default function ReceiverSession({ state, actions }: { state: ReceiverState; actions: ReceiverActions }) {
  const { phase } = state

  if (phase === 'error') {
    return (
      <div className="beam-result is-error" role="alert">
        <TriangleAlert size={32} />
        <h2>连接失败</h2>
        <p className="beam-error-text">{state.error}</p>
        <button type="button" className="btn btn-primary" onClick={actions.onReset}><RotateCcw size={16} /> 重新开始</button>
      </div>
    )
  }

  if (phase === 'ended') {
    const done = state.history.filter(h => h.status === 'done').length
    return (
      <div className="beam-active" data-receiver-session="ended">
        <div className="beam-result">
          <X size={32} />
          <h2>{state.endedBy === 'you' ? '你已结束连接' : `${state.senderName || '发送方'} 已结束连接`}</h2>
          {state.error && <p className="beam-error-text">{state.error}</p>}
          <p className="beam-muted">已接收 {done} 个文件</p>
        </div>
        <History items={state.history} />
        <div className="beam-actions">
          <button type="button" className="btn btn-primary" onClick={actions.onReset}><RotateCcw size={16} /> 重新开始</button>
        </div>
      </div>
    )
  }

  if (phase === 'interrupted') return <Interrupted state={state} actions={actions} />

  return (
    <div className="beam-session beam-session-narrow" data-receiver-session={phase}>
      <div className="beam-col">
        <section className="beam-panel beam-session-head">
          {state.senderName
            ? <p className="beam-who"><Person name={state.myName} you /> 已连接到 <Person name={state.senderName} /></p>
            : <p className="beam-who">正在连接…</p>}
          {state.route && <span className="beam-route">{state.route}</span>}
          {phase === 'connecting' && (
            <p className="beam-status"><span className="beam-dot" /> {state.senderAway ? '发送方已掉线，正在重连…' : '正在建立直连…'}</p>
          )}
          {phase === 'connected' && <AcceptAll state={state} onChange={actions.onAcceptAll} />}
        </section>

        {phase === 'connected' && (
          <>
            {state.incoming ? <Incoming state={state} actions={actions} /> : (
              <section className="beam-panel">
                <p className="beam-status" data-testid="beam-waiting">
                  <span className="beam-dot" /> {state.history.length === 0 ? `Waiting for ${state.senderName || 'the sender'} to send files...` : '等待更多文件，可随时断开连接。'}
                </p>
                {state.senderAway && <p className="beam-muted beam-center">发送方已掉线，正在重连…</p>}
              </section>
            )}
            {state.history.length > 0 && (
              <section className="beam-panel">
                <div className="beam-panel-title"><Check size={15} /> 已接收文件 <span className="beam-count">{state.history.length}</span></div>
                <History items={state.history} />
              </section>
            )}
          </>
        )}
        {state.incoming && state.incoming.phase !== 'offered' && <p className="beam-hint beam-center">文件传输完成前请保持此标签页打开。</p>}
      </div>
    </div>
  )
}

// ── Accept all ──────────────────────────────────────────────────────────────

function AcceptAll({ state, onChange }: { state: ReceiverState; onChange: (on: boolean) => void }) {
  const folder = canPickFolder()
  return (
    <div className="beam-nearby-opt beam-acceptall" data-accept-all={state.acceptAll ? 'on' : 'off'}>
      <label className="beam-switch">
        <input type="checkbox" role="switch" checked={state.acceptAll} onChange={(e) => onChange(e.target.checked)} aria-label="全部接收" />
        <span className="beam-switch-track" aria-hidden="true"><span className="beam-switch-thumb" /></span>
        <span>
          <span className="beam-switch-title">自动接收来自以下设备的所有文件 {state.senderName || 'this sender'}</span>
          <span className="beam-hint beam-switch-sub">
            {state.acceptAll
              ? (state.folderName ? `Saving every file into "${state.folderName}". Switch off to be asked each time.` : '所有文件将自动下载。关闭后会逐一询问。')
              : (folder ? '关闭时逐个确认，开启后选择统一保存目录。' : '关闭时逐个确认，开启后自动下载所有文件。')}
          </span>
        </span>
      </label>
    </div>
  )
}

// ── The file on offer or arriving ───────────────────────────────────────────

function Incoming({ state, actions }: { state: ReceiverState; actions: ReceiverActions }) {
  const inc = state.incoming
  if (!inc) return null
  const tooBig = !canStreamToDisk() && inc.size > MEMORY_LIMIT
  return (
    <div className="beam-panel beam-incoming" data-incoming-phase={inc.phase} data-incoming-file={inc.name}>
      <div className="beam-file">
        <FileIcon size={22} />
        <div>
          <div className="beam-file-name">{inc.name}</div>
          <div className="beam-muted">{formatBytes(inc.size)}{inc.type ? ` · ${inc.type}` : ''}</div>
        </div>
      </div>

      {inc.phase === 'offered' && (
        <div className="beam-offer">
          <p>{state.senderName || '发送方'} 想发送此文件给你。</p>
          {tooBig ? (
            <p className="error-msg">此浏览器接收上限为 {formatBytes(MEMORY_LIMIT)}。请使用 Chrome 或 Edge 接收。</p>
          ) : (
            <p className="beam-muted">
              {state.acceptAll ? '正在自动接收…' : canStreamToDisk() ? '选择保存位置后，文件将直接写入磁盘。' : '完成后会保存到下载目录。'}
            </p>
          )}
          <div className="beam-actions">
            <button type="button" className="btn btn-primary" onClick={actions.onAccept} disabled={tooBig}><ArrowDownToLine size={16} /> {canStreamToDisk() ? '接收并保存' : '接收并下载'}</button>
            <button type="button" className="btn btn-ghost" onClick={actions.onDecline}>拒绝</button>
          </div>
        </div>
      )}

      {inc.phase === 'starting' && <p className="beam-status"><span className="beam-dot" /> 正在启动…</p>}

      {(inc.phase === 'transferring' || inc.phase === 'verifying') && (
        <>
          {inc.resumedFrom > 0 && (
            <p className="beam-muted beam-center" data-testid="beam-resumed-note"><RotateCcw size={13} /> 从此处续传 {formatBytes(inc.resumedFrom)} （断线后）</p>
          )}
          <Progress bytes={inc.bytes} total={inc.size} speed={inc.speed} eta={inc.eta} verifying={inc.phase === 'verifying'} route={null} />
          <p className="beam-status"><span className="beam-dot" /> {inc.phase === 'verifying' ? '正在保存并校验文件…' : '正在接收…'}</p>
        </>
      )}

      {inc.phase !== 'offered' && (
        <div className="beam-actions">
          <button type="button" className="btn btn-ghost" onClick={actions.onCancelFile} data-testid="beam-cancel-file"><X size={15} /> 取消此文件</button>
        </div>
      )}
    </div>
  )
}

// ── Received files ──────────────────────────────────────────────────────────

function History({ items }: { items: ReceivedFile[] }) {
  if (items.length === 0) return null
  return (
    <ul className="beam-hist" aria-label="文件">
      {[...items].reverse().map((h, i) => <HistoryRow key={`${h.f}-${i}`} h={h} />)}
    </ul>
  )
}

function HistoryRow({ h }: { h: ReceivedFile }) {
  const where = h.savedAs === 'folder' ? '已保存到文件夹' : h.savedAs === 'download' ? '已保存到下载目录' : 'saved'
  const text = h.status === 'done'
    ? `${formatBytes(h.size)} · ${where} · ${formatDuration(h.seconds)} · ${formatBytes(h.avgSpeed)}/s · SHA-256 校验通过`
    : h.status === 'declined' ? '已拒绝'
    : (h.error ?? (h.status === 'cancelled' ? '已取消' : '失败'))
  return (
    <li className={`beam-hist-row is-${h.status}`} data-hist-status={h.status} data-hist-file={h.name} data-hist-saved-as={h.savedName}>
      {h.status === 'done' ? <Check size={13} /> : <X size={13} />}
      <span className="beam-hist-name">{h.savedName || h.name}</span>
      <span className="beam-muted beam-hist-text">{text}</span>
      {h.status === 'done' && h.sha256 && <code className="beam-hash" title="SHA-256">{h.sha256}</code>}
    </li>
  )
}

// ── Connection lost ─────────────────────────────────────────────────────────

function Interrupted({ state, actions }: { state: ReceiverState; actions: ReceiverActions }) {
  const p = state.partial
  const pct = p && p.size > 0 ? Math.min(100, (p.saved / p.size) * 100) : 0
  return (
    <div className="beam-active beam-interrupted" role="status" data-testid="beam-interrupted">
      {state.senderName && <p className="beam-who">连接到 <Person name={state.senderName} /></p>}
      <div className="beam-result is-warn">
        <TriangleAlert size={28} />
        <h2>连接已断开</h2>
        <p className="beam-error-text">
          {p
            ? <>{p.name}: {formatBytes(p.saved)} / {formatBytes(p.size)} ({pct.toFixed(pct < 10 ? 1 : 0)}%）已保存，重连即可续传。</>
            : '没有正在传输的文件，可重新连接。'}
        </p>
      </div>
      {p && <div className="beam-bar" aria-hidden="true"><div className="beam-bar-fill" style={{ width: `${pct}%` }} /></div>}
      {state.reason && <p className="beam-hint beam-center">{state.reason}</p>}
      <p className="beam-status" data-testid="beam-reconnect-status">
        <span className="beam-dot" />
        {state.needsClick
          ? '点击重连继续，请允许浏览器重新打开文件。'
          : state.retryIn !== null
            ? `${state.retryIn} 秒后自动重连${state.attempt > 0 ? `（第 ${state.attempt + 1} 次）` : ''}...`
            : state.attempt > 0 ? '正在尝试重连…' : '等待重连…'}
      </p>
      <div className="beam-actions">
        <button type="button" className="btn btn-primary" onClick={actions.onReconnect}><RotateCcw size={16} /> 重新连接</button>
        <button type="button" className="btn btn-ghost" onClick={actions.onDisconnect} data-testid="beam-disconnect"><FolderOpen size={15} /> 结束连接</button>
      </div>
      <p className="beam-hint beam-center"><ShieldCheck size={12} /> 已保存的内容会保留，请让发送方保持分享页面打开。</p>
    </div>
  )
}
