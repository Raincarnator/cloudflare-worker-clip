import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowDownToLine, ArrowLeft, Ban, Radio, RotateCcw, Send, ShieldCheck, Upload, Users, X } from 'lucide-react'
import Logo from '../components/Logo'
import { useSeo } from '../lib/useSeo'
import { trackEvent } from '../lib/analytics'
import { colorForId } from '../lib/cuteNames'
import { useBeam } from './useBeam'
import { canStreamToDisk, MEMORY_LIMIT } from './diskWriter'
import { avatarFor, formatBytes, parsePin } from './beamProtocol'
import type { ResumeRecord } from './resumeStore'
import type { LobbyInvite } from './beamLobby'
import type { VisibleState } from './useBeam'
import type { SenderState } from './beamSender'
import type { ReceiverState } from './beamReceiver'
import SenderSession from './SenderSession'
import ReceiverSession from './ReceiverSession'
import TurnPanel from './TurnPanel'
import './beam.css'

const IN_FLIGHT = ['offered', 'transferring', 'verifying']

/** One word for the whole page that tests and styles can key off. */
function summarisePhase(role: 'sender' | 'receiver' | null, sender: SenderState, receiver: ReceiverState): string {
  if (role === 'receiver') {
    const inc = receiver.incoming
    if (inc) return inc.phase === 'starting' ? 'peering' : inc.phase
    if (receiver.phase === 'connected') return receiver.history[receiver.history.length - 1]?.status === 'done' ? 'done' : 'connected'
    return receiver.phase
  }
  if (role !== 'sender') return 'idle'
  if (sender.phase === 'error' || sender.phase === 'connecting' || sender.phase === 'stopped') return sender.phase
  const legs = sender.legs
  if (legs.length === 0) return 'waiting'
  const transfers = legs.flatMap(l => l.transfers)
  if (transfers.some(t => t.status === 'transferring')) return 'transferring'
  if (transfers.some(t => t.status === 'verifying')) return 'verifying'
  if (transfers.some(t => t.status === 'offered')) return 'offered'
  if (legs.some(l => l.phase === 'connecting')) return 'peering'
  if (legs.some(l => l.phase === 'paused')) return 'paused'
  const live = legs.filter(l => l.phase === 'connected')
  if (live.length === 0) return legs.every(l => l.phase === 'ended') ? 'ended' : 'error'
  if (live.every(l => l.transfers.length > 0 && l.transfers.every(t => t.status === 'done'))) return 'done'
  return 'connected'
}

export default function BeamPage() {
  useSeo({
    title: 'Clip Beam - 浏览器之间直传大文件',
    description: '加密点对点传输，无需上传到服务器或注册账号。',
    canonicalUrl: 'https://cloudflare-worker-clip.aruked.workers.dev/beam',
  })

  const beam = useBeam()
  const { role, sender, receiver, join: joinBeam } = beam
  const [searchParams, setSearchParams] = useSearchParams()
  const urlPin = parsePin(searchParams.get('pin') ?? '')
  const joinedPinRef = useRef<string | null>(null)

  // Opening a /beam?pin=123456 link (from the QR code) joins straight away
  useEffect(() => {
    if (!urlPin || joinedPinRef.current === urlPin) return
    joinedPinRef.current = urlPin
    joinBeam(urlPin)
    setSearchParams({}, { replace: true })
  }, [urlPin, joinBeam, setSearchParams])

  // Closing the tab ends the connection, so ask first whenever something is in progress or paused
  const busy = role === 'sender'
    ? sender.legs.some(l => l.phase === 'paused' || l.transfers.some(t => IN_FLIGHT.includes(t.status) && t.status !== 'offered'))
    : role === 'receiver' && (receiver.phase === 'interrupted' || (receiver.incoming !== null && receiver.incoming.phase !== 'offered'))
  useEffect(() => {
    if (!busy) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [busy])

  const senderOpen = role === 'sender' && sender.phase === 'open'
  const live = sender.legs.filter(l => l.phase === 'connected').length
  const showDisconnect = role === 'receiver' && (receiver.phase === 'connected' || receiver.phase === 'connecting')

  return (
    <div className="beam-page" data-beam-phase={summarisePhase(role, sender, receiver)} data-beam-role={role ?? ''}>
      {/* Same top bar as Live Pad: Home, logo with a mode pill, status chip and actions on the right */}
      <header className="beam-topbar">
        <div className="beam-topbar-left">
          <Link to="/" className="btn btn-ghost beam-home" aria-label="首页"><ArrowLeft size={16} /><span>首页</span></Link>
          <Logo />
          <span className="beam-pill"><Radio size={13} /> Beam</span>
        </div>
        <div className="beam-topbar-right">
          <TurnPanel />
          {role === 'sender' && sender.phase !== 'connecting' && (
            <span className="beam-chip" data-testid="beam-chip" title="当前连接人数">
              <span className={`beam-chip-dot${live > 0 ? ' is-on' : ''}`} /> 已连接 {live} 人
            </span>
          )}
          {role === 'receiver' && receiver.senderName && receiver.phase !== 'error' && receiver.phase !== 'ended' && (
            <span className="beam-chip" data-testid="beam-chip">
              <span className={`beam-chip-dot${receiver.phase === 'connected' ? ' is-on' : ''}`} /> {receiver.phase === 'connected' ? '已连接' : receiver.phase === 'interrupted' ? '正在重连' : '正在连接'}
            </span>
          )}
          {senderOpen && (
            <button type="button" className="btn btn-danger beam-top-btn" onClick={beam.stopSharing}><X size={15} /> 停止分享</button>
          )}
          {showDisconnect && (
            <button type="button" className="btn btn-danger beam-top-btn" onClick={beam.disconnectReceiver} data-testid="beam-disconnect"><X size={15} /> 断开连接</button>
          )}
        </div>
      </header>

      <h1 className="beam-sr-only">Clip Beam 浏览器大文件直传</h1>
      <section className="card card-glow card-content beam-card" aria-live="polite">
        {role === null ? (
          <StartPanels onSend={beam.send} onJoin={(pin) => beam.join(pin)} visible={beam.visible} onVisible={beam.setVisible} onRespond={beam.respondInvite} unfinished={beam.unfinished} onResume={beam.resumeUnfinished} onDiscard={beam.discardUnfinished} />
        ) : role === 'sender' ? (
          <SenderSession state={sender} actions={{
            onAddFiles: beam.addFiles, onStop: beam.stopSharing, onCancelFile: beam.cancelSendFile, onDisconnect: beam.disconnectLeg, onDismiss: beam.dismissLeg,
            onReset: beam.reset, onInvite: beam.inviteNearby, onReconnect: beam.reconnectSender,
          }} />
        ) : (
          <ReceiverSession state={receiver} actions={{
            onAccept: beam.acceptOffer, onDecline: beam.declineOffer, onAcceptAll: beam.setAcceptAll, onCancelFile: beam.cancelReceiveFile,
            onDisconnect: beam.disconnectReceiver, onReconnect: beam.reconnectReceive, onReset: beam.reset,
          }} />
        )}
      </section>

      <ul className="beam-facts">
        <li><Radio size={13} /> 点对点传输，Chrome 和 Edge 无大小限制</li>
        <li><Users size={13} /> 最多同时发送给 8 人，文件数量不限</li>
        <li><ShieldCheck size={13} /> DTLS 加密，SHA-256 校验</li>
        <li><X size={13} /> Clip 服务器不保存文件</li>
      </ul>
    </div>
  )
}

// ── Landing: send or receive ────────────────────────────────────────────────

interface StartProps {
  onSend: (files: File[]) => void
  onJoin: (pin: string) => void
  visible: VisibleState
  onVisible: (on: boolean) => void
  onRespond: (invite: LobbyInvite, accept: boolean, block?: boolean) => void
  unfinished: ResumeRecord[]
  onResume: (record: ResumeRecord) => void
  onDiscard: (rk: string) => void
}

function StartPanels({ onSend, onJoin, visible, onVisible, onRespond, unfinished, onResume, onDiscard }: StartProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [pinText, setPinText] = useState('')
  const [pinError, setPinError] = useState('')

  const pick = (list: FileList | null) => {
    const files = [...(list ?? [])]
    if (files.length > 0) {
      trackEvent('beam_send_started', { file_count: files.length })
      onSend(files)
    }
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    pick(e.dataTransfer.files)
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    const pin = parsePin(pinText)
    if (!pin) {
      setPinError('请输入发送设备上的 6 位配对码。')
      return
    }
    trackEvent('beam_receive_joined')
    onJoin(pin)
  }

  return (
    <div className="beam-start-wrap">
      <div className="beam-scroll">
        <div className="beam-start-inner">
          {unfinished.length > 0 && (
            <section className="beam-panel beam-unfinished" aria-label="未完成的传输">
              <div className="beam-panel-title"><RotateCcw size={15} /> 未完成的传输 <span className="beam-count">{unfinished.length}</span></div>
              <ul className="beam-legs">
                {unfinished.map((r) => (
                  <li key={r.rk} className="beam-leg" data-unfinished={r.name}>
                    <div className="beam-leg-head">
                      <span className="beam-leg-name">{r.name}</span>
                      <span className="beam-leg-status">{formatBytes(r.have)} / {formatBytes(r.size)} 已保存{r.senderName ? ` · 来自 ${r.senderName}` : ''}</span>
                    </div>
                    <div className="beam-bar"><div className="beam-bar-fill" style={{ width: `${r.size > 0 ? Math.min(100, (r.have / r.size) * 100) : 0}%` }} /></div>
                    <div className="beam-actions">
                      <button type="button" className="btn btn-primary" onClick={() => onResume(r)}><RotateCcw size={15} /> 重连并继续</button>
                      <button type="button" className="btn btn-ghost" onClick={() => onDiscard(r.rk)}>移除记录</button>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="beam-hint">发送方需保持分享页面打开。已接收的部分会保留在原位置。</p>
            </section>
          )}

          <div className="beam-start-grid">
          <section className="beam-panel beam-start-panel">
            <h2 className="beam-card-title"><Send size={18} /> 发送文件</h2>
            <button
              type="button"
              className={`beam-drop${dragging ? ' is-dragging' : ''}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <Upload size={30} />
              <span className="beam-drop-title">将文件拖到这里</span>
              <span className="beam-drop-sub">或点击选择。支持大文件，也可以稍后继续添加。</span>
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              className="beam-hidden-input"
              aria-label="选择要发送的文件"
              onChange={(e) => { pick(e.target.files); e.target.value = '' }}
            />
            <p className="beam-hint beam-center">选择后会显示配对码、二维码和附近设备。随时可以追加文件。</p>
          </section>

          <section className="beam-panel beam-start-panel">
            <h2 className="beam-card-title"><ArrowDownToLine size={18} /> 接收文件</h2>
            <form className="beam-join" onSubmit={onSubmit}>
              <label className="label" htmlFor="beam-pin">发送方的配对码</label>
              <input
                id="beam-pin"
                className="input beam-pin-input"
                inputMode="numeric"
                autoComplete="off"
                placeholder="000-000"
                maxLength={40}
                value={pinText}
                onChange={(e) => { setPinText(e.target.value); setPinError('') }}
              />
              {pinError && <p className="error-msg">{pinError}</p>}
              <button type="submit" className="btn btn-primary btn-full">连接</button>
            </form>
            <p className="beam-hint">
              {canStreamToDisk()
                ? '可以分别选择保存位置，也可以统一保存到同一文件夹。'
                : `此浏览器会在内存中接收文件，单个文件不能超过 ${formatBytes(MEMORY_LIMIT)}。更大的文件请使用 Chrome 或 Edge。`}
            </p>
            <ReceiveMode visible={visible} onVisible={onVisible} onRespond={onRespond} />
            <ol className="beam-steps" aria-label="如何接收">
              <li><b>1</b><span>输入发送方的配对码，或允许附近设备发现你。</span></li>
              <li><b>2</b><span>逐个接收文件，或选择全部接收。</span></li>
              <li><b>3</b><span>选择保存位置，接收完成后将自动校验。</span></li>
            </ol>
          </section>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Receive mode: opt in to be listed to senders on the same network, and answer their requests. */
function ReceiveMode({ visible, onVisible, onRespond }: Pick<StartProps, 'visible' | 'onVisible' | 'onRespond'>) {
  return (
    <div className="beam-nearby-opt" data-receive-mode={visible.on ? 'on' : 'off'}>
      <label className="beam-switch">
        <input
          type="checkbox"
          role="switch"
          checked={visible.on}
          onChange={(e) => onVisible(e.target.checked)}
          aria-label="允许附近的发送方发现我"
        />
        <span className="beam-switch-track" aria-hidden="true"><span className="beam-switch-thumb" /></span>
        <span>
          <span className="beam-switch-title">允许附近的发送方发现我</span>
          <span className="beam-hint beam-switch-sub">
            {visible.on
              ? '仅在此页面打开时可见。关闭标签页或此开关即可隐藏。'
              : '默认关闭。开启后，同一网络的设备可请求连接，你可以拒绝。'}
          </span>
        </span>
      </label>

      {visible.on && (
        <div className="beam-visible-card" aria-live="polite">
          <span className="beam-peer-avatar is-me" style={{ background: `${colorForId(visible.name)}33`, borderColor: colorForId(visible.name) }}>
            <span aria-hidden="true">{avatarFor(visible.name)}</span>
          </span>
          <div>
            <div className="beam-visible-name" data-testid="beam-visible-name">{visible.name} <span className="beam-person-you">你</span></div>
            <div className="beam-muted">
              <span className={`beam-dot${visible.status === 'online' ? '' : ' is-off'}`} />{' '}
              {visible.status === 'online' ? '等待连接请求…' : visible.status === 'connecting' ? '正在连接…' : '已离线，请关闭后重新开启。'}
            </div>
          </div>
        </div>
      )}

      {visible.invites.map((inv) => (
        <div key={inv.inviteId} className="beam-invite" role="alertdialog" aria-label={`${inv.from.name} wants to connect`} data-invite-from={inv.from.name}>
          <div className="beam-invite-head">
            <span className="beam-peer-avatar" style={{ background: `${colorForId(inv.from.name)}33`, borderColor: colorForId(inv.from.name) }}>
              <span aria-hidden="true">{avatarFor(inv.from.name)}</span>
            </span>
            <div className="beam-invite-text">
              <strong>{inv.from.name}</strong> 想要连接并向你发送
              <div className="beam-file-name">{inv.offer.name}</div>
              <div className="beam-muted">{formatBytes(inv.offer.size)}。你仍可以逐个决定是否接收。</div>
            </div>
          </div>
          <div className="beam-actions">
            <button type="button" className="btn btn-primary" onClick={() => onRespond(inv, true)}><ArrowDownToLine size={15} /> 连接</button>
            <button type="button" className="btn btn-ghost" onClick={() => onRespond(inv, false)}>拒绝</button>
            <button type="button" className="btn btn-ghost" onClick={() => onRespond(inv, false, true)} title="拒绝并屏蔽该发送方的后续请求"><Ban size={15} /> 屏蔽</button>
          </div>
        </div>
      ))}
    </div>
  )
}
