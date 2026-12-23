import { useState, useEffect } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { FileText, Upload, Link as LinkIcon, ArrowRight, Lock, Zap, AlertTriangle, Check, File as FileIcon, X, Plus, Info, Radio, Play, Share2 } from 'lucide-react'

import DropZone from '../components/DropZone'
import Logo from '../components/Logo'
import {
  BASE, createEntry, createEntryWithProgress, getEntry, updateEntryWithProgress, verifyEditCode,
  getUniqueLiveSlug, setLiveSecurity, seedLiveRoom, appendLiveText, getLiveState, uploadLiveFile, formatBytes, type ApiError,
} from '../lib/api'
import { encryptContent, computeAuthHash, generateSalt, encryptFile, isEncrypted } from '../lib/crypto'
import { consumePendingShare, getSavedShareTarget, saveShareTarget, clearSavedShareTarget } from '../lib/shareTarget'
import { extractFilesFromDataTransfer } from '../lib/fileDrop'
import { getMimeType } from '../lib/fileTypes'
import { useSeo } from '../lib/useSeo'
import { trackEvent } from '../lib/analytics'
import { uploadToFileBucket, needsFileBucket, discardUpload, BigUploadError, MAX_TOTAL_BYTES, FILE_LIFETIME_HOURS } from '../lib/bigUpload'

type Mode = 'text' | 'file' | 'live'

const HOST = window.location.origin + '/'

export default function CreatePage() {
  const navigate = useNavigate()
  const location = useLocation()

  useSeo({
    title: 'Clip - 免费分享文件和文本',
    description: '快速分享文本、代码、Markdown 和文件，支持自定义链接、加密和实时协作。',
    canonicalUrl: 'https://cloudflare-worker-clip.225320299.workers.dev/',
  })

  const [mode,          setMode]          = useState<Mode>('text')
  const [content,       setContent]       = useState('')
  const [files,         setFiles]         = useState<File[]>([])
  const [slug,          setSlug]          = useState('')
  const [slugHint,      setSlugHint]      = useState('')
  const [editCode,      setEditCode]      = useState('')
  const [ttl,           setTtl]           = useState('21600')
  const [lockContent,   setLockContent]   = useState(false)
  const [viewPassword,  setViewPassword]  = useState('')
  const [loading,       setLoading]       = useState(false)
  const [error,         setError]         = useState<string | null>(null)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [toast,         setToast]         = useState<{ message: string; type: 'success' | 'info' | 'error' } | null>(null)
  const savedTarget = getSavedShareTarget()
  const [showSharePrompt, setShowSharePrompt] = useState(false)
  const [targetKind,    setTargetKind]    = useState<'clip' | 'live'>(savedTarget?.kind ?? 'clip')
  const [targetSlug,    setTargetSlug]    = useState(savedTarget?.slug ?? '')
  const [targetEditCode, setTargetEditCode] = useState(savedTarget?.editCode ?? '')
  const [targetRoomPass, setTargetRoomPass] = useState('')
  const [rememberTarget, setRememberTarget] = useState(Boolean(savedTarget))
  const [sendingToTarget, setSendingToTarget] = useState(false)
  const [isStandaloneApp] = useState(() =>
    typeof window !== 'undefined' && (
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true
    ),
  )

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(t)
  }, [toast])

  // Receive files or text shared from Android/desktop PWA Web Share Target (/share-target)
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const sharedFlag = params.get('shared')
    const isShareRoute = location.pathname === '/share-target'
    if (!sharedFlag && !isShareRoute) return

    if (sharedFlag === 'err') {
      setToast({ message: '无法读取分享内容，请在下方选择或拖入文件。', type: 'error' })
      navigate('/', { replace: true })
      return
    }

    let cancelled = false
    consumePendingShare().then((incoming) => {
      if (cancelled || !incoming) {
        if (!cancelled) navigate('/', { replace: true })
        return
      }
      if (incoming.files.length > 0) {
        setFiles((prev) => {
          const deduped = incoming.files.filter(
            (nf) => !prev.some((pf) => pf.name === nf.name && pf.size === nf.size),
          )
          return [...prev, ...deduped]
        })
        setMode('file')
      }
      if (incoming.text) {
        setContent((prev) => (prev ? `${prev}\n\n${incoming.text}` : incoming.text))
        if (incoming.files.length === 0) setMode('text')
      }
      setShowSharePrompt(true)
      setToast({
        message: incoming.files.length > 0
          ? `已准备好分享 ${incoming.files.length} 个文件！`
          : '分享的文本已就绪！',
        type: 'success',
      })
      navigate('/', { replace: true })
    })
    return () => { cancelled = true }
  }, [location.pathname, location.search, navigate])

  // Clipboard paste listener: paste images or files anywhere (Ctrl+V / Cmd+V)
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      if (!e.clipboardData) return
      const items = Array.from(e.clipboardData.items || [])
      const fileItems = items.filter(item => item.kind === 'file')

      if (fileItems.length > 0) {
        e.preventDefault()
        const extracted = await extractFilesFromDataTransfer(e.clipboardData)
        if (extracted.length > 0) {
          const renamed = extracted.map(file => {
            const name = file.name === 'image.png' || !file.name
              ? `screenshot_${new Date().toISOString().replace(/[:.]/g, '-')}.png`
              : file.name
            return new File([file], name, { type: file.type || getMimeType(name) })
          })

          setFiles(prev => {
            const deduped = renamed.filter(
              nf => !prev.some(pf => pf.name === nf.name && pf.size === nf.size)
            )
            return [...prev, ...deduped]
          })
          if (mode !== 'file' && mode !== 'live') {
            setMode('file')
          }
          setToast({ message: `已粘贴 ${renamed.length} 个文件！`, type: 'success' })
        }
      }
    }

    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [mode])

  const errorLabels: Record<string, string> = {
    slug_taken:          '网址已被使用，请换一个。',
    slug_invalid:        '网址需为 3 至 50 个字符，仅限小写字母、数字和连字符。',
    slug_reserved:       '这是保留网址，请换一个。',
    missing_edit_code:   '编辑码长度应为 4 至 128 个字符。',
    view_password_short: '密码至少需要 4 个字符。',
    file_too_large:      '文件超过 50 MB 限制。',
    too_large:           '文件总大小上限为 500 MB，更大文件请用 Clip Beam 直传。',
    storage_full:        '大文件存储空间已满，请稍后重试。',
    big_unavailable:     '大文件存储暂不可用，请使用 Clip Beam 直传。',
    storage_error:       '上传到存储服务失败，请重试。',
    storage_busy:        '存储服务繁忙，请稍后重试。',
    size_mismatch:       '上传不完整，请重试。',
    aborted:             '已取消上传。',
    big_no_lock:         '加密文件总大小上限为 50 MB，请关闭加密或使用 Clip Beam。',
    bundle_not_found:    '上传已过期，请重新上传。',
    bundle_forbidden:    '该上传不属于你。',
    bundle_not_ready:    '上传未完成，请重试。',
    bundle_taken:        '该上传已用于其他链接。',
    too_many:            '一次最多分享 500 个文件。',
    text_too_large:      '文本超过 2 MB 限制。',
    no_content:          '请输入内容或上传文件。',
    mime_mismatch:       '文件类型与实际内容不符。',
    rate_limited:        '当前网络创建链接过于频繁，请稍后重试。',
    network_error:       '无法连接 Clip，请检查网络后重试。',
    timeout:             '上传超时，请重试。',
    parse_error:         '服务器响应异常，请重试。',
    internal_error:      '服务异常，请稍后重试。',
    unauthorized:        '此操作需要房间密码。',
    wrong_edit_code:     '该网址的编辑码错误。',
    invalid_ttl:         '有效期不可用，请重新选择。',
    cannot_append_encrypted_text: '该链接已加密，请在编辑页更新内容。',
    room_storage_limit_exceeded: '协作板已满（100 MB 或 30 个文件），请先移除部分文件。',
  }
  // Anything not listed above still gets a readable message instead of a raw error code
  const errorText = (code: string) => errorLabels[code] ?? '操作失败，请重试。'

  /** A custom URL that is already in use, checked before a long upload starts. */
  async function slugTaken(wanted: string): Promise<boolean> {
    try {
      const res = await fetch(`${BASE}/api/entry/${encodeURIComponent(wanted)}`, { headers: { Accept: 'application/json' } })
      return res.ok
    } catch {
      return false // the server checks again when the clip is created
    }
  }

  async function handleSendToTarget() {
    setError(null)
    const cleanSlug = targetSlug.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(cleanSlug)) {
      setError('slug_invalid')
      return
    }
    if (files.length === 0 && !content.trim()) {
      setError('no_content')
      return
    }
    if (targetKind === 'clip' && (targetEditCode.trim().length < 4 || targetEditCode.trim().length > 128)) {
      setError('missing_edit_code')
      return
    }

    if (rememberTarget) {
      saveShareTarget({
        kind: targetKind,
        slug: cleanSlug,
        editCode: targetKind === 'clip' ? targetEditCode.trim() : undefined,
      })
    } else {
      clearSavedShareTarget()
    }

    setSendingToTarget(true)
    try {
      if (targetKind === 'live') {
        const livePass = targetRoomPass.trim() || undefined
        const existingLive = await getLiveState(cleanSlug).catch(() => null)
        if (existingLive?.isProtected) {
          const cached = sessionStorage.getItem('clip_live_pass_' + cleanSlug)
          if (!livePass && !cached) {
            setError('unauthorized')
            return
          }
        }
        if (content.trim()) {
          if (existingLive?.text?.trim() || existingLive?.isProtected) {
            await appendLiveText(cleanSlug, content.trim(), livePass)
          } else {
            await seedLiveRoom(cleanSlug, content.trim())
          }
        }
        // A locked pad only holds files encrypted with its password, like the ones added from the pad itself
        const roomPass = existingLive?.isProtected ? (livePass ?? sessionStorage.getItem('clip_live_pass_' + cleanSlug) ?? '') : ''
        for (const f of files) {
          await uploadLiveFile(cleanSlug, roomPass ? await encryptFile(f, roomPass) : f, (pct) => setUploadProgress(pct), livePass)
        }
        if (livePass) sessionStorage.setItem('clip_live_pass_' + cleanSlug, livePass)
        navigate(`/live/${cleanSlug}`)
        return
      }

      const code = targetEditCode.trim()
      const existing = await getEntry(cleanSlug).catch(() => null)
      const totalNewBytes = files.reduce((a, f) => a + f.size, 0)

      if (existing) {
        if (!(await verifyEditCode(cleanSlug, code))) {
          setError('wrong_edit_code')
          return
        }
        if (existing.content && isEncrypted(existing.content) && content.trim() && files.length === 0) {
          setError('cannot_append_encrypted_text')
          return
        }
        const liveBundlesBytes = (existing.bundles ?? [])
          .filter((b) => b.expiresAt > Date.now())
          .reduce((a, b) => a + b.files.reduce((s, f) => s + f.size, 0), 0)
        const existingBytes = (existing.files ?? []).reduce((a, f) => a + (f.fileSize || 0), 0) + liveBundlesBytes
        if (existingBytes + totalNewBytes > MAX_TOTAL_BYTES) {
          setError('too_large')
          return
        }
        const form = new FormData()
        form.append('editCode', code)

        if (content.trim() && (!existing.content || !isEncrypted(existing.content))) {
          const merged = existing.content?.trim()
            ? `${existing.content}\n\n${content.trim()}`
            : content.trim()
          form.append('content', merged)
        }

        const viaBucket = files.length > 0 && (
          (existing.bundles?.length ?? 0) > 0 ||
          needsFileBucket([...(existing.files ?? []).map((f) => ({ size: f.fileSize || 0 })), ...files])
        )
        let uploadedBundle: { slug: string; token: string } | null = null
        if (viaBucket) {
          setUploadProgress(0)
          uploadedBundle = await uploadToFileBucket(files, (pct) => setUploadProgress(Math.round(pct)))
          form.append('bundleId', uploadedBundle.slug)
          form.append('bundleToken', uploadedBundle.token)
        } else {
          for (const f of files) form.append('files', f)
        }

        try {
          setUploadProgress(0)
          await updateEntryWithProgress(cleanSlug, form, (pct) => setUploadProgress(pct))
          navigate(`/${cleanSlug}`)
        } catch (err) {
          if (uploadedBundle) void discardUpload(uploadedBundle.slug, uploadedBundle.token)
          throw err
        }
        return
      }

      if (totalNewBytes > MAX_TOTAL_BYTES) {
        setError('too_large')
        return
      }
      const createForm = new FormData()
      createForm.append('slug', cleanSlug)
      createForm.append('editCode', code)
      createForm.append('ttl', '21600')
      if (content.trim()) createForm.append('content', content)

      if (files.length > 0 && needsFileBucket(files)) {
        setUploadProgress(0)
        const up = await uploadToFileBucket(files, (pct) => setUploadProgress(Math.round(pct)))
        createForm.append('type', 'file')
        createForm.append('bundleId', up.slug)
        createForm.append('bundleToken', up.token)
        try {
          const res = await createEntry(createForm)
          navigate(`/${res.slug}`, { state: { editCode: code } })
        } catch (err) {
          void discardUpload(up.slug, up.token)
          throw err
        }
      } else {
        createForm.append('type', files.length > 0 ? 'file' : 'text')
        for (const f of files) createForm.append('files', f)
        setUploadProgress(0)
        const res = await createEntryWithProgress(createForm, (pct) => setUploadProgress(pct))
        navigate(`/${res.slug}`, { state: { editCode: code } })
      }
    } catch (err: unknown) {
      if (err instanceof BigUploadError) {
        setError(err.code)
      } else {
        const apiErr = err as ApiError
        setError(apiErr?.error || 'network_error')
      }
    } finally {
      setSendingToTarget(false)
      setUploadProgress(null)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)

    // ── Live Pad Hosting flow ────────────────────────────────────────────────
    if (mode === 'live') {
      if (lockContent && viewPassword.length < 4) { setError('view_password_short'); return }
      setLoading(true)
      try {
        let targetSlug = slug.trim().toLowerCase()
        if (!targetSlug) {
          targetSlug = await getUniqueLiveSlug()
        }
        if (lockContent && viewPassword) {
          const salt = generateSalt()
          const authHash = await computeAuthHash(viewPassword, salt)
          await setLiveSecurity(targetSlug, true, authHash, salt)
          // Store session password so host is immediately authenticated and can upload files
          sessionStorage.setItem('clip_live_pass_' + targetSlug, viewPassword)
        } else {
          // Public LivePad — clear any stale cached session password and ensure room is public
          sessionStorage.removeItem('clip_live_pass_' + targetSlug)
          try {
            await setLiveSecurity(targetSlug, false)
          } catch { /* intentionally empty */ }
        }
        if (content.trim()) {
          await seedLiveRoom(targetSlug, content.trim())
        }
        if (files && files.length > 0) {
          for (const f of files) {
            const fileToUpload = (lockContent && viewPassword)
              ? await encryptFile(f, viewPassword)
              : f
            await uploadLiveFile(targetSlug, fileToUpload, undefined, lockContent && viewPassword ? viewPassword : undefined)
          }
        }
        trackEvent('share_created', { type: 'live', has_password: lockContent && !!viewPassword, file_count: files.length })
        navigate(`/live/${targetSlug}`)
      } catch (err) {
        const e = err as ApiError
        setError(e.error ?? '无法初始化协作房间。')
      } finally {
        setLoading(false)
      }
      return
    }

    // ── Standard Clip creation flow ──────────────────────────────────────────
    if (editCode.length < 4) { setError('missing_edit_code'); return }
    if (mode === 'text' && !content.trim()) { setError('no_content'); return }
    if (mode === 'file' && files.length === 0) { setError('no_content'); return }
    if (lockContent && viewPassword.length < 4) { setError('view_password_short'); return }

    // ── Files too big to keep in the clip go straight to the file bucket, then the clip points at them ──
    if (mode === 'file' && needsFileBucket(files)) {
      if (lockContent) { setError('big_no_lock'); return }
      const wanted = slug.trim().toLowerCase()
      if (wanted && wanted.length < 3) { setError('slug_invalid'); return }
      if (wanted && await slugTaken(wanted)) { setError('slug_taken'); return }
      setLoading(true)
      setUploadProgress(0)
      let upload: { slug: string; token: string } | null = null
      try {
        upload = await uploadToFileBucket(files, (pct) => setUploadProgress(Math.round(pct)))
        const form = new FormData()
        form.append('type', 'file')
        form.append('editCode', editCode)
        form.append('ttl', ttl)
        if (wanted) form.append('slug', wanted)
        if (content.trim()) form.append('content', content)
        form.append('bundleId', upload.slug)
        form.append('bundleToken', upload.token)
        const { slug: newSlug } = await createEntry(form)
        upload = null // the clip owns the files now
        setUploadProgress(100)
        await new Promise((r) => setTimeout(r, 800))
        sessionStorage.setItem('clip_edit_code_' + newSlug, editCode)
        sessionStorage.removeItem('clip_decrypt_' + newSlug)
        trackEvent('share_created', { type: 'file_bundle', file_count: files.length, is_big: true })
        navigate(`/${newSlug}`)
      } catch (err) {
        if (upload) discardUpload(upload.slug, upload.token)
        setError(err instanceof BigUploadError ? err.code : ((err as ApiError).error ?? 'internal_error'))
      } finally {
        setLoading(false)
        setUploadProgress(null)
      }
      return
    }

    const form = new FormData()
    form.append('type', mode)
    form.append('editCode', editCode)
    form.append('ttl', ttl)
    if (slug.trim()) form.append('slug', slug.trim().toLowerCase())
    if (mode === 'text') {
      const finalContent = lockContent && viewPassword
        ? await encryptContent(content, viewPassword)
        : content
      form.append('content', finalContent)
    }
    if (mode === 'file') {
      const filesToUpload: File[] = []
      if (lockContent && viewPassword) {
        for (const f of files) {
          const encFile = await encryptFile(f, viewPassword)
          filesToUpload.push(encFile)
        }
        // Keep any note typed in the Text tab (encrypted too); otherwise mark the files as locked
        const note = content.trim() ? content : '{"file_lock":true}'
        form.append('content', await encryptContent(note, viewPassword))
      } else {
        filesToUpload.push(...files)
        // Text typed before switching to Files (or before pasting a photo) is saved as the clip's note
        if (content.trim()) form.append('content', content)
      }
      filesToUpload.forEach((f) => form.append('files', f))
    }

    setLoading(true)
    try {
      const isFileMode = mode === 'file' && files.length > 0
      const { slug: newSlug } = await createEntryWithProgress(form, (pct) => {
        if (isFileMode) setUploadProgress(pct)
      })
      // Hold the 100% 'complete' state for 800ms so users see the green tick
      if (isFileMode) {
        setUploadProgress(100)
        await new Promise((r) => setTimeout(r, 800))
      }
      sessionStorage.setItem('clip_edit_code_' + newSlug, editCode)
      sessionStorage.removeItem('clip_decrypt_' + newSlug)
      trackEvent('share_created', { type: mode, encrypted: lockContent && !!viewPassword, file_count: files.length })
      navigate(`/${newSlug}`)
    } catch (err) {
      const e = err as ApiError
      setError(e.error ?? '操作失败，请重试。')
    } finally {
      setLoading(false)
      setUploadProgress(null)
    }
  }

  return (
    <div className="page-wrapper create-page-wrapper">
      <main className="content-box animate-fade-up create-content-box">

        {/* ── Toast Notification ───────────────────────────────────────────── */}
        {toast && (
          <div style={{
            position: 'fixed',
            top: '1.5rem',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 9999,
            background: 'var(--mono-18181b)',
            border: '1px solid var(--mono-3f3f46)',
            color: 'var(--mono-ffffff)',
            padding: '0.6rem 1.25rem',
            borderRadius: '10px',
            fontSize: '0.85rem',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            boxShadow: '0 8px 30px rgba(0,0,0,0.6)',
          }}>
            <Check size={14} color="#10b981" />
            <span>{toast.message}</span>
          </div>
        )}

        {/* ── Header & Main SEO Heading ─────────────────────────────────────── */}
        <header style={{ textAlign: 'center', marginBottom: isStandaloneApp ? '0.75rem' : '1rem', flexShrink: 0 }}>
          <h1 style={{ fontSize: 'clamp(1.08rem, 3.5vw, 1.35rem)', fontWeight: 700, margin: '0 0 0.25rem 0', color: 'var(--mono-ffffff)', letterSpacing: '-0.02em', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: '0.38rem' }}>
            <Logo size="sm" linkable={false} decorative style={{ height: '1.3em', width: 'auto', transform: 'translateY(0.11em)' }} />
            <span style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }}>Clip </span>
            <span>· 文件与文本分享</span>
          </h1>
          {!isStandaloneApp && (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: 0, lineHeight: 1.4 }}>
              无需注册，支持本地加密、自定义链接和实时协作。
            </p>
          )}
        </header>

        {/* ── Card ───────────────────────────────────────────────────────── */}
        <form onSubmit={handleSubmit} className="card card-glow card-content create-card">

          {/* Compact quick-target panel shown only when opened via device Share Sheet */}
          {showSharePrompt && (
            <div
              data-testid="share-target-banner"
              style={{
                marginBottom: '0.85rem',
                padding: '0.75rem',
                background: 'var(--mono-0a0a0a)',
                border: '1px solid var(--border-active)',
                borderRadius: '10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem',
                flexShrink: 0,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.84rem', fontWeight: 600, color: 'var(--mono-ffffff)' }}>
                  <Share2 size={14} /> 发送到已有链接
                </span>
                <button
                  type="button"
                  onClick={() => setShowSharePrompt(false)}
                  className="btn btn-ghost"
                  aria-label="关闭快捷分享"
                  style={{ padding: '0.15rem 0.35rem', fontSize: '0.75rem', color: 'var(--text-dim)' }}
                >
                  <X size={14} />
                </button>
              </div>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
                <select
                  aria-label="目标类型"
                  className="input"
                  value={targetKind}
                  onChange={(e) => setTargetKind(e.target.value === 'live' ? 'live' : 'clip')}
                  style={{ width: 'auto', minWidth: '132px', height: '42px', padding: '0 0.75rem', fontSize: '0.84rem', background: 'var(--mono-000000)' }}
                >
                  <option value="clip">分享链接（/slug）</option>
                  <option value="live">协作板（/live）</option>
                </select>
                <input
                  type="text"
                  className="input"
                  placeholder="输入链接路径"
                  value={targetSlug}
                  onChange={(e) => setTargetSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  style={{ flex: '1 1 135px', height: '42px', padding: '0 0.75rem', fontSize: '0.85rem', background: 'var(--mono-000000)' }}
                />
                {targetKind === 'clip' ? (
                  <input
                    type="password"
                    className="input"
                    placeholder="编辑码（至少 4 位）"
                    value={targetEditCode}
                    onChange={(e) => setTargetEditCode(e.target.value)}
                    style={{ flex: '1 1 160px', height: '42px', padding: '0 0.75rem', fontSize: '0.85rem', background: 'var(--mono-000000)' }}
                  />
                ) : (
                  <input
                    type="password"
                    className="input"
                    placeholder="房间密码（如已设置）"
                    value={targetRoomPass}
                    onChange={(e) => setTargetRoomPass(e.target.value)}
                    style={{ flex: '1 1 160px', height: '42px', padding: '0 0.75rem', fontSize: '0.85rem', background: 'var(--mono-000000)' }}
                  />
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem', color: 'var(--text-muted)', cursor: 'pointer', userSelect: 'none' }}>
                  <input
                    type="checkbox"
                    checked={rememberTarget}
                    onChange={(e) => setRememberTarget(e.target.checked)}
                    style={{ accentColor: 'var(--mono-71717a)', cursor: 'pointer' }}
                  />
                  在此设备上记住
                </label>
                <button
                  type="button"
                  onClick={handleSendToTarget}
                  disabled={sendingToTarget || loading}
                  className="btn btn-primary"
                  style={{ height: '38px', padding: '0 1rem', fontSize: '0.84rem', gap: '0.35rem', marginLeft: 'auto' }}
                >
                  {sendingToTarget ? (
                    <><div className="spinner" /> 正在发送…</>
                  ) : (
                    <>发送到 {targetKind === 'live' ? `/live/${targetSlug || '...'}` : `/${targetSlug || '...'}`} <ArrowRight size={14} /></>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Toggle */}
          <div className="toggle-pill" style={{ display:'flex', gap:'0.4rem', marginBottom:'1rem', padding:'0.25rem', background:'var(--mono-000000)', borderRadius:'10px', border:'1px solid var(--border)', flexShrink: 0 }}>
            <button
              type="button"
              className="toggle-btn"
              onClick={() => setMode('text')}
              style={{
                flex:1, padding:'0.55rem', borderRadius:'8px', cursor:'pointer',
                fontFamily:'var(--font)', fontSize:'0.875rem', fontWeight:600,
                display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem',
                whiteSpace:'nowrap', transition:'all 150ms ease',
                background: mode === 'text' ? 'var(--tab-active)' : 'transparent',
                color: mode === 'text' ? 'var(--mono-ffffff)' : 'var(--text-muted)',
                border: mode === 'text' ? '1px solid var(--mono-71717a)' : '1px solid transparent',
              }}
            >
              <FileText size={15} /> 文本
            </button>
            <button
              type="button"
              className="toggle-btn"
              onClick={() => setMode('file')}
              style={{
                flex:1, padding:'0.55rem', borderRadius:'8px', cursor:'pointer',
                fontFamily:'var(--font)', fontSize:'0.875rem', fontWeight:600,
                display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem',
                whiteSpace:'nowrap', transition:'all 150ms ease',
                background: mode === 'file' ? 'var(--tab-active)' : 'transparent',
                color: mode === 'file' ? 'var(--mono-ffffff)' : 'var(--text-muted)',
                border: mode === 'file' ? '1px solid var(--mono-71717a)' : '1px solid transparent',
              }}
            >
              <Upload size={15} /> 文件
            </button>
            <button
              type="button"
              className="toggle-btn"
              onClick={() => setMode('live')}
              style={{
                flex:1, padding:'0.55rem', borderRadius:'8px', cursor:'pointer',
                fontFamily:'var(--font)', fontSize:'0.875rem', fontWeight:600,
                display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem',
                whiteSpace:'nowrap', transition:'all 150ms ease',
                background: mode === 'live' ? 'var(--tab-active)' : 'transparent',
                color: mode === 'live' ? 'var(--mono-ffffff)' : 'var(--text-muted)',
                border: mode === 'live' ? '1px solid var(--mono-71717a)' : '1px solid transparent',
              }}
            >
              <Zap size={15} /> 协作板
            </button>
            <button
              type="button"
              className="toggle-btn"
              onClick={() => navigate('/beam')}
              title="直接将大文件发送到另一台设备的浏览器"
              style={{
                flex:1, padding:'0.55rem', borderRadius:'8px', cursor:'pointer',
                fontFamily:'var(--font)', fontSize:'0.875rem', fontWeight:600,
                display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem',
                whiteSpace:'nowrap', transition:'all 150ms ease',
                background: 'transparent',
                color: 'var(--text-muted)',
                border: '1px solid transparent',
              }}
            >
              <Radio size={15} /> 直传
            </button>
          </div>

          {/* Main Content input */}
          <div className="field" style={{ margin: 0, flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            {mode === 'text' && (
              <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem', flexShrink: 0 }}>
                  <label className="label" style={{ margin: 0 }}>内容 <span style={{color:'var(--text-muted)'}}>*</span></label>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>{content.length.toLocaleString()} 字符</span>
                </div>
                <textarea
                  className="input create-textarea"
                  placeholder="在这里粘贴文本、代码或笔记，支持 Markdown…"
                  value={content}
                  onChange={e => setContent(e.target.value)}
                />
                <p style={{ fontSize: '0.785rem', color: 'var(--text-dim)', marginTop: '0.4rem', marginBottom: 0, flexShrink: 0, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <FileText size={13} style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
                  <span>
                    {isStandaloneApp
                      ? '支持 Markdown、代码块和数学公式。'
                      : '支持 Markdown、代码块和数学公式。按 Ctrl+V 可直接粘贴截图或文件。'}
                  </span>
                </p>
              </div>
            )}

            {mode === 'file' && (
              <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <label className="label" style={{ marginBottom: '0.4rem', flexShrink: 0 }}>文件 <span style={{color:'var(--text-muted)'}}>*</span></label>
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  <DropZone
                    files={files}
                    onFiles={setFiles}
                    allowLarge
                    maxBytes={MAX_TOTAL_BYTES}
                    height="100%"
                    uploadProgress={uploadProgress}
                    uploadingFileNames={files.map(f => f.name)}
                  />
                </div>
                <div style={{ fontSize: '0.8125rem', color: 'var(--text-muted)', marginTop: '0.45rem', flexShrink: 0, display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                  <p style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', margin: 0 }}>
                    <AlertTriangle size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    <span style={{ color: 'var(--text-muted)', fontWeight: 500 }}>
                      {`文件上传 ${FILE_LIFETIME_HOURS} 小时后自动删除，不受链接有效期影响。`}
                    </span>
                  </p>
                  {!isStandaloneApp && (
                    <p style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', margin: 0, paddingLeft: '1.15rem' }}>
                      <span>在页面任意位置按 Ctrl+V，即可粘贴截图或文件。</span>
                    </p>
                  )}
                  {content.trim() && (
                    <p style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', margin: 0, paddingLeft: '1.15rem', color: 'var(--text-dim)' }}>
                      <FileText size={13} style={{ flexShrink: 0 }} />
                      <span>文本标签页的内容（{content.length.toLocaleString()} 个字符）将作为备注与文件一起保存。</span>
                    </p>
                  )}
                </div>
              </div>
            )}

            {mode === 'live' && (
              <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem', flexShrink: 0 }}>
                  <label className="label" style={{ margin: 0 }}>
                    初始内容 <span style={{ color: 'var(--text-dim)' }}>（可选）</span>
                  </label>
                  <label
                    className="btn btn-secondary"
                    style={{
                      padding: '0.2rem 0.55rem',
                      fontSize: '0.75rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      cursor: 'pointer',
                      margin: 0,
                    }}
                    title="向协作板添加文件"
                  >
                    <Plus size={13} /> 添加附件
                    <input
                      type="file"
                      multiple
                      style={{ display: 'none' }}
                      onChange={e => {
                        if (e.target.files && e.target.files.length > 0) {
                          const newFiles = Array.from(e.target.files)
                          setFiles(prev => {
                            const deduped = newFiles.filter(
                              nf => !prev.some(pf => pf.name === nf.name && pf.size === nf.size)
                            )
                            return [...prev, ...deduped]
                          })
                          e.target.value = ''
                        }
                      }}
                    />
                  </label>
                </div>

                <textarea
                  className="input create-textarea"
                  placeholder="输入笔记、代码或议程，参与者可实时协作…"
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  style={{ minHeight: files.length > 0 ? '110px' : '0' }}
                />

                {/* Attached Files List in Live Pad mode */}
                {files.length > 0 && (
                  <div style={{ marginTop: '0.5rem', flexShrink: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.3rem' }}>
                      <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}>
                        已添加文件（{files.length}) · {formatBytes(files.reduce((a, f) => a + f.size, 0))}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFiles([])}
                        className="btn btn-ghost"
                        style={{ padding: '0.15rem 0.4rem', fontSize: '0.7rem', color: 'var(--text-dim)' }}
                      >
                        清空
                      </button>
                    </div>
                    <div style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: '0.35rem',
                      maxHeight: '100px',
                      overflowY: 'auto',
                      padding: '0.35rem',
                      background: 'var(--mono-050505)',
                      border: '1px solid var(--border)',
                      borderRadius: '8px'
                    }}>
                      {files.map((file, idx) => (
                        <div
                          key={idx}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            padding: '0.25rem 0.5rem',
                            background: 'var(--mono-121214)',
                            border: '1px solid var(--mono-27272a)',
                            borderRadius: '6px',
                            fontSize: '0.75rem',
                            maxWidth: '240px'
                          }}
                        >
                          <FileIcon size={12} style={{ color: 'var(--mono-a1a1aa)', flexShrink: 0 }} />
                          <span
                            style={{
                              color: 'var(--mono-ffffff)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              flex: 1
                            }}
                            title={file.name}
                          >
                            {file.name}
                          </span>
                          <span style={{ color: 'var(--text-dim)', fontSize: '0.7rem', flexShrink: 0 }}>
                            {formatBytes(file.size)}
                          </span>
                          <button
                            type="button"
                            onClick={() => setFiles(prev => prev.filter((_, i) => i !== idx))}
                            className="btn btn-ghost"
                            style={{ padding: '0.1rem 0.2rem', color: 'var(--text-dim)', marginLeft: '0.2rem' }}
                            title="移除文件"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <p style={{ fontSize: '0.785rem', color: 'var(--text-dim)', marginTop: '0.4rem', marginBottom: 0, flexShrink: 0, display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <Zap size={13} style={{ color: 'var(--text-dim)', flexShrink: 0 }} />
                  <span>多人实时编辑、即时分享文件，手机扫码即可加入。</span>
                </p>
              </div>
            )}
          </div>

          {/* Bottom Controls Grid */}
          <div className={`create-controls-grid ${mode === 'live' ? 'create-controls-grid--live' : ''}`}>
            {/* Custom URL input */}
            <div className="field field-custom-url">
              <label className="label">自定义网址 <span style={{color:'var(--text-dim)'}}>（可选）</span></label>
              <div className="url-group" style={{ display:'flex', alignItems:'stretch', height:'42px' }}>
                <span className="url-prefix" style={{ height:'42px', boxSizing:'border-box', padding:'0 0.85rem', background:'var(--mono-000000)', border:'1px solid var(--border)', borderRight:'none', borderRadius:'10px 0 0 10px', color:'var(--text-dim)', fontSize:'0.85rem', whiteSpace:'nowrap', display:'flex', alignItems:'center', gap:'0.35rem', transition:'all 180ms ease' }}>
                  <LinkIcon size={14} /> <span className="url-hostname" title={mode === 'live' ? HOST + 'live/' : HOST}>{mode === 'live' ? HOST + 'live/' : HOST}</span>
                </span>
                <input
                  className="input"
                  style={{ height:'42px', boxSizing:'border-box', borderRadius:'0 10px 10px 0', flex:1 }}
                  placeholder={mode === 'live' ? '输入房间路径' : '自定义路径'}
                  value={slug}
                  onChange={e => {
                    const typed = e.target.value.toLowerCase()
                    const cleaned = typed.replace(/[^a-z0-9-]/g, '')
                    setSlug(cleaned)
                    setSlugHint(cleaned === typed ? '' : '只能使用小写字母、数字和连字符。')
                  }}
                  maxLength={50}
                  spellCheck={false}
                />
              </div>
              {slugHint && (
                <p style={{ margin: '0.35rem 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>{slugHint}</p>
              )}
            </div>

            {/* Edit code (only for text/file modes) */}
            {mode !== 'live' && (
              <div className="field field-edit-code">
                <label className="label">编辑码 <span style={{color:'var(--text-muted)'}}>*</span></label>
                <input
                  className="input"
                  type="password"
                  placeholder="设置编辑码"
                  value={editCode}
                  onChange={e => setEditCode(e.target.value)}
                  minLength={4}
                  maxLength={128}
                  style={{ height:'42px', boxSizing:'border-box' }}
                />
              </div>
            )}

            {/* Expiration Select (only for text/file modes) */}
            {mode !== 'live' && (
              <div className="field field-expiration">
                <label className="label">有效期 <span style={{color:'var(--text-muted)'}}>*</span></label>
                <select
                  className="input"
                  aria-label="有效期"
                  value={ttl}
                  onChange={e => setTtl(e.target.value)}
                  style={{ height:'42px', boxSizing:'border-box', padding: '0 0.75rem', cursor: 'pointer', background: 'var(--mono-000000)', color: 'var(--mono-ffffff)', border: '1px solid var(--border)' }}
                >
                  <option value="600">10 分钟</option>
                  <option value="3600">1 小时</option>
                  <option value="21600">6 小时（默认）</option>
                  <option value="86400">1 天</option>
                  <option value="604800">7 天</option>
                  <option value="2592000">30 天</option>
                  <option value="permanent">永久</option>
                </select>
              </div>
            )}

            {/* Lock / View Password */}
            <div className="field field-password-lock">
              <label className="label">{mode === 'live' ? '房间安全' : '密码保护'}</label>
              <div style={{ display:'flex', flexDirection:'column', gap:'0.4rem' }}>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    cursor: 'pointer',
                    userSelect: 'none',
                    height: '42px',
                    padding: '0 0.75rem',
                    background: 'var(--mono-000000)',
                    border: lockContent ? '1px solid var(--border-active)' : '1px solid var(--border)',
                    borderRadius: '10px',
                    width: '100%',
                    boxSizing: 'border-box'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={lockContent}
                    onChange={e => {
                      setLockContent(e.target.checked)
                      if (!e.target.checked) setViewPassword('')
                    }}
                    style={{ accentColor: 'var(--mono-71717a)', width: 15, height: 15, cursor: 'pointer' }}
                  />
                  {!lockContent ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flex: 1 }}>
                      <Lock size={13} style={{ color: 'var(--text-dim)' }} />
                      <span style={{ fontSize: '0.8125rem', color: 'var(--text-muted)' }}>
                        {mode === 'live' ? '设置房间密码' : '加密内容'}
                      </span>
                    </div>
                  ) : (
                    <input
                      type="password"
                      placeholder={mode === 'live' ? '房间密码（至少 4 个字符）' : '查看密码…'}
                      value={viewPassword}
                      onChange={e => setViewPassword(e.target.value)}
                      minLength={4}
                      maxLength={128}
                      onClick={e => e.stopPropagation()}
                      style={{
                        flex: 1,
                        height: '32px',
                        background: 'transparent',
                        border: 'none',
                        padding: '0 4px',
                        fontSize: '0.8125rem',
                        color: 'var(--mono-ffffff)',
                        outline: 'none',
                        boxShadow: 'none'
                      }}
                      autoFocus
                    />
                  )}
                </label>
                
                {/* Warning for file-only pastes with encryption */}
                {lockContent && mode === 'file' && files.length > 0 && (
                  <div style={{ 
                    fontSize: '0.75rem', 
                    color: 'var(--text-muted)', 
                    padding: '0.5rem 0.65rem',
                    background: 'var(--mono-141414)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '0.45rem',
                    marginTop: '0.35rem'
                  }}>
                    <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: '2px', color: 'var(--mono-ffffff)' }} />
                    <span>仅加密文本，文件将以未加密形式存储。</span>
                  </div>
                )}
              </div>
            </div>

            {/* Submit Button */}
            <div className="field field-submit">
              <button
                type="submit"
                className="btn btn-primary btn-submit"
                disabled={loading || sendingToTarget}
                style={{ padding:'0 1.5rem', fontSize:'0.9375rem', height:'42px', width: '100%', gap: '0.5rem' }}
              >
                {loading ? (
                  <><div className="spinner" />{mode === 'live' ? '正在打开房间…' : '正在创建…'}</>
                ) : mode === 'live' ? (
                  <><Zap size={16} /> 开启协作板 <ArrowRight size={16} /></>
                ) : (
                  <>创建链接 <ArrowRight size={16} /></>
                )}
              </button>
            </div>
          </div>

          {/* Error Message */}
          {error && (
            <div style={{ marginTop:'0.75rem', padding:'0.55rem 0.85rem', background:'var(--mono-18181b)', border:'1px solid var(--mono-52525b)', borderRadius:'10px', fontSize:'0.85rem', color:'var(--mono-ffffff)' }}>
              {errorText(error)}
            </div>
          )}
        </form>

        {!isStandaloneApp && (
          <>
            {/* ── Semantic SEO Feature Highlights (Crawlable) ──────────────────── */}
            <aside
              aria-label="功能介绍"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '1.25rem',
                marginTop: '1rem',
                marginBottom: '0.75rem',
                fontSize: '0.75rem',
                color: 'var(--text-dim)',
                flexShrink: 0,
                flexWrap: 'wrap',
                padding: '0 0.5rem',
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <Zap size={13} style={{ color: 'var(--text-muted)' }} /> 实时同步
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <Lock size={13} style={{ color: 'var(--text-muted)' }} /> AES-256 本地加密
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <Upload size={13} style={{ color: 'var(--text-muted)' }} /> 多文件上传
              </span>
              <Link to="/beam" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-muted)', textDecoration: 'none' }}>
                <Radio size={13} /> 大文件直传 · Clip Beam
              </Link>
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                <LinkIcon size={13} style={{ color: 'var(--text-muted)' }} /> 自定义链接与命令行
              </span>
              <Link to="/about#film" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-muted)', textDecoration: 'none' }}>
                <Play size={13} /> 观看短片
              </Link>
              <Link to="/about" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-muted)', textDecoration: 'none' }}>
                <Info size={13} /> 关于 Clip
              </Link>
            </aside>
            <footer style={{ textAlign: 'center', fontSize: '0.7rem', color: 'var(--text-dim)', paddingBottom: '0.5rem', flexShrink: 0 }}>
              语录来自{' '}
              <a href="https://github.com/Chronos778/quotes_api" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--text-muted)' }}>
                语录 API
              </a>
              {' · '}
              <Link to="/guides" style={{ color: 'var(--text-muted)', textDecoration: 'none' }}>指南</Link>
              {' · '}
              <Link to="/alternatives" style={{ color: 'var(--text-muted)', textDecoration: 'none' }}>对比</Link>
            </footer>
          </>
        )}
      </main>
    </div>
  )
}
