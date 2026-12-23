import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Copy, Check, Edit3, Download, Eye, FileText, Image as ImageIcon, FileArchive, Film, Music, File as FileIcon, LayoutList, LayoutGrid, Grid, HardDrive, Terminal, X, QrCode, Lock, Unlock, Upload, Monitor, Sparkles, Folder, RefreshCw, AlertCircle, Clock, Zap } from 'lucide-react'
import { getEntry, getLiveState, updateEntryWithProgress, fileUrl, rawUrl, zipUrl, formatBytes, formatLocalDate, setLiveSecurity, seedLiveRoom, uploadLiveFile, type PublicEntry, type FileItem } from '../lib/api'
import { isEncrypted, decryptContent, computeAuthHash, generateSalt, isEncryptedFileBuffer, decryptFileBuffer, encryptFile } from '../lib/crypto'
import { extractFilesFromDataTransfer } from '../lib/fileDrop'
import { getMimeType } from '../lib/fileTypes'
import { useEntrySSE } from '../lib/useEntrySSE'
import Countdown from '../components/Countdown'
import Logo      from '../components/Logo'
import QuoteWidget from '../components/QuoteWidget'
import { useSeo } from '../lib/useSeo'
import { copyToClipboard } from '../lib/clipboard'
import FilePreviewModal, { type PreviewFileItem } from '../components/FilePreviewModal'
import BundleFilesCard from '../components/BundleFilesCard'

// Heavy components lazy-loaded: their library chunks are only downloaded when needed
const MarkdownRenderer = lazy(() => import('../components/MarkdownRenderer'))
const QRCodeSVG = lazy(() =>
  import('qrcode.react').then(m => ({ default: m.QRCodeSVG }))
)


export default function ViewPage() {
  const { slug } = useParams<{ slug: string }>()
  const navigate  = useNavigate()
  const [entry,             setEntry]             = useState<PublicEntry | null>(null)
  const [loading,           setLoading]           = useState(true)
  const [copied,            setCopied]            = useState(false)
  const [textCopied,        setTextCopied]        = useState(false)
  const [showCliModal,      setShowCliModal]      = useState(false)
  const [showQrModal,       setShowQrModal]       = useState(false)
  const [cliOs,             setCliOs]             = useState<'linux' | 'windows'>('windows')
  const [cliTab,            setCliTab]            = useState<'download' | 'upload'>('download')
  const [cliCmdCopied,      setCliCmdCopied]      = useState<string | null>(null)
  // Encryption state
  const [decryptPassword,   setDecryptPassword]   = useState('')
  const [decryptedContent,  setDecryptedContent]  = useState<string | null>(null)
  const [decryptError,      setDecryptError]      = useState(false)
  const [decrypting,        setDecrypting]        = useState(false)
  const [refreshing,        setRefreshing]        = useState(false)
  const loadedRef      = useRef(false)       // tracks whether we've ever loaded data
  const lastUpdatedAtRef = useRef<number | undefined>(undefined)  // tracks last known updatedAt
  const fetchEntryRef  = useRef<((isManual?: boolean, expectedUpdatedAt?: number) => Promise<void>) | null>(null)

  // LivePad hosting modal states
  const [showHostLiveModal, setShowHostLiveModal] = useState(false)
  const [hostLiveChoice, setHostLiveChoice] = useState<'existing' | 'new' | 'none' | 'pass'>('existing')
  const [hostLivePassword, setHostLivePassword] = useState('')
  const [hostLiveLoading, setHostLiveLoading] = useState(false)
  const [hostLiveError, setHostLiveError] = useState<string | null>(null)
  // Set when the LivePad already has a password we do not hold, so the dialog asks for it
  const [hostLiveNeedsCurrent, setHostLiveNeedsCurrent] = useState(false)
  const [hostLiveCurrentPass, setHostLiveCurrentPass] = useState('')
  const [pastedFiles, setPastedFiles] = useState<File[] | null>(null)
  const [attachingFiles, setAttachingFiles] = useState(false)
  const [attachEditCode, setAttachEditCode] = useState(() => {
    return (typeof window !== 'undefined' && slug ? sessionStorage.getItem('clip_edit_code_' + slug) : null) || ''
  })
  const [attachError, setAttachError] = useState<string | null>(null)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'info' | 'error' } | null>(null)

  // Escape closes whichever dialog is open (unless a request is mid-flight)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setShowCliModal(false)
      setShowQrModal(false)
      if (!hostLiveLoading) setShowHostLiveModal(false)
      if (!attachingFiles) setPastedFiles(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [hostLiveLoading, attachingFiles])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  const handleAttachRef = useRef<((files: File[]) => Promise<void>) | null>(null)

  // Clipboard paste listener on ViewPage: paste screenshot/file to quick-share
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

          const knownCode = (slug ? sessionStorage.getItem('clip_edit_code_' + slug) : null) || attachEditCode
          if (knownCode && handleAttachRef.current) {
            handleAttachRef.current(renamed)
          } else {
            setPastedFiles(renamed)
          }
        }
      }
    }

    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [slug, attachEditCode])

  // Dynamic SEO Title & Description
  // Password-protected text never reaches the tab title or description: before unlocking it would be
  // raw ciphertext, and after unlocking it would put the secret into browser history.
  const isLockedText = !!entry?.content && isEncrypted(entry.content)
  const rawText = isLockedText ? '' : (decryptedContent || entry?.content || '')
  const firstLine = rawText.trim().split('\n')[0]?.replace(/[#*`_~]/g, '').trim()
  const snippet = firstLine ? firstLine.slice(0, 60) : ''
  const pageTitle = entry
    ? entry.type === 'file'
      ? `${entry.fileName || (entry.files && entry.files.length > 0 ? `${entry.files.length} 个分享文件` : '分享的文件')} - Clip`
      : isLockedText
        ? `加密分享 - Clip /${slug}`
        : snippet
          ? `${snippet} - Clip /${slug}`
          : `Clip /${slug} - 分享文本`
    : `Clip /${slug} - 分享链接`

  const pageDescription = entry
    ? entry.type === 'file'
      ? `View and download ${entry.fileName || 'shared files'} securely on Clip. Zero accounts, instant transfer.`
      : isLockedText
        ? '该分享受密码保护，请输入密码查看。'
        : rawText.slice(0, 160).replace(/\n/g, ' ') || '查看分享的 Markdown、代码和文本。'
    : '安全查看分享的文本和文件。'

  useSeo({
    title: pageTitle,
    description: pageDescription,
    canonicalUrl: `https://cloudflare-worker-clip.225320299.workers.dev/${slug}`,
    noindex: true,
  })

  const fetchEntry = useCallback(async (isManual = false, expectedUpdatedAt?: number) => {
    if (!slug) return
    if (isManual) setRefreshing(true)
    try {
      // Cache-bust on manual refresh, initial load, and browser reload (skip only for background auto-polls)
      const isAutoPoll = !isManual && loadedRef.current
      const cacheBust = !isAutoPoll ? `${Date.now()}` : undefined
      const e = await getEntry(slug, cacheBust, isAutoPoll)
      if (!e || (!e.isPermanent && Date.now() > e.expiresAt)) {
        if (!loadedRef.current) {
          try {
            const liveState = await getLiveState(slug)
            if (liveState && (liveState.peers > 0 || liveState.text || (liveState.files && liveState.files.length > 0) || liveState.isProtected)) {
              navigate(`/live/${slug}`, { replace: true })
              return
            }
          } catch { /* intentionally empty */ }
          navigate('/404')
        }
        return
      }
      
      // Stale data detection: if we expected a newer updatedAt but got older data,
      // it means we hit a KV edge that hasn't propagated yet — skip this update and retry
      const entryUpdatedAt = e.updatedAt ?? e.createdAt
      if (expectedUpdatedAt && entryUpdatedAt < expectedUpdatedAt && lastUpdatedAtRef.current) {
        if (import.meta.env.DEV) {
          console.warn(`Stale data detected: expected ${expectedUpdatedAt}, got ${entryUpdatedAt}`)
        }
        setTimeout(() => fetchEntryRef.current?.(false, expectedUpdatedAt), 1500)
        return
      }
      
      loadedRef.current = true
      lastUpdatedAtRef.current = entryUpdatedAt
      setEntry(e)
      if (e.content && isEncrypted(e.content)) {
        const sessionPass = sessionStorage.getItem('clip_decrypt_' + slug)
        if (sessionPass) {
          const result = await decryptContent(e.content, sessionPass)
          if (result !== null) {
            setDecryptedContent(result)
          }
        }
      }
    } catch {
      // Only navigate away if we've never successfully loaded data
      if (!loadedRef.current) {
        try {
          const liveState = await getLiveState(slug)
          if (liveState && (liveState.peers > 0 || liveState.text || (liveState.files && liveState.files.length > 0) || liveState.isProtected)) {
            navigate(`/live/${slug}`, { replace: true })
            return
          }
        } catch { /* intentionally empty */ }
        navigate('/404')
      }
    } finally {
      setLoading(false)
      if (isManual) setRefreshing(false)
    }
  }, [slug, navigate])

  // Keep a ref to the latest fetchEntry so the interval always calls the current version
  fetchEntryRef.current = fetchEntry

  const handleAttachPastedFiles = useCallback(async (filesToAttach?: File[], codeOverride?: string) => {
    const list = filesToAttach || pastedFiles
    if (!list || list.length === 0 || !slug) return

    const code = codeOverride || attachEditCode || (slug ? sessionStorage.getItem('clip_edit_code_' + slug) : null) || ''
    if (!code) {
      setPastedFiles(list)
      return
    }

    setAttachingFiles(true)
    setAttachError(null)

    try {
      const form = new FormData()
      form.append('editCode', code)

      if (entry?.content) {
        form.append('content', entry.content)
      }

      if (entry?.files && entry.files.length > 0) {
        entry.files.forEach(f => {
          if (f.id) form.append('keepFileIds', f.id)
        })
      }

      const sessionPass = (slug ? sessionStorage.getItem('clip_decrypt_' + slug) : null) || decryptPassword
      const isEnc = entry?.content ? isEncrypted(entry.content) : false
      // Without the password the file would be stored readable inside a locked clip
      if (isEnc && !sessionPass) {
        setPastedFiles(list)
        setAttachError('请先输入密码解锁，再添加文件。')
        return
      }

      for (const f of list) {
        let fileObj = f
        if (isEnc && sessionPass) {
          fileObj = await encryptFile(f, sessionPass)
        }
        form.append('files', fileObj)
      }

      await updateEntryWithProgress(slug, form, () => {})
      sessionStorage.setItem('clip_edit_code_' + slug, code)

      await fetchEntry(true)
      setPastedFiles(null)
      setToast({ message: `已添加 ${list.length} 个文件！`, type: 'success' })
    } catch (err: unknown) {
      const apiErr = err as { error?: string }
      const msg = apiErr?.error === 'wrong_edit_code'
        ? '编辑码错误。'
        : (apiErr?.error || '添加文件失败。')
      setAttachError(msg)
    } finally {
      setAttachingFiles(false)
    }
  }, [slug, entry, attachEditCode, decryptPassword, pastedFiles, fetchEntry])

  useEffect(() => {
    handleAttachRef.current = (f: File[]) => handleAttachPastedFiles(f)
  }, [handleAttachPastedFiles])

  // Initial fetch
  useEffect(() => {
    loadedRef.current = false
    fetchEntryRef.current?.()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  // SSE — real-time push from Cloudflare Durable Object.
  // When any client mutates the entry, the worker notifies the DO which
  // immediately pushes an "update" event to every connected EventSource.
  // The update includes updatedAt for stale data detection.
  useEntrySSE(slug, {
    onUpdate: (updatedAt) => fetchEntryRef.current?.(false, updatedAt),
  })

  // One-shot 5s poll after mount to cover Cloudflare KV propagation lag
  // (the DO notify fires right after the write, but KV may take a few seconds
  // to be readable at every edge node globally).
  useEffect(() => {
    if (!slug) return
    const t = setTimeout(() => fetchEntryRef.current?.(), 5_000)
    return () => clearTimeout(t)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug])

  const copyLink = async () => {
    if (!(await copyToClipboard(window.location.href))) {
      setToast({ message: '自动复制失败，请从地址栏复制链接。', type: 'error' })
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const copyTextContent = async () => {
    // Never copy ciphertext: a locked clip must be unlocked first
    const text = decryptedContent ?? (entry?.content && !isEncrypted(entry.content) ? entry.content : null)
    if (!text) {
      setToast({ message: '请先解锁再复制文本。', type: 'info' })
      return
    }
    if (!(await copyToClipboard(text))) {
      setToast({ message: '自动复制失败，请选中文本手动复制。', type: 'error' })
      return
    }
    setTextCopied(true)
    setTimeout(() => setTextCopied(false), 2000)
  }

  const copyCliCommand = async (cmd: string, id: string) => {
    if (!(await copyToClipboard(cmd))) {
      setToast({ message: '自动复制失败，请选中命令手动复制。', type: 'error' })
      return
    }
    setCliCmdCopied(id)
    setTimeout(() => setCliCmdCopied(null), 2000)
  }

  const handleDecrypt = async () => {
    if (!entry?.content || decryptPassword.length < 4) return
    setDecrypting(true)
    setDecryptError(false)
    const result = await decryptContent(entry.content, decryptPassword)
    setDecrypting(false)
    if (result === null) {
      setDecryptError(true)
    } else {
      setDecryptedContent(result)
      sessionStorage.setItem('clip_decrypt_' + slug, decryptPassword)
    }
  }

  const handleLaunchLivePad = async () => {
    if (!slug) return
    setHostLiveLoading(true)
    setHostLiveError(null)

    try {
      const isEnc = entry?.content ? isEncrypted(entry.content) : false
      let effectivePassword = ''

      if (isEnc) {
        if (hostLiveChoice === 'existing') {
          effectivePassword = decryptPassword || sessionStorage.getItem('clip_decrypt_' + slug) || ''
          if (!effectivePassword) {
            setHostLiveError('请先解锁或选择「设置新密码」。')
            setHostLiveLoading(false)
            return
          }
        } else if (hostLiveChoice === 'new') {
          if (hostLivePassword.length < 4) {
            setHostLiveError('密码至少需要 4 个字符。')
            setHostLiveLoading(false)
            return
          }
          effectivePassword = hostLivePassword
        }
      } else {
        if (hostLiveChoice === 'pass') {
          if (hostLivePassword.length < 4) {
            setHostLiveError('密码至少需要 4 个字符。')
            setHostLiveLoading(false)
            return
          }
          effectivePassword = hostLivePassword
        }
      }

      if (isEnc && decryptedContent === null) {
        setHostLiveError('请先解锁此分享。')
        return
      }

      // Configure room security. A LivePad that is already protected can only be changed by
      // presenting its current password, so work that out instead of always failing.
      const live = await getLiveState(slug).catch(() => null)
      const roomProtected = !!live?.isProtected && !!live.salt
      const wantedPass = effectivePassword
      const alreadyHave = wantedPass && roomProtected
        && sessionStorage.getItem('clip_live_pass_' + slug) === wantedPass

      if (roomProtected && alreadyHave) {
        // Same password as this tab already uses: nothing to change
      } else if (wantedPass) {
        if (roomProtected) {
          const candidates = [hostLiveCurrentPass, sessionStorage.getItem('clip_live_pass_' + slug), wantedPass]
            .filter((p, i, all): p is string => !!p && all.indexOf(p) === i)
          let changed = false
          for (const current of candidates) {
            try {
              const salt = generateSalt()
              const authHash = await computeAuthHash(wantedPass, salt)
              const currentHash = await computeAuthHash(current, live!.salt!)
              await setLiveSecurity(slug, true, authHash, salt, currentHash)
              changed = true
              break
            } catch (err: unknown) {
              if ((err as { error?: string })?.error !== 'unauthorized') throw err
            }
          }
          if (!changed) {
            setHostLiveNeedsCurrent(true)
            throw Object.assign(new Error('协作板已有密码，请输入当前密码以继续。'), { needsCurrent: true })
          }
        } else {
          const salt = generateSalt()
          const authHash = await computeAuthHash(wantedPass, salt)
          await setLiveSecurity(slug, true, authHash, salt)
        }
        sessionStorage.setItem('clip_live_pass_' + slug, wantedPass)
      } else if (roomProtected) {
        // Make public: the current password is needed to remove protection
        const candidates = [hostLiveCurrentPass, sessionStorage.getItem('clip_live_pass_' + slug)]
          .filter((p, i, all): p is string => !!p && all.indexOf(p) === i)
        let removed = false
        for (const current of candidates) {
          try {
            const currentHash = await computeAuthHash(current, live!.salt!)
            await setLiveSecurity(slug, false, undefined, undefined, currentHash)
            removed = true
            break
          } catch (err: unknown) {
            if ((err as { error?: string })?.error !== 'unauthorized') throw err
          }
        }
        if (!removed) {
          setHostLiveNeedsCurrent(true)
          throw Object.assign(new Error('协作板受密码保护，请输入当前密码。'), { needsCurrent: true })
        }
        sessionStorage.removeItem('clip_live_pass_' + slug)
      }
      setHostLiveNeedsCurrent(false)

      // Seed room with current content & files (normalizing single-file clips if needed)
      const entryFiles: FileItem[] = entry?.files && entry.files.length > 0
        ? entry.files
        : (entry?.fileName ? [{
            id: entry.slug,
            fileName: entry.fileName,
            fileMime: entry.fileMime || 'application/octet-stream',
            fileSize: entry.fileSize || 0,
          }] : [])

      // A locked clip's files are encrypted with the clip's password. For a pad with another password (or none) they
      // have to be opened and stored again, or nobody in the pad could read them.
      const clipPass = decryptPassword || sessionStorage.getItem('clip_decrypt_' + slug) || ''
      const reopen = isEnc && entryFiles.length > 0 && effectivePassword !== clipPass
      const padText = displayContent === '{"file_lock":true}' ? '' : displayContent || entry?.content || ''
      await seedLiveRoom(slug, padText, reopen ? [] : entryFiles)
      if (reopen) {
        for (const f of entryFiles) {
          const res = await fetch(fileUrl(slug, f.id))
          const dec = res.ok ? await decryptFileBuffer(await res.arrayBuffer(), clipPass) : null
          if (!dec) throw new Error(`Could not open "${f.fileName}" from this clip.`)
          const plain = new File([dec.blob], dec.fileName, { type: dec.fileMime })
          await uploadLiveFile(slug, effectivePassword ? await encryptFile(plain, effectivePassword) : plain)
        }
      }

      // If user had pasted files, upload them directly to the LivePad
      if (pastedFiles && pastedFiles.length > 0) {
        for (const file of pastedFiles) {
          const fileToUpload = effectivePassword
            ? await encryptFile(file, effectivePassword)
            : file
          await uploadLiveFile(slug, fileToUpload)
        }
        setPastedFiles(null)
      }

      navigate(`/live/${slug}`)
    } catch (err: unknown) {
      const e = err as { error?: string; needsCurrent?: boolean; message?: string }
      if (e?.error === 'unauthorized' || e?.needsCurrent) {
        setHostLiveNeedsCurrent(true)
        setHostLiveError(e?.message && !e?.error ? e.message : '协作板已有密码，请输入当前密码以继续。')
      } else {
        setHostLiveError(e?.message || '启动协作板失败，请重试。')
      }
    } finally {
      setHostLiveLoading(false)
    }
  }

  if (loading) return <LoadingScreen />
  if (!entry)  return null

  const rawEndpoint  = rawUrl(entry.slug)
  const fileEndpoint = fileUrl(entry.slug)
  const zipEndpoint  = zipUrl(entry.slug)
  const pageUrl      = window.location.href
  const uploadOrigin = window.location.origin

  const contentIsEncrypted = entry.content ? isEncrypted(entry.content) : false
  const displayContent     = contentIsEncrypted ? decryptedContent : entry.content
  const hasActualText      = entry.content && displayContent !== '{"file_lock":true}'

  // Generate CLI commands with password placeholder for encrypted content
  const passPlaceholder = contentIsEncrypted ? '{your-password-here}' : null
  const rawUrlWithPass = passPlaceholder ? `${rawEndpoint}?pass=${passPlaceholder}` : rawEndpoint
  const zipUrlWithPass = passPlaceholder ? `${zipEndpoint}?pass=${passPlaceholder}` : zipEndpoint
  const fileUrlWithPass = passPlaceholder ? `${fileEndpoint}?pass=${passPlaceholder}` : fileEndpoint

  const textCurlCmd = cliOs === 'windows' ? `curl.exe -sL "${rawUrlWithPass}"` : `curl -sL "${rawUrlWithPass}"`
  const fileCurlCmd = cliOs === 'windows' ? `curl.exe -fLJO "${fileUrlWithPass}"` : `curl -fLJO "${fileUrlWithPass}"`
  const zipCurlCmd  = cliOs === 'windows' ? `curl.exe -fLO "${zipUrlWithPass}"` : `curl -fLO "${zipUrlWithPass}"`

  // CLI Upload commands (Windows first, then Linux/macOS)
  const uploadCurlText = cliOs === 'windows'
    ? `curl.exe -L -X POST ${uploadOrigin}/api/entry ^
  -F "type=text" ^
  -F "content=<yourfile.txt" ^
  -F "editCode=YourSecret" ^
  -F "ttl=86400"`
    : `curl -L -X POST ${uploadOrigin}/api/entry \\
  -F "type=text" \\
  -F "content=<yourfile.txt" \\
  -F "editCode=YourSecret" \\
  -F "ttl=86400"`

  const uploadCurlFile = cliOs === 'windows'
    ? `curl.exe -L -X POST ${uploadOrigin}/api/entry ^
  -F "type=file" ^
  -F "files=@photo.jpg" ^
  -F "editCode=YourSecret"`
    : `curl -L -X POST ${uploadOrigin}/api/entry \\
  -F "type=file" \\
  -F "files=@photo.jpg" \\
  -F "editCode=YourSecret"`

  return (
    <div className="page-wrapper" style={{ justifyContent:'flex-start', paddingTop:'2.5rem' }}>
      <QuoteWidget />
      <div className="content-box animate-fade-up">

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

        {/* ── Top bar ────────────────────────────────────────────────────── */}
        <div style={{ display:'flex', alignItems:'flex-start', justifyContent:'space-between', gap:'1rem', marginBottom:'1.5rem', flexWrap:'wrap' }}>
          <div>
            <div style={{ display:'flex', alignItems:'center', gap:'1rem', marginBottom:'0.6rem' }}>
              <Logo size="sm" />
              <span style={{ color:'var(--text-dim)', fontSize:'0.8rem' }}>/</span>
              <Link to="/" style={{ textDecoration:'none', color:'var(--text-muted)', fontSize:'0.8125rem', display:'inline-flex', alignItems:'center', gap:'0.3rem' }}>
                <ArrowLeft size={13} /> 新建链接
              </Link>
            </div>
            <h1 style={{ fontSize:'1.75rem', fontWeight:700, letterSpacing:'-0.02em', color:'var(--mono-ffffff)' }}>
              /{entry.slug}
            </h1>

            {/* Subtitle & Type */}
            <div style={{ display:'flex', alignItems:'center', gap:'0.75rem', marginTop:'0.4rem', flexWrap:'wrap' }}>
              <span style={{ fontSize:'0.75rem', color:'var(--text-dim)' }}>
                {(() => {
                  // Files kept with the clip plus files in the file bucket
                  const live = (entry.bundles ?? []).filter((bd) => bd.expiresAt > Date.now())
                  const count = (entry.hasFile || entry.fileName ? (entry.files?.length || 1) : 0) + live.reduce((a, bd) => a + bd.files.length, 0)
                  const bytes = (entry.hasFile || entry.fileName ? (entry.fileSize ?? 0) : 0) + live.reduce((a, bd) => a + bd.files.reduce((x, f) => x + f.size, 0), 0)
                  const files = count > 1 ? `${count} 个文件` : '文件'
                  if (count === 0) return '文本 · Markdown'
                  return entry.content ? `文本和${files} · ${formatBytes(bytes)}` : `${files} · ${formatBytes(bytes)}`
                })()}
              </span>
              <span style={{ color:'var(--text-dim)', fontSize:'0.75rem' }}>·</span>
              <Countdown expiresAt={entry.expiresAt} />
            </div>
          </div>

          <div className="top-bar-actions">
            <button
              className="btn btn-secondary btn-compact-mobile"
              onClick={() => {
                const isEnc = entry?.content ? isEncrypted(entry.content) : false
                setHostLiveChoice(isEnc ? 'existing' : 'none')
                setShowHostLiveModal(true)
              }}
              title="从此链接开启协作板"
              style={{ gap: '0.4rem' }}
            >
              <Zap size={14} /> 开启协作板
            </button>
            <button
              className="btn btn-ghost btn-compact-mobile"
              onClick={() => fetchEntry(true)}
              disabled={refreshing}
              title="刷新以显示最新上传"
              style={{ gap: '0.4rem' }}
            >
              <RefreshCw size={14} style={{ animation: refreshing ? 'spin 0.7s linear infinite' : 'none' }} />
              {refreshing ? '正在刷新…' : '刷新'}
            </button>
            <button className="btn btn-ghost btn-compact-mobile" onClick={() => setShowCliModal(true)} title="终端命令">
              <Terminal size={14} color="#10b981" /> 命令行
            </button>
            <button className="btn btn-ghost btn-compact-mobile" onClick={() => setShowQrModal(true)} title="通过二维码分享">
              <QrCode size={14} /> 二维码
            </button>
            {entry.content && (
              <button className="btn btn-ghost btn-compact-mobile" onClick={copyTextContent}>
                {textCopied ? <><Check size={14} color="#10b981" /> 文本已复制</> : <><Copy size={14} /> 复制文本</>}
              </button>
            )}
            <button className="btn btn-ghost btn-compact-mobile" onClick={copyLink}>
              {copied ? <><Check size={14} /> 链接已复制</> : <><Copy size={14} /> 复制链接</>}
            </button>
            <Link to={`/${slug}/edit`} className="btn btn-ghost btn-compact-mobile">
              <Edit3 size={14} /> 编辑
            </Link>
          </div>
        </div>

        {/* ── Terminal CLI Modal ───────────────────────────────────────────── */}
        {showCliModal && createPortal(
          <div className="modal-backdrop" onClick={() => setShowCliModal(false)}>
            <div className="modal-card card animate-fade-up" onClick={(e) => e.stopPropagation()}>
              {/* Modal Header */}
              <div className="modal-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                  <Terminal size={18} color="#10b981" />
                  <h3 style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--mono-ffffff)', margin: 0 }}>命令行</h3>
                </div>
                <button onClick={() => setShowCliModal(false)} className="btn btn-ghost" aria-label="关闭" title="关闭" style={{ padding: '0.35rem 0.5rem', color: 'var(--mono-a1a1aa)' }}>
                  <X size={16} />
                </button>
              </div>

              {/* Modal Body with Custom Scrollbar */}
              <div className="modal-body">
                {/* Download / Upload Tabs */}
                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem', background: 'var(--mono-000000)', padding: '0.25rem', borderRadius: '8px', border: '1px solid var(--mono-27272a)' }}>
                  <button onClick={() => setCliTab('download')} style={{ flex:1, padding:'0.5rem 0.75rem', borderRadius:'6px', cursor:'pointer', fontSize:'0.8125rem', fontWeight:600, border:'none', transition:'all 150ms ease', background: cliTab==='download' ? 'var(--mono-27272a)' : 'transparent', color: cliTab==='download' ? 'var(--mono-ffffff)' : 'var(--mono-a1a1aa)', display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem' }}>
                    <Download size={14} /> 下载
                  </button>
                  <button onClick={() => setCliTab('upload')} style={{ flex:1, padding:'0.5rem 0.75rem', borderRadius:'6px', cursor:'pointer', fontSize:'0.8125rem', fontWeight:600, border:'none', transition:'all 150ms ease', background: cliTab==='upload' ? 'var(--mono-27272a)' : 'transparent', color: cliTab==='upload' ? 'var(--mono-ffffff)' : 'var(--mono-a1a1aa)', display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem' }}>
                    <Upload size={14} /> 上传
                  </button>
                </div>
                {/* OS Selector - Windows first since user is on Windows */}
                <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1.25rem', background: 'var(--mono-000000)', padding: '0.25rem', borderRadius: '8px', border: '1px solid var(--mono-27272a)' }}>
                  <button onClick={() => setCliOs('windows')} style={{ flex: 1, padding: '0.5rem 0.75rem', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8125rem', fontWeight: 600, border: 'none', transition: 'all 150ms ease', background: cliOs === 'windows' ? 'var(--mono-27272a)' : 'transparent', color: cliOs === 'windows' ? 'var(--mono-ffffff)' : 'var(--mono-a1a1aa)', display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem' }}>
                    <Monitor size={14} /> Windows (PowerShell)
                  </button>
                  <button onClick={() => setCliOs('linux')} style={{ flex: 1, padding: '0.5rem 0.75rem', borderRadius: '6px', cursor: 'pointer', fontSize: '0.8125rem', fontWeight: 600, border: 'none', transition: 'all 150ms ease', background: cliOs === 'linux' ? 'var(--mono-27272a)' : 'transparent', color: cliOs === 'linux' ? 'var(--mono-ffffff)' : 'var(--mono-a1a1aa)', display:'flex', alignItems:'center', justifyContent:'center', gap:'0.4rem' }}>
                    <Terminal size={14} /> Linux / macOS
                  </button>
                </div>

                {/* ── DOWNLOAD TAB ──────────────────────────────────────── */}
                {cliTab === 'download' && (<>
                {/* ZIP Bundle */}
                <div style={{ marginBottom: '1.25rem', background: 'linear-gradient(135deg, rgba(16,185,129,0.08) 0%, rgba(96,165,250,0.08) 100%)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: '10px', padding: '0.85rem 1rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.6rem' }}>
                    <FileArchive size={15} color="#10b981" />
                    <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#10b981', margin: 0 }}>打包下载全部内容</label>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'var(--mono-000000)', padding: '0.65rem 0.85rem', borderRadius: '8px', border: '1px solid var(--mono-27272a)' }}>
                    <code style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.8125rem', color: '#10b981', overflowX: 'auto', whiteSpace: 'nowrap' }}>{zipCurlCmd}</code>
                    <button onClick={() => copyCliCommand(zipCurlCmd, 'zip_cmd')} className="btn btn-ghost" style={{ fontSize: '0.75rem', padding: '0.3rem 0.6rem', gap: '0.3rem', flexShrink: 0 }}>
                      {cliCmdCopied === 'zip_cmd' ? <><Check size={13} color="#10b981" /> 已复制</> : <><Copy size={13} /> 复制</>}
                    </button>
                  </div>
                  <p style={{ fontSize: '0.72rem', color: '#6b7280', margin: '0.5rem 0 0', lineHeight: 1.4 }}>下载 <strong style={{ color: 'var(--mono-a1a1aa)' }}>{entry.slug}.zip</strong>{(entry.hasFile || entry.fileName) ? ' · 文本和全部文件' : ' · 文本另存为 TXT'}.</p>
                </div>

                <p style={{ fontSize: '0.7rem', fontWeight: 600, color: 'var(--mono-71717a)', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '0 0 0.85rem' }}>或单独下载</p>

                {entry.content && (
                  <div style={{ marginBottom: '1.25rem' }}>
                    <div className="modal-inner-card">
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.4rem' }}>
                        <div style={{ display:'flex', alignItems:'center', gap:'0.4rem' }}>
                          <FileText size={14} color="#a3e635" />
                          <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#a3e635' }}>在终端显示文本</span>
                        </div>
                        <button onClick={() => copyCliCommand(textCurlCmd, 'text_cmd')} className="btn btn-ghost" style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', gap: '0.3rem' }}>
                          {cliCmdCopied === 'text_cmd' ? <><Check size={12} color="#10b981" /> 已复制</> : <><Copy size={12} /> 复制</>}
                        </button>
                      </div>
                      <div style={{ background: 'var(--mono-09090b)', padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--mono-1f1f23)' }}>
                        <code style={{ fontFamily: 'monospace', fontSize: '0.775rem', color: '#a3e635', overflowX: 'auto', whiteSpace: 'nowrap', display: 'block' }}>{textCurlCmd}</code>
                      </div>
                    </div>
                  </div>
                )}

                {(entry.hasFile || entry.fileName) && (
                  <div style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                      <div style={{ display:'flex', alignItems:'center', gap:'0.4rem' }}>
                        <Folder size={14} color="#60a5fa" />
                        <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#60a5fa', margin:0 }}>已添加文件（{(entry.files && entry.files.length > 0) ? entry.files.length : 1}):</label>
                      </div>
                    </div>
                    {entry.files && entry.files.length > 1 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', maxHeight: '250px', overflowY: 'auto', paddingRight: '4px' }}>
                        {entry.files.map((f) => {
                          const singleFileUrl = passPlaceholder ? `${fileUrl(entry.slug, f.id)}?pass=${passPlaceholder}` : fileUrl(entry.slug, f.id)
                          const fCmd = cliOs === 'windows' ? `curl.exe -LO "${singleFileUrl}"` : `curl -LO "${singleFileUrl}"`
                          const fId = `file_${f.id}`
                          return (
                            <div key={f.id} className="modal-inner-card" style={{ padding:'0.65rem 0.85rem' }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                                <div style={{ display:'flex', alignItems:'center', gap:'0.35rem', overflow:'hidden' }}>
                                  <FileText size={13} color="#93c5fa" style={{ flexShrink:0 }} />
                                  <span style={{ fontSize: '0.785rem', fontWeight: 600, color: 'var(--mono-e4e4e7)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '360px' }} title={f.fileName}>
                                    {f.fileName}
                                  </span>
                                </div>
                                <button onClick={() => copyCliCommand(fCmd, fId)} className="btn btn-ghost" style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', gap: '0.25rem', flexShrink: 0 }}>
                                  {cliCmdCopied === fId ? <><Check size={11} color="#10b981" /> 已复制</> : <><Copy size={11} /> 复制</>}
                                </button>
                              </div>
                              <div style={{ background: 'var(--mono-09090b)', padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid var(--mono-1f1f23)' }}>
                                <code style={{ flex: 1, fontFamily: 'monospace', fontSize: '0.72rem', color: '#7dd3fc', overflowX: 'auto', whiteSpace: 'nowrap', display: 'block' }}>{fCmd}</code>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="modal-inner-card" style={{ padding:'0.65rem 0.85rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem' }}>
                          <div style={{ display:'flex', alignItems:'center', gap:'0.35rem' }}>
                            <FileText size={13} color="#93c5fa" />
                            <span style={{ fontSize: '0.785rem', fontWeight: 600, color: 'var(--mono-e4e4e7)' }}>
                              {entry.fileName || 'file'}
                            </span>
                          </div>
                          <button onClick={() => copyCliCommand(fileCurlCmd, 'file_cmd')} className="btn btn-ghost" style={{ fontSize: '0.72rem', padding: '0.2rem 0.5rem', gap: '0.3rem' }}>
                            {cliCmdCopied === 'file_cmd' ? <><Check size={12} color="#10b981" /> 已复制</> : <><Copy size={12} /> 复制</>}
                          </button>
                        </div>
                        <div style={{ background: 'var(--mono-09090b)', padding: '0.4rem 0.6rem', borderRadius: '6px', border: '1px solid var(--mono-1f1f23)' }}>
                          <code style={{ fontFamily: 'monospace', fontSize: '0.75rem', color: '#60a5fa', overflowX: 'auto', whiteSpace: 'nowrap', display: 'block' }}>{fileCurlCmd}</code>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <div style={{ display:'flex', alignItems:'center', gap:'0.4rem', marginTop:'0.75rem' }}>
                  <Sparkles size={12} color="var(--mono-71717a)" />
                  <p style={{ fontSize: '0.72rem', color: 'var(--mono-71717a)', margin: 0, lineHeight: 1.4 }}>一条命令下载包含全部内容的 ZIP 包。</p>
                </div>
                </>)}

                {/* ── UPLOAD TAB ────────────────────────────────────────── */}
                {cliTab === 'upload' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <div style={{ background: 'rgba(96,165,250,0.06)', border: '1px solid rgba(96,165,250,0.2)', borderRadius: '10px', padding: '1rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                        <Upload size={15} color="#60a5fa" />
                        <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#60a5fa', margin: 0 }}>上传文本</label>
                      </div>
                      <div style={{ background: 'var(--mono-000000)', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--mono-27272a)', position: 'relative' }}>
                        <pre style={{ margin: 0, fontFamily: 'monospace', fontSize: '0.775rem', color: '#a3e635', lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{uploadCurlText}</pre>
                        <button onClick={() => copyCliCommand(uploadCurlText, 'upload_text')} className="btn btn-ghost" style={{ position: 'absolute', top: '0.5rem', right: '0.5rem', fontSize: '0.72rem', padding: '0.2rem 0.5rem', gap: '0.25rem' }}>
                          {cliCmdCopied === 'upload_text' ? <><Check size={11} color="#10b981" /> 已复制</> : <><Copy size={11} /> 复制</>}
                        </button>
                      </div>
                      <p style={{ fontSize: '0.72rem', color: '#6b7280', margin: '0.6rem 0 0', lineHeight: 1.4 }}>请将 <code style={{ color: 'var(--mono-d1d5db)' }}>yourfile.txt</code> 替换为本地路径。JSON 响应会包含新链接的 <code style={{ color: 'var(--mono-d1d5db)' }}>slug</code> 。</p>
                    </div>

                    <div style={{ background: 'rgba(96,165,250,0.06)', border: '1px solid rgba(96,165,250,0.2)', borderRadius: '10px', padding: '1rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                        <Upload size={15} color="#60a5fa" />
                        <label style={{ fontSize: '0.8rem', fontWeight: 700, color: '#60a5fa', margin: 0 }}>上传文件</label>
                      </div>
                      <div style={{ background: 'var(--mono-000000)', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--mono-27272a)', position: 'relative' }}>
                        <pre style={{ margin: 0, fontFamily: 'monospace', fontSize: '0.775rem', color: '#7dd3fc', lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{uploadCurlFile}</pre>
                        <button onClick={() => copyCliCommand(uploadCurlFile, 'upload_file')} className="btn btn-ghost" style={{ position: 'absolute', top: '0.5rem', right: '0.5rem', fontSize: '0.72rem', padding: '0.2rem 0.5rem', gap: '0.25rem' }}>
                          {cliCmdCopied === 'upload_file' ? <><Check size={11} color="#10b981" /> 已复制</> : <><Copy size={11} /> 复制</>}
                        </button>
                      </div>
                      <p style={{ fontSize: '0.72rem', color: '#6b7280', margin: '0.6rem 0 0', lineHeight: 1.4 }}>支持图片、PDF、压缩包等文件，最大 50 MB。</p>
                    </div>
                    <div style={{ display:'flex', alignItems:'center', gap:'0.4rem' }}>
                      <Sparkles size={12} color="var(--mono-71717a)" />
                      <p style={{ fontSize: '0.72rem', color: 'var(--mono-71717a)', margin:0, lineHeight: 1.4 }}>设置 <code style={{ color: 'var(--mono-d1d5db)' }}>ttl=permanent</code> 即可创建永久链接。</p>
                    </div>
                  </div>
                )}
              </div>

            </div>
          </div>,
          document.body
        )}

        {/* ── QR Code Modal ──────────────────────────────────────────────────── */}
        {showQrModal && createPortal(
          <div className="modal-backdrop" onClick={() => setShowQrModal(false)}>
            <div className="modal-card-qr card animate-fade-up" onClick={e => e.stopPropagation()}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', width: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <QrCode size={18} />
                  <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--mono-ffffff)' }}>扫码打开</h3>
                </div>
                <button onClick={() => setShowQrModal(false)} className="btn btn-ghost" aria-label="关闭" title="关闭" style={{ padding: '0.35rem 0.5rem', color: 'var(--mono-a1a1aa)' }}><X size={16} /></button>
              </div>
              <div style={{ background: '#fff', borderRadius: '12px', padding: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.25rem', boxShadow: '0 8px 30px rgba(0,0,0,0.5)', width: 'fit-content' }}>
                <Suspense fallback={<div style={{ width: 190, height: 190, background: 'var(--mono-f4f4f5)', borderRadius: 8 }} />}>
                  <QRCodeSVG
                    value={pageUrl}
                    size={190}
                    bgColor="#ffffff"
                    fgColor="#000000"
                    level="H"
                    includeMargin={false}
                    style={{ display: 'block' }}
                  />
                </Suspense>
              </div>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', wordBreak: 'break-all', lineHeight: 1.5, fontFamily: 'var(--font-mono)', margin: '0 0 1rem', textAlign: 'center', width: '100%' }}>{pageUrl}</p>
              <button
                onClick={() => copyCliCommand(pageUrl, 'qr_link')}
                className="btn btn-ghost"
                style={{ width: '100%', fontSize: '0.8125rem', padding: '0.65rem 1rem' }}
              >
                {cliCmdCopied === 'qr_link' ? <><Check size={14} color="#10b981" /> 链接已复制！</> : <><Copy size={14} /> 复制链接</>}
              </button>
            </div>
          </div>,
          document.body
        )}

        {/* ── Host LivePad Modal ───────────────────────────────────────────── */}
        {showHostLiveModal && createPortal(
          <div className="modal-backdrop" onClick={() => !hostLiveLoading && setShowHostLiveModal(false)}>
            <div
              className="card animate-fade-up"
              onClick={e => e.stopPropagation()}
              style={{ maxWidth: 480, width: 'min(480px, calc(100vw - 2rem))', maxHeight: 'calc(100dvh - 2rem)', overflowY: 'auto', boxSizing: 'border-box', padding: 'clamp(1rem, 4vw, 1.75rem)', border: '1px solid var(--mono-3f3f46)', background: 'var(--mono-0a0a0a)' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', minWidth: 0 }}>
                  <div style={{ width: 34, height: 34, flexShrink: 0, borderRadius: 8, background: 'var(--mono-18181b)', border: '1px solid var(--mono-27272a)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Zap size={18} color="var(--mono-ffffff)" />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: 'var(--mono-ffffff)' }}>开启协作板</h3>
                    <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>实时协作 /{slug}</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowHostLiveModal(false)}
                  disabled={hostLiveLoading}
                  className="btn btn-ghost"
                  style={{ padding: '0.35rem 0.5rem', color: 'var(--mono-a1a1aa)' }}
                >
                  <X size={16} />
                </button>
              </div>

              <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1.25rem', lineHeight: 1.5 }}>
                创建可实时同步文本、多人编辑和分享文件的工作区。
              </p>

              {contentIsEncrypted ? (
                /* Source Clip is Encrypted */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.25rem' }}>
                  <label
                    onClick={() => setHostLiveChoice('existing')}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.75rem',
                      padding: '0.75rem 1rem',
                      borderRadius: 8,
                      border: hostLiveChoice === 'existing' ? '1px solid var(--mono-ffffff)' : '1px solid var(--border)',
                      background: hostLiveChoice === 'existing' ? 'var(--mono-18181b)' : 'var(--mono-000000)',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="radio"
                      name="hostLiveChoice"
                      checked={hostLiveChoice === 'existing'}
                      onChange={() => setHostLiveChoice('existing')}
                      style={{ marginTop: 3 }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--mono-ffffff)' }}>沿用当前密码</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                        使用此分享的加密密码作为房间密码。
                      </div>
                    </div>
                  </label>

                  <label
                    onClick={() => setHostLiveChoice('new')}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.75rem',
                      padding: '0.75rem 1rem',
                      borderRadius: 8,
                      border: hostLiveChoice === 'new' ? '1px solid var(--mono-ffffff)' : '1px solid var(--border)',
                      background: hostLiveChoice === 'new' ? 'var(--mono-18181b)' : 'var(--mono-000000)',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="radio"
                      name="hostLiveChoice"
                      checked={hostLiveChoice === 'new'}
                      onChange={() => setHostLiveChoice('new')}
                      style={{ marginTop: 3 }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--mono-ffffff)' }}>设置新密码</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                        单独为协作板设置密码。
                      </div>
                    </div>
                  </label>

                  <label
                    onClick={() => setHostLiveChoice('none')}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.75rem',
                      padding: '0.75rem 1rem',
                      borderRadius: 8,
                      border: hostLiveChoice === 'none' ? '1px solid var(--mono-ffffff)' : '1px solid var(--border)',
                      background: hostLiveChoice === 'none' ? 'var(--mono-18181b)' : 'var(--mono-000000)',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="radio"
                      name="hostLiveChoice"
                      checked={hostLiveChoice === 'none'}
                      onChange={() => setHostLiveChoice('none')}
                      style={{ marginTop: 3 }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--mono-ffffff)' }}>公开（无密码）</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                        持有链接即可加入，无需密码。
                      </div>
                    </div>
                  </label>
                </div>
              ) : (
                /* Source Clip is Public */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginBottom: '1.25rem' }}>
                  <label
                    onClick={() => setHostLiveChoice('none')}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.75rem',
                      padding: '0.75rem 1rem',
                      borderRadius: 8,
                      border: hostLiveChoice === 'none' ? '1px solid var(--mono-ffffff)' : '1px solid var(--border)',
                      background: hostLiveChoice === 'none' ? 'var(--mono-18181b)' : 'var(--mono-000000)',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="radio"
                      name="hostLiveChoicePublic"
                      checked={hostLiveChoice === 'none'}
                      onChange={() => setHostLiveChoice('none')}
                      style={{ marginTop: 3 }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--mono-ffffff)' }}>公开协作板</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                        任何人都可以访问 /live/{slug}.
                      </div>
                    </div>
                  </label>

                  <label
                    onClick={() => setHostLiveChoice('pass')}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.75rem',
                      padding: '0.75rem 1rem',
                      borderRadius: 8,
                      border: hostLiveChoice === 'pass' ? '1px solid var(--mono-ffffff)' : '1px solid var(--border)',
                      background: hostLiveChoice === 'pass' ? 'var(--mono-18181b)' : 'var(--mono-000000)',
                      cursor: 'pointer'
                    }}
                  >
                    <input
                      type="radio"
                      name="hostLiveChoicePublic"
                      checked={hostLiveChoice === 'pass'}
                      onChange={() => setHostLiveChoice('pass')}
                      style={{ marginTop: 3 }}
                    />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--mono-ffffff)' }}>密码保护</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                        访客需输入密码才能进入和编辑。
                      </div>
                    </div>
                  </label>
                </div>
              )}

              {/* Password Input field if needed */}
              {(hostLiveChoice === 'new' || hostLiveChoice === 'pass') && (
                <div style={{ marginBottom: '1.25rem' }}>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                    协作板密码（至少 4 个字符）
                  </label>
                  <input
                    className="input"
                    type="password"
                    placeholder="输入密码…"
                    value={hostLivePassword}
                    onChange={e => { setHostLivePassword(e.target.value); setHostLiveError(null) }}
                    autoFocus
                  />
                </div>
              )}

              {/* Existing password prompt if user hasn't unlocked yet */}
              {contentIsEncrypted && hostLiveChoice === 'existing' && !decryptedContent && !decryptPassword && !sessionStorage.getItem('clip_decrypt_' + slug) && (
                <div style={{ marginBottom: '1.25rem' }}>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                    当前分享密码
                  </label>
                  <input
                    className="input"
                    type="password"
                    placeholder="输入当前分享密码…"
                    value={decryptPassword}
                    onChange={e => { setDecryptPassword(e.target.value); setHostLiveError(null) }}
                    autoFocus
                  />
                </div>
              )}

              {hostLiveNeedsCurrent && (
                <div style={{ marginBottom: '1.25rem' }}>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                    当前协作板密码
                  </label>
                  <input
                    className="input"
                    type="password"
                    placeholder="输入已有的房间密码…"
                    value={hostLiveCurrentPass}
                    onChange={e => { setHostLiveCurrentPass(e.target.value); setHostLiveError(null) }}
                    autoFocus
                  />
                </div>
              )}

              {hostLiveError && (
                <p style={{ margin: '0 0 1rem', fontSize: '0.8rem', color: '#ef4444', display: 'flex', alignItems: 'flex-start', gap: '0.4rem', lineHeight: 1.45 }}>
                  <AlertCircle size={14} />
                  <span>{hostLiveError}</span>
                </p>
              )}

              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <button
                  className="btn btn-ghost"
                  onClick={() => setShowHostLiveModal(false)}
                  disabled={hostLiveLoading}
                  style={{ flex: '1 1 120px' }}
                >
                  取消
                </button>
                <button
                  className="btn btn-primary"
                  onClick={handleLaunchLivePad}
                  disabled={hostLiveLoading}
                  style={{ gap: '0.5rem', fontWeight: 600, flex: '1 1 160px', justifyContent: 'center' }}
                >
                  {hostLiveLoading ? <div className="spinner" style={{ borderColor: 'var(--mono-000000)', borderTopColor: 'transparent' }} /> : <Zap size={15} />}
                  开启协作板
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* ── Clipboard Paste Prompt Modal ─────────────────────────────────── */}
        {pastedFiles && pastedFiles.length > 0 && createPortal(
          <div className="modal-backdrop" onClick={() => setPastedFiles(null)}>
            <div
              className="card animate-fade-up"
              onClick={e => e.stopPropagation()}
              style={{ maxWidth: 440, width: '92%', padding: '1.5rem', border: '1px solid var(--mono-3f3f46)', background: 'var(--mono-0a0a0a)' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <Upload size={18} color="var(--mono-ffffff)" />
                  <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: 'var(--mono-ffffff)' }}>已粘贴文件</h3>
                </div>
                <button
                  onClick={() => setPastedFiles(null)}
                  className="btn btn-ghost"
                  style={{ padding: '0.35rem 0.5rem', color: 'var(--mono-a1a1aa)' }}
                >
                  <X size={16} />
                </button>
              </div>

              <p style={{ fontSize: '0.825rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
                已从剪贴板粘贴 {pastedFiles.length} 个文件
              </p>

              <div style={{ maxHeight: 130, overflowY: 'auto', background: 'var(--mono-000000)', border: '1px solid var(--border)', borderRadius: 8, padding: '0.5rem 0.75rem', marginBottom: '1.25rem' }}>
                {pastedFiles.map((f, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.775rem', padding: '0.25rem 0', borderBottom: i < pastedFiles.length - 1 ? '1px solid var(--border)' : 'none' }}>
                    <span style={{ color: 'var(--mono-ffffff)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '70%' }}>
                      {f.name}
                    </span>
                    <span style={{ color: 'var(--text-dim)', fontSize: '0.7rem' }}>
                      {formatBytes(f.size)}
                    </span>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ background: 'var(--mono-121214)', border: '1px solid var(--border)', borderRadius: '8px', padding: '0.75rem' }}>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--mono-ffffff)', marginBottom: '0.35rem' }}>
                    直接添加到 /{slug}
                  </label>
                  <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', margin: '0 0 0.5rem' }}>
                    输入编辑码即可将文件添加到当前分享。
                  </p>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <input
                      type="password"
                      className="input"
                      placeholder="输入编辑码…"
                      value={attachEditCode}
                      onChange={e => { setAttachEditCode(e.target.value); setAttachError(null) }}
                      onKeyDown={e => e.key === 'Enter' && handleAttachPastedFiles()}
                      style={{ fontSize: '0.8rem', height: '36px' }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => handleAttachPastedFiles()}
                      disabled={attachingFiles || !attachEditCode}
                      style={{ padding: '0 0.85rem', fontSize: '0.785rem', height: '36px', flexShrink: 0 }}
                    >
                      {attachingFiles ? <div className="spinner" style={{ width: 12, height: 12 }} /> : '添加'}
                    </button>
                  </div>
                  {attachError && (
                    <p style={{ margin: '0.4rem 0 0', fontSize: '0.75rem', color: '#ef4444' }}>
                      {attachError}
                    </p>
                  )}
                </div>

                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    const isEnc = entry?.content ? isEncrypted(entry.content) : false
                    setHostLiveChoice(isEnc ? 'existing' : 'none')
                    setShowHostLiveModal(true)
                  }}
                  style={{ width: '100%', justifyContent: 'center', gap: '0.4rem', fontWeight: 600 }}
                >
                  <Zap size={14} /> 开启协作板并添加粘贴的文件{pastedFiles.length > 1 ? 's' : ''}
                </button>
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    navigate(`/${slug}/edit`)
                  }}
                  style={{ width: '100%', justifyContent: 'center', gap: '0.4rem' }}
                >
                  <Edit3 size={14} /> 打开完整编辑器
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

        {/* ── Content ────────────────────────────────────────────────────── */}
        <div className="card card-glow card-content">
          {contentIsEncrypted && !decryptedContent ? (
            <div style={{ textAlign: 'center', padding: '2.5rem 1rem' }}>
              <div style={{ width:60, height:60, borderRadius:'50%', background:'var(--mono-0a0a0a)', border:'1px solid var(--mono-3f3f46)', display:'inline-flex', alignItems:'center', justifyContent:'center', marginBottom:'1.25rem' }}>
                <Lock size={26} color="var(--mono-ffffff)" />
              </div>
              <h2 style={{ fontSize:'1.2rem', fontWeight:700, color:'var(--mono-ffffff)', marginBottom:'0.5rem' }}>页面受密码保护</h2>
              <p style={{ fontSize:'0.875rem', color:'var(--text-muted)', marginBottom:'1.5rem', lineHeight:1.6 }}>输入查看密码以解密内容。<br/>解密过程完全在本地浏览器中完成。</p>
              <div style={{ display:'flex', gap:'0.6rem', maxWidth:'360px', margin:'0 auto' }}>
                <input
                  className="input"
                  type="password"
                  placeholder="输入密码…"
                  value={decryptPassword}
                  onChange={e => { setDecryptPassword(e.target.value); setDecryptError(false) }}
                  onKeyDown={e => e.key === 'Enter' && handleDecrypt()}
                  style={{ flex:1 }}
                  autoFocus
                />
                <button
                  className="btn btn-primary"
                  onClick={handleDecrypt}
                  disabled={decrypting}
                  aria-label="解锁"
                  title="解锁"
                  style={{ flexShrink:0, padding:'0 1.25rem' }}
                >
                  {decrypting ? <div className="spinner" /> : <Unlock size={15} />}
                </button>
              </div>
              {decryptError && (
                <p style={{ marginTop:'0.75rem', fontSize:'0.8125rem', color:'var(--text-muted)', display:'flex', alignItems:'center', gap:'0.4rem' }}>
                  <AlertCircle size={14} style={{ color: 'var(--mono-ffffff)' }} />
                  <span>密码错误，请重试。</span>
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Text content section */}
              {hasActualText && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', paddingBottom: '0.75rem', borderBottom: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                      <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-muted)' }}>文本内容</span>
                      {decryptedContent && (
                        <span style={{ display:'inline-flex', alignItems:'center', gap:'0.3rem', color:'#4ade80', fontSize:'0.72rem', fontWeight:700 }}><Unlock size={10} /> 已解密</span>
                      )}
                    </div>
                    <button onClick={copyTextContent} className="btn btn-ghost" style={{ fontSize: '0.785rem', padding: '0.35rem 0.75rem', gap: '0.35rem' }}>
                      {textCopied ? <><Check size={13} color="#10b981" /> 已复制</> : <><Copy size={13} /> 复制文本</>}
                    </button>
                  </div>
                  <Suspense fallback={<pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: 'var(--text-primary)', fontFamily: 'var(--font-mono)', fontSize: '0.875rem', lineHeight: 1.7 }}>{displayContent}</pre>}>
                    <MarkdownRenderer content={displayContent ?? ''} />
                  </Suspense>
                </div>
              )}

              {/* File card section */}
              {(entry.hasFile || entry.fileName) && (
                <div style={{ marginTop: hasActualText ? '2rem' : 0, paddingTop: hasActualText ? '2rem' : 0, borderTop: hasActualText ? '1px solid var(--border)' : 'none' }}>
                  <FileCard entry={entry} slug={slug!} />
                </div>
              )}

              {/* Files kept in the file bucket */}
              {(entry.bundles ?? []).some((b) => b.expiresAt > Date.now()) && (
                <div style={{ marginTop: hasActualText || entry.hasFile ? '2rem' : 0, paddingTop: hasActualText || entry.hasFile ? '2rem' : 0, borderTop: hasActualText || entry.hasFile ? '1px solid var(--border)' : 'none' }}>
                  <BundleFilesCard entry={entry} />
                </div>
              )}

              {/* Expired file notice if temporary file retention period passed */}
              {!hasActualText && !entry.hasFile && !entry.fileName && !(entry.bundles ?? []).some((b) => b.expiresAt > Date.now()) && (
                <div style={{ textAlign: 'center', padding: '2.5rem 1rem' }}>
                  <Clock size={32} style={{ color: 'var(--text-dim)', marginBottom: '0.85rem' }} />
                  <h3 style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--mono-ffffff)', marginBottom: '0.4rem' }}>附件已过期</h3>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', maxWidth: '420px', margin: '0 auto', lineHeight: 1.6 }}>
                    文件上传后保留 2 小时，此分享中的附件已过期。
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* ── Metadata Footer ────────────────────────────────── */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:'0.75rem', marginTop:'1.75rem', flexWrap:'wrap', fontSize:'0.8125rem', color:'var(--text-muted)' }}>
          <span><strong style={{ color:'var(--mono-ffffff)' }}>发布于</strong> {formatLocalDate(entry.createdAt)}</span>
          {entry.updatedAt && (
            <>
              <span style={{ color:'var(--text-dim)' }}>·</span>
              <span><strong style={{ color:'var(--mono-ffffff)' }}>编辑于</strong> {formatLocalDate(entry.updatedAt)}</span>
            </>
          )}
          <span style={{ color:'var(--text-dim)' }}>·</span>
          <span><strong style={{ color:'var(--mono-ffffff)' }}>浏览量</strong> {entry.views ?? 1}</span>
          {(entry.hasFile || entry.fileName) && (
            <>
              <span style={{ color:'var(--text-dim)' }}>·</span>
              <span style={{ display:'inline-flex', alignItems:'center', gap:'0.35rem' }}>
                <strong style={{ color:'var(--mono-ffffff)' }}>文件过期时间</strong> <Countdown expiresAt={entry.fileExpiresAt ?? entry.expiresAt} />
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function FileCard({ entry, slug }: { entry: PublicEntry; slug: string }) {
  const [layout, setLayout] = useState<'list' | 'grid' | 'tiles'>(() => {
    return (localStorage.getItem('clip_file_layout') as 'list' | 'grid' | 'tiles') || 'list'
  })

  const [previewFile, setPreviewFile] = useState<PreviewFileItem | null>(null)
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const [previewLoadingIndex, setPreviewLoadingIndex] = useState<number | null>(null)

  const changeLayout = (mode: 'list' | 'grid' | 'tiles') => {
    setLayout(mode)
    localStorage.setItem('clip_file_layout', mode)
  }

  const filesList = entry.files && entry.files.length > 0
    ? entry.files
    : [{ id: undefined, fileName: entry.fileName ?? 'file', fileMime: entry.fileMime ?? '', fileSize: entry.fileSize ?? 0 }]

  const fileExpiresAt = entry.fileExpiresAt ?? entry.expiresAt

  const totalSize = filesList.reduce((acc, f) => acc + (f.fileSize || 0), 0)
  const maxStorage = 50 * 1024 * 1024
  const usedPercent = Math.min(100, (totalSize / maxStorage) * 100)

  const getIcon = (mime: string, size = 32) => {
    if (mime.startsWith('image/'))  return <ImageIcon size={size} color="#38bdf8" />
    if (mime.startsWith('video/'))  return <Film size={size} color="#ec4899" />
    if (mime.startsWith('audio/'))  return <Music size={size} color="#f59e0b" />
    if (mime.includes('zip') || mime.includes('tar') || mime.includes('rar')) return <FileArchive size={size} color="#10b981" />
    if (mime === 'application/pdf') return <FileText size={size} color="#ef4444" />
    return <FileIcon size={size} color="var(--mono-ffffff)" />
  }

  const handleDownloadFile = async (item: { id?: string; fileName: string }) => {
    const sessionPass = sessionStorage.getItem('clip_decrypt_' + slug) || ''
    const downloadLink = fileUrl(slug, item.id)
    if (!sessionPass) {
      const a = document.createElement('a')
      a.href = downloadLink
      a.download = item.fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      return
    }

    try {
      const res = await fetch(downloadLink)
      if (!res.ok) throw new Error('获取失败')
      const buf = await res.arrayBuffer()
      if (isEncryptedFileBuffer(buf)) {
        const dec = await decryptFileBuffer(buf, sessionPass)
        if (dec) {
          const blobUrl = URL.createObjectURL(dec.blob)
          const a = document.createElement('a')
          a.href = blobUrl
          a.download = dec.fileName
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
          return
        }
      }
      const blob = new Blob([buf])
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = item.fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
    } catch {
      const a = document.createElement('a')
      a.href = downloadLink
      a.download = item.fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    }
  }

  const handleOpenPreview = async (idx: number) => {
    const item = filesList[idx]
    if (!item) return
    setPreviewIndex(idx)
    setPreviewLoadingIndex(idx)

    const sessionPass = sessionStorage.getItem('clip_decrypt_' + slug) || ''
    const downloadLink = fileUrl(slug, item.id)

    try {
      if (sessionPass) {
        const res = await fetch(downloadLink)
        if (res.ok) {
          const buf = await res.arrayBuffer()
          if (isEncryptedFileBuffer(buf)) {
            const dec = await decryptFileBuffer(buf, sessionPass)
            if (dec) {
              const blobUrl = URL.createObjectURL(dec.blob)
              setPreviewFile({
                id: item.id,
                name: dec.fileName,
                mime: dec.fileMime,
                size: dec.blob.size,
                url: blobUrl,
                blob: dec.blob,
              })
              return
            }
          }
          const blob = new Blob([buf], { type: item.fileMime || 'application/octet-stream' })
          const blobUrl = URL.createObjectURL(blob)
          setPreviewFile({
            id: item.id,
            name: item.fileName,
            mime: item.fileMime,
            size: item.fileSize,
            url: blobUrl,
            blob,
          })
          return
        }
      }
    } catch (err) {
      console.error('准备预览失败', err)
    } finally {
      setPreviewLoadingIndex(null)
    }

    setPreviewFile({
      id: item.id,
      name: item.fileName,
      mime: item.fileMime,
      size: item.fileSize,
      url: downloadLink,
    })
  }

  const handleDownloadAll = () => {
    filesList.forEach((file, idx) => {
      setTimeout(() => {
        handleDownloadFile(file)
      }, idx * 350)
    })
  }

  return (
    <div style={{ display:'flex', flexDirection:'column', gap:'1.25rem' }}>
      {/* Attached Files Header & Controls */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div>
          <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--mono-ffffff)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            已添加文件（{filesList.length})
          </div>
          {/* Storage Tracker Text */}
          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <HardDrive size={12} color="var(--mono-a1a1aa)" />
            <span>{formatBytes(totalSize)} / 50.0 MB 已使用（{usedPercent.toFixed(1)}%)</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          {/* Layout Mode Switcher */}
          <div style={{ display: 'flex', gap: '2px', background: 'var(--mono-000000)', padding: '3px', borderRadius: '8px', border: '1px solid var(--border)' }}>
            <button
              onClick={() => changeLayout('list')}
              className="btn btn-ghost"
              style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', background: layout === 'list' ? 'var(--mono-3f3f46)' : 'transparent' }}
              title="列表视图"
            >
              <LayoutList size={15} color={layout === 'list' ? 'var(--mono-ffffff)' : 'var(--mono-a1a1aa)'} />
            </button>
            <button
              onClick={() => changeLayout('grid')}
              className="btn btn-ghost"
              style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', background: layout === 'grid' ? 'var(--mono-3f3f46)' : 'transparent' }}
              title="网格视图"
            >
              <LayoutGrid size={15} color={layout === 'grid' ? 'var(--mono-ffffff)' : 'var(--mono-a1a1aa)'} />
            </button>
            <button
              onClick={() => changeLayout('tiles')}
              className="btn btn-ghost"
              style={{ padding: '0.35rem 0.5rem', borderRadius: '6px', background: layout === 'tiles' ? 'var(--mono-3f3f46)' : 'transparent' }}
              title="平铺视图"
            >
              <Grid size={15} color={layout === 'tiles' ? 'var(--mono-ffffff)' : 'var(--mono-a1a1aa)'} />
            </button>
          </div>

          <button
            onClick={handleDownloadAll}
            className="btn btn-primary"
            style={{ fontSize: '0.8125rem', padding: '0.45rem 0.9rem', gap: '0.4rem' }}
          >
            <Download size={14} /> 全部下载（{filesList.length})
          </button>
        </div>
      </div>

      {/* Storage Usage Progress Bar */}
      <div style={{ width: '100%', height: '6px', background: 'var(--mono-18181b)', borderRadius: '3px', overflow: 'hidden', border: '1px solid var(--mono-27272a)' }}>
        <div
          style={{
            height: '100%',
            width: `${usedPercent}%`,
            background: usedPercent > 90 ? '#ef4444' : usedPercent > 75 ? 'var(--mono-71717a)' : 'linear-gradient(90deg, #3b82f6, #60a5fa)',
            borderRadius: '3px',
            transition: 'width 300ms ease',
          }}
        />
      </div>

      {/* ── 1. LIST VIEW ───────────────────────────────────────────── */}
      {layout === 'list' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          {filesList.map((item, i) => {
            const ext = (item.fileName ?? '').split('.').pop()?.toUpperCase() ?? '文件'
            const isLoadingThis = previewLoadingIndex === i

            return (
              <div
                key={item.id ?? i}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '1.25rem',
                  flexWrap: 'wrap',
                  padding: '0.9rem 1.25rem',
                  background: 'var(--mono-09090c)',
                  border: '1px solid var(--border)',
                  borderRadius: '12px',
                  transition: 'border-color 150ms ease, background 150ms ease',
                }}
                className="file-list-row"
              >
                <div
                  onClick={() => handleOpenPreview(i)}
                  style={{
                    background: 'var(--mono-121216)',
                    border: '1px solid var(--border)',
                    padding: '0.75rem',
                    borderRadius: '10px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    cursor: 'pointer',
                  }}
                  title="点击预览"
                >
                  {getIcon(item.fileMime)}
                </div>

                <div
                  onClick={() => handleOpenPreview(i)}
                  style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                  title="点击预览"
                >
                  <p style={{ fontWeight: 600, fontSize: '1rem', color: 'var(--mono-ffffff)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: 0 }}>
                    {item.fileName}
                  </p>
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.8125rem', marginTop: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', margin: 0 }}>
                    <span>{ext} · {formatBytes(item.fileSize)}</span>
                    <span style={{ color: 'var(--text-dim)' }}>·</span>
                    <span style={{ color: '#f87171', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                      自动删除倒计时 <Countdown expiresAt={fileExpiresAt} />
                    </span>
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={() => handleOpenPreview(i)}
                    disabled={isLoadingThis}
                    className="btn btn-secondary"
                    style={{ gap: '0.4rem', padding: '0.45rem 0.85rem', fontSize: '0.8rem' }}
                    title="预览文件"
                    aria-label="预览文件"
                  >
                    {isLoadingThis ? <div className="spinner" style={{ width: 14, height: 14 }} /> : <Eye size={14} />}
                    预览
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadFile(item)}
                    className="btn btn-ghost"
                    style={{ gap: '0.4rem', padding: '0.45rem 0.85rem', fontSize: '0.8rem' }}
                    title="下载文件"
                  >
                    <Download size={14} /> 下载
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── 2. GRID / CARDS VIEW ───────────────────────────────────────────── */}
      {layout === 'grid' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '1rem' }}>
          {filesList.map((item, i) => {
            const ext = (item.fileName ?? '').split('.').pop()?.toUpperCase() ?? '文件'
            const isLoadingThis = previewLoadingIndex === i

            return (
              <div
                key={item.id ?? i}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: '1.25rem',
                  background: 'var(--mono-09090c)',
                  border: '1px solid var(--border)',
                  borderRadius: '12px',
                  gap: '1rem',
                  textAlign: 'center',
                  alignItems: 'center',
                  transition: 'border-color 150ms ease, transform 150ms ease',
                }}
              >
                <div
                  onClick={() => handleOpenPreview(i)}
                  style={{
                    background: 'var(--mono-121216)',
                    border: '1px solid var(--border)',
                    padding: '1rem',
                    borderRadius: '12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '64px',
                    height: '64px',
                    cursor: 'pointer',
                  }}
                  title="点击预览"
                >
                  {getIcon(item.fileMime, 36)}
                </div>

                <div
                  onClick={() => handleOpenPreview(i)}
                  style={{ width: '100%', minWidth: 0, cursor: 'pointer' }}
                  title="点击预览"
                >
                  <p style={{ fontWeight: 600, fontSize: '0.95rem', color: 'var(--mono-ffffff)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: 0 }} title={item.fileName}>
                    {item.fileName}
                  </p>
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.785rem', marginTop: '0.35rem', margin: 0 }}>
                    {ext} · {formatBytes(item.fileSize)}
                  </p>
                  <p style={{ color: '#f87171', fontSize: '0.75rem', marginTop: '0.2rem', margin: 0 }}>
                    <Countdown expiresAt={fileExpiresAt} />
                  </p>
                </div>

                <div style={{ display: 'flex', gap: '0.4rem', width: '100%' }}>
                  <button
                    type="button"
                    onClick={() => handleOpenPreview(i)}
                    disabled={isLoadingThis}
                    className="btn btn-secondary"
                    style={{ flex: 1, justifyContent: 'center', gap: '0.35rem', padding: '0.45rem 0.6rem', fontSize: '0.775rem' }}
                    title="预览文件"
                    aria-label="预览文件"
                  >
                    {isLoadingThis ? <div className="spinner" style={{ width: 12, height: 12 }} /> : <Eye size={13} />} 预览
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDownloadFile(item)}
                    className="btn btn-ghost"
                    style={{ flex: 1, justifyContent: 'center', gap: '0.35rem', padding: '0.45rem 0.6rem', fontSize: '0.775rem' }}
                    title="下载文件"
                  >
                    <Download size={13} /> 下载
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── 3. TILES / COMPACT ICONS VIEW ───────────────────────────────────────────── */}
      {layout === 'tiles' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '0.75rem' }}>
          {filesList.map((item, i) => {
            const isLoadingThis = previewLoadingIndex === i

            return (
              <div
                key={item.id ?? i}
                onClick={() => handleOpenPreview(i)}
                style={{
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                  padding: '1rem 0.75rem',
                  background: 'var(--mono-09090c)',
                  border: '1px solid var(--border)',
                  borderRadius: '10px',
                  gap: '0.6rem',
                  transition: 'border-color 150ms ease, background 150ms ease',
                }}
                className="tile-card"
                title="点击预览"
              >
                <div style={{ background: 'var(--mono-121216)', border: '1px solid var(--border)', padding: '0.6rem', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {getIcon(item.fileMime, 26)}
                </div>
                <div style={{ width: '100%', minWidth: 0 }}>
                  <p style={{ fontWeight: 600, fontSize: '0.85rem', color: 'var(--mono-ffffff)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', margin: 0 }} title={item.fileName}>
                    {item.fileName}
                  </p>
                  <p style={{ color: 'var(--text-muted)', fontSize: '0.725rem', marginTop: '2px', margin: 0 }}>
                    {formatBytes(item.fileSize)}
                  </p>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '2px' }}>
                  <span style={{ fontSize: '0.725rem', color: '#38bdf8', display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                    {isLoadingThis ? <div className="spinner" style={{ width: 10, height: 10 }} /> : <Eye size={12} />} 查看
                  </span>
                  <span style={{ color: 'var(--text-dim)', fontSize: '0.65rem' }}>·</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDownloadFile(item)
                    }}
                    className="btn btn-ghost"
                    style={{ padding: '0.1rem 0.3rem', fontSize: '0.725rem', color: 'var(--mono-a1a1aa)' }}
                    title="下载文件"
                  >
                    <Download size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── High-Quality File Preview Modal ─────────────────────────────── */}
      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          onClose={() => {
            if (previewFile.blob) URL.revokeObjectURL(previewFile.url)
            setPreviewFile(null)
            setPreviewIndex(null)
          }}
          onDownload={(f) => {
            const itemToDownload = filesList[previewIndex ?? 0] || { id: f.id, fileName: f.name }
            handleDownloadFile(itemToDownload)
          }}
          hasPrev={previewIndex !== null && previewIndex > 0}
          hasNext={previewIndex !== null && previewIndex < filesList.length - 1}
          onNavigatePrev={() => {
            if (previewIndex !== null && previewIndex > 0) handleOpenPreview(previewIndex - 1)
          }}
          onNavigateNext={() => {
            if (previewIndex !== null && previewIndex < filesList.length - 1) handleOpenPreview(previewIndex + 1)
          }}
        />
      )}
    </div>
  )
}






function LoadingScreen() {
  return (
    <div className="page-wrapper">
      <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:'1rem' }}>
        <div className="spinner" style={{ width:32, height:32, borderWidth:3 }} />
        <p style={{ color:'var(--text-muted)', fontSize:'0.9rem' }}>正在加载…</p>
      </div>
    </div>
  )
}
