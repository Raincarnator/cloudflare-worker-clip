import { useState, useEffect, useLayoutEffect, useRef, useCallback, lazy, Suspense } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import {
  Zap, ArrowLeft, ArrowRight, Copy, Check, QrCode, Upload, Download, Trash2,
  File as FileIcon, FileText, Image as ImageIcon, Film, Music, FileArchive,
  Eye, X, Lock, Unlock, AlertCircle, Folder,
  FolderPlus, Code, Play, Clock
} from 'lucide-react'
import { useLiveSocket } from '../lib/useLiveSocket'
import { loadMyName } from '../lib/cuteNames'
import { copyToClipboard } from '../lib/clipboard'
import { mapPos, type Op } from '../lib/ot'
import { CursorBar, RemoteCursorsOverlay } from '../components/LiveCursors'
import {
  liveFileDownloadUrl,
  fetchLiveFile,
  uploadLiveFile,
  deleteLiveFile,
  batchDeleteLiveFiles,
  liveZipDownloadUrl,
  createEntryWithProgress,
  updateEntryWithProgress,
  getUniqueLiveSlug,
  formatBytes,
  setLiveSecurity,
  getLiveState,
} from '../lib/api'
import { extractFilesFromDataTransfer, normalizeFileInputFiles } from '../lib/fileDrop'
import {
  isImageFile,
  isVideoFile,
  isAudioFile,
  isPdfFile,
  isTextOrCodeFile,
  isArchiveFile,
  getFileTypeBadge,
  getMimeType
} from '../lib/fileTypes'
import { encryptContent, encryptFile, decryptFileBuffer, isEncryptedFileBuffer, generateSalt, computeAuthHash } from '../lib/crypto'
import { readLiveFiles, replaceLiveFiles, zipLivePad } from '../lib/livePadFiles'
import Logo from '../components/Logo'
import QuoteWidget from '../components/QuoteWidget'
import { useSeo } from '../lib/useSeo'
import { trackEvent } from '../lib/analytics'
import FilePreviewModal, { type PreviewFileItem } from '../components/FilePreviewModal'

const QRCodeSVG = lazy(() =>
  import('qrcode.react').then(m => ({ default: m.QRCodeSVG }))
)

function LiveImageThumbnail({
  slug,
  file,
  isProtected,
  isAuthenticated,
  getP2PBlob,
  onClick,
}: {
  slug: string
  file: { id: string; fileName: string; fileMime: string }
  isProtected?: boolean
  isAuthenticated?: boolean
  getP2PBlob: (id: string) => Blob | undefined
  onClick: () => void
}) {
  const [src, setSrc] = useState<string | undefined>(() => {
    const p2p = getP2PBlob(file.id)
    if (p2p) return URL.createObjectURL(p2p)
    // A locked pad's picture has to be fetched and decrypted first (below)
    return isProtected ? undefined : liveFileDownloadUrl(slug, file.id, file.fileMime, file.fileName)
  })

  useEffect(() => {
    let active = true
    let blobUrlToRevoke: string | null = null

    const resolve = async () => {
      const p2p = getP2PBlob(file.id)
      const livePass = sessionStorage.getItem('clip_live_pass_' + slug)
      if (p2p) {
        const buf = await p2p.arrayBuffer()
        if (isEncryptedFileBuffer(buf) && livePass) {
          const dec = await decryptFileBuffer(buf, livePass)
          if (dec && active) {
            const u = URL.createObjectURL(dec.blob)
            blobUrlToRevoke = u
            setSrc(u)
            return
          }
        }
        if (active) {
          const u = URL.createObjectURL(p2p)
          blobUrlToRevoke = u
          setSrc(u)
          return
        }
      }

      try {
        const res = await fetchLiveFile(slug, file)
        if (!res.ok) return
        const buf = await res.arrayBuffer()
        if (isEncryptedFileBuffer(buf) && livePass) {
          const dec = await decryptFileBuffer(buf, livePass)
          if (dec && active) {
            const u = URL.createObjectURL(dec.blob)
            blobUrlToRevoke = u
            setSrc(u)
            return
          }
        } else if (active) {
          const blob = new Blob([buf], { type: file.fileMime || 'application/octet-stream' })
          const u = URL.createObjectURL(blob)
          blobUrlToRevoke = u
          setSrc(u)
        }
      } catch {
        // ignore: a failed optional step should not block the page
      }
    }

    resolve()
    return () => {
      active = false
      if (blobUrlToRevoke) URL.revokeObjectURL(blobUrlToRevoke)
    }
  // The list is rebuilt on every update; only a different file needs loading again
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id, file.fileName, file.fileMime, slug, getP2PBlob, isProtected, isAuthenticated])

  return (
    <div
      onClick={onClick}
      style={{
        height: '110px',
        background: 'var(--mono-000000)',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        overflow: 'hidden',
      }}
      title="点击查看图片"
    >
      <img
        src={src}
        alt={file.fileName}
        loading="lazy"
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transition: 'transform 200ms ease',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(0,0,0,0.3)',
          opacity: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          transition: 'opacity 150ms ease',
        }}
        onMouseEnter={e => (e.currentTarget.style.opacity = '1')}
        onMouseLeave={e => (e.currentTarget.style.opacity = '0')}
      >
        <Eye size={20} style={{ color: 'var(--mono-ffffff)' }} />
      </div>
    </div>
  )
}

export default function LivePage() {
  const { slug: rawSlug } = useParams<{ slug: string }>()
  const navigate = useNavigate()

  // Redirect /live to a unique server-reserved room slug
  const slug = rawSlug || ''
  useEffect(() => {
    if (!rawSlug) {
      getUniqueLiveSlug().then(unique => {
        navigate(`/live/${unique}`, { replace: true })
      })
    } else {
      trackEvent('live_pad_joined', { room: rawSlug })
    }
  }, [rawSlug, navigate])

  useSeo({
    title: slug ? `协作板 /${slug} - 实时同步文本和文件 | Clip` : '实时协作板 - Clip',
    description: '多人实时编辑文本、同步文件，手机扫码即可加入。',
    // Every room is the same tool: point them all at the landing page rather than indexing each room
    canonicalUrl: 'https://cloudflare-worker-clip.225320299.workers.dev/live',
  })

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const cursorRef = useRef<{ start: number; end: number } | null>(null)
  // Our display name never changes once picked; every pad shows everyone's cursor
  const [myName] = useState(loadMyName)

  // Remote changes go straight into the textarea, in the same tick they arrive. React would only
  // catch up on its next render, and a keystroke before that would be based on stale text.
  // The caret rides along with the edit so it stays on the same words.
  const syncEditor = useCallback((next: string, op?: Op) => {
    const el = textareaRef.current
    if (!el || el.value === next) return
    let start = el.selectionStart
    let end = el.selectionEnd
    if (op) {
      start = mapPos(start, op)
      end = mapPos(end, op)
    }
    start = Math.min(start, next.length)
    end = Math.min(end, next.length)
    el.value = next
    if (document.activeElement === el) {
      try {
        el.setSelectionRange(start, end)
      } catch {
        // some browsers throw while the element is not rendered
      }
    }
    cursorRef.current = { start, end }
  }, [])

  const {
    status,
    roomClosedMessage,
    text,
    files,
    peers,
    cursorStore,
    sendCursor,
    remoteUpdateTrigger,
    sendText,
    addLocalFile,
    removeLocalFile,
    removeLocalFiles,
    isProtected,
    setIsProtected,
    isAuthenticated,
    setIsAuthenticated,
    isProtectionChecked,
    authError,
    authenticate,
    expectPassword,
    isP2PActive,
    p2pPeerCount,
    sendP2PFile,
    getP2PBlob,
    setLocalP2PBlob,
  } = useLiveSocket(slug, { syncEditor, name: myName })

  const [enterPass, setEnterPass] = useState('')
  const [isAuthenticating, setIsAuthenticating] = useState(false)
  const [showSecurityModal, setShowSecurityModal] = useState(false)
  const [newRoomPassword, setNewRoomPassword] = useState('')
  const [securityLoading, setSecurityLoading] = useState(false)
  const [securityError, setSecurityError] = useState<string | null>(null)
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([])
  const [isBatchDeleting, setIsBatchDeleting] = useState(false)

  const [copiedLink, setCopiedLink] = useState(false)
  const [showQrModal, setShowQrModal] = useState(false)
  const [showSaveModal, setShowSaveModal] = useState(false)
  const [previewFile, setPreviewFile] = useState<PreviewFileItem | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [uploadingFiles, setUploadingFiles] = useState<{ id: string; name: string; pct: number }[]>([])

  const [showFilesPanel, setShowFilesPanel] = useState(true)
  const [mobileTab, setMobileTab] = useState<'editor' | 'files'>('editor')
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' ? window.innerWidth < 768 : false)

  // In-app notifications/toasts (replaces browser alerts)
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'info' | 'success' } | null>(null)
  const showToast = useCallback((message: string, type: 'error' | 'info' | 'success' = 'info') => {
    setToast({ message, type })
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toast])

  // Track window resize for responsive layout
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768)
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  // "Save as Clip" form states
  const [saveEditCode, setSaveEditCode] = useState(() => {
    // Cryptographically secure random edit code — never Math.random
    const bytes = crypto.getRandomValues(new Uint8Array(6))
    return Array.from(bytes).map(b => b.toString(36)).join('').slice(0, 8)
  })
  const [saveTtl, setSaveTtl] = useState('21600')
  const [savePassword, setSavePassword] = useState(() => {
    return (typeof window !== 'undefined' && slug ? sessionStorage.getItem('clip_live_pass_' + slug) : null) || ''
  })
  const [saveSlugChoice, setSaveSlugChoice] = useState<'room' | 'custom' | 'random'>('room')
  const [saveCustomSlug, setSaveCustomSlug] = useState('')
  const [saveSaving, setSaveSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const dragCounterRef = useRef(0)

  const cursorSendTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (cursorSendTimer.current) clearTimeout(cursorSendTimer.current)
  }, [])

  // Track cursor position to prevent cursor jump on remote incoming changes,
  // and share it with others (batched so fast typing does not flood the socket)
  const handleCursorTrack = useCallback(() => {
    const el = textareaRef.current
    if (!el) return
    cursorRef.current = { start: el.selectionStart, end: el.selectionEnd }
    if (cursorSendTimer.current) return
    cursorSendTimer.current = setTimeout(() => {
      cursorSendTimer.current = null
      const t = textareaRef.current
      if (t) sendCursor(t.selectionStart, t.selectionEnd)
    }, 60)
  }, [sendCursor])

  // Restore cursor position after remote incoming text changes
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el || document.activeElement !== el || !cursorRef.current) return
    const { start, end } = cursorRef.current
    try {
      el.setSelectionRange(Math.min(start, el.value.length), Math.min(end, el.value.length))
    } catch {
      // some browsers throw while the element is not rendered
    }
  }, [remoteUpdateTrigger])

  // Local text typing with fast debounce for real-time propagation
  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    handleCursorTrack()
    sendText(e.target.value)
  }

  // Copy link
  const copyLiveLink = async () => {
    if (!(await copyToClipboard(window.location.href))) {
      showToast('自动复制失败，请从地址栏复制链接。', 'error')
      return
    }
    setCopiedLink(true)
    showToast('协作板链接已复制！', 'success')
    setTimeout(() => setCopiedLink(false), 2000)
  }

  // Handle uploading files to this Live Pad (with concurrency and folder path support)
  const handleUpload = useCallback(async (fileList: FileList | File[]) => {
    if (!slug) return
    if (isProtected && !isAuthenticated) {
      showToast('请先解锁房间再上传文件。', 'error')
      return
    }
    const queue = normalizeFileInputFiles(fileList)
    if (queue.length === 0) return

    const validFiles: File[] = []
    for (const f of queue) {
      if (f.size > 25 * 1024 * 1024) {
        showToast(`"${f.name}" 超过 25 MB 限制。`, 'error')
      } else {
        validFiles.push(f)
      }
    }

    if (validFiles.length === 0) return

    if (validFiles.length > 1) {
      showToast(`正在上传 ${validFiles.length} 个文件…`, 'info')
    }

    // Upload with concurrency pool (up to 3 files concurrently)
    const CONCURRENCY = 3
    let index = 0
    let successCount = 0
    const failedNames: string[] = []

    const uploadWorker = async () => {
      while (index < validFiles.length) {
        const i = index++
        const f = validFiles[i]
        const tempId = `temp_${Date.now()}_${Math.random()}`
        setUploadingFiles(prev => [...prev, { id: tempId, name: f.name, pct: 0 }])

        try {
          const livePass = isProtected ? (sessionStorage.getItem('clip_live_pass_' + slug) || '') : ''
          let fileToUpload = f
          if (isProtected && livePass && livePass.length >= 4) {
            fileToUpload = await encryptFile(f, livePass)
          }

          const uploaded = await uploadLiveFile(slug, fileToUpload, (pct) => {
            setUploadingFiles(prev =>
              prev.map(item => item.id === tempId ? { ...item, pct } : item)
            )
          })
          addLocalFile(uploaded)
          setLocalP2PBlob(uploaded.id, fileToUpload)

          if (isP2PActive) {
            sendP2PFile(uploaded, fileToUpload).catch(() => {})
          }

          successCount++
          if (validFiles.length === 1) {
            showToast(`已上传 ${f.name}`, 'success')
          }
        } catch (err) {
          console.error('上传失败', err)
          failedNames.push(f.name)
        } finally {
          setUploadingFiles(prev => prev.filter(item => item.id !== tempId))
        }
      }
    }

    const workers = Array.from({ length: Math.min(CONCURRENCY, validFiles.length) }, () => uploadWorker())
    await Promise.all(workers)

    if (validFiles.length > 1) {
      if (failedNames.length === 0) {
        showToast(`已上传 ${successCount} 个文件`, 'success')
      } else if (successCount > 0) {
        showToast(`已上传 ${successCount} 个文件（${failedNames.length} 个失败）`, 'info')
      } else {
        showToast(`${failedNames.length} 个文件上传失败。`, 'error')
      }
    } else if (failedNames.length > 0) {
      showToast(`${failedNames[0]} 上传失败，请重试。`, 'error')
    }
  }, [slug, addLocalFile, showToast, isProtected, isAuthenticated, isP2PActive, sendP2PFile, setLocalP2PBlob])

  // Drag & drop listener across the entire window
  useEffect(() => {
    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault()
      dragCounterRef.current++
      if (e.dataTransfer?.types?.includes('文件')) {
        setIsDragging(true)
      }
    }

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault()
      dragCounterRef.current--
      if (dragCounterRef.current <= 0) {
        setIsDragging(false)
        dragCounterRef.current = 0
      }
    }

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault()
    }

    const handleDrop = async (e: DragEvent) => {
      e.preventDefault()
      dragCounterRef.current = 0
      setIsDragging(false)
      if (e.dataTransfer) {
        const extracted = await extractFilesFromDataTransfer(e.dataTransfer)
        if (extracted.length > 0) {
          handleUpload(extracted)
        } else if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
          showToast('拖入的文件夹为空。', 'info')
        }
      }
    }

    window.addEventListener('dragenter', handleDragEnter)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('drop', handleDrop)

    return () => {
      window.removeEventListener('dragenter', handleDragEnter)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('drop', handleDrop)
    }
  }, [handleUpload, showToast, isProtected, isAuthenticated, isMobile])

  // Clipboard paste listener: paste images or files directly from clipboard (Ctrl+V / Cmd+V)
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      if (!e.clipboardData) return
      const items = Array.from(e.clipboardData.items || [])
      const fileItems = items.filter(item => item.kind === 'file')

      if (fileItems.length > 0) {
        e.preventDefault()
        if (isProtected && !isAuthenticated) {
          showToast('请先解锁房间再添加文件。', 'error')
          return
        }

        try {
          const extracted = await extractFilesFromDataTransfer(e.clipboardData)
          if (extracted.length > 0) {
            const filesToUpload = extracted.map(file => {
              // Generate clean name for pasted screenshots/images if unnamed
              const name = file.name === 'image.png'
                ? `screenshot_${new Date().toISOString().replace(/[:.]/g, '-')}.png`
                : file.name
              return new File([file], name, { type: file.type || getMimeType(name) })
            })
            setShowFilesPanel(true)
            if (isMobile) setMobileTab('files')
            handleUpload(filesToUpload)
          } else {
            // Check if user attempted to paste a folder from clipboard that the browser blocked
            const attemptedFolder = items.some(item => {
              const entry = (item as unknown as { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.()
              if (entry?.isDirectory) return true
              const f = item.getAsFile()
              return f && f.size === 0 && !f.type && !f.name.includes('.')
            })
            if (attemptedFolder) {
              showToast('浏览器不允许从剪贴板读取文件夹，请拖放或点击添加文件夹。', 'info')
            }
          }
        } catch (err) {
          console.error('读取剪贴板文件失败', err)
        }
      }
    }

    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [handleUpload, showToast, isProtected, isAuthenticated, isMobile])

  const handleOpenSaveModal = useCallback(() => {
    const livePass = (slug ? sessionStorage.getItem('clip_live_pass_' + slug) : null) || ''
    if (livePass) {
      setSavePassword(livePass)
    }
    const cachedCode = (slug ? sessionStorage.getItem('clip_edit_code_' + slug) : null) || ''
    if (cachedCode && saveSlugChoice === 'room') {
      setSaveEditCode(cachedCode)
    }
    setShowSaveModal(true)
  }, [slug, saveSlugChoice])

  // Global keyboard shortcuts (Ctrl+S to save clip, Escape to close modals)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleOpenSaveModal()
      } else if (e.key === 'Escape') {
        setShowQrModal(false)
        setShowSaveModal(false)
        setPreviewFile(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleOpenSaveModal])

  // Delete live file
  // Resolves true only when the file was actually removed (false if cancelled or it failed)
  const handleDeleteFile = async (fileId: string): Promise<boolean> => {
    if (!slug) return false
    const file = files.find(f => f.id === fileId)
    if (!window.confirm(`确定为所有人删除「${file?.fileName ?? '此文件'}」吗？此操作无法撤销。`)) return false
    try {
      await deleteLiveFile(slug, fileId)
      removeLocalFile(fileId)
      setSelectedFileIds(prev => prev.filter(id => id !== fileId))
      showToast('文件已移除', 'info')
      return true
    } catch (err) {
      console.error('删除失败', err)
      showToast('文件删除失败', 'error')
      return false
    }
  }

  // File selection for batch operations
  const toggleSelectFile = (fileId: string) => {
    setSelectedFileIds(prev =>
      prev.includes(fileId) ? prev.filter(id => id !== fileId) : [...prev, fileId]
    )
  }

  const toggleSelectAll = () => {
    if (selectedFileIds.length === files.length) {
      setSelectedFileIds([])
    } else {
      setSelectedFileIds(files.map(f => f.id))
    }
  }

  const handleBatchDelete = async () => {
    if (!slug || selectedFileIds.length === 0) return
    const count = selectedFileIds.length
    setIsBatchDeleting(true)
    try {
      await batchDeleteLiveFiles(slug, selectedFileIds)
      removeLocalFiles(selectedFileIds)
      setSelectedFileIds([])
      showToast(`已移除 ${count} 个文件`, 'info')
    } catch (err) {
      console.error('批量删除失败', err)
      showToast('所选文件删除失败。', 'error')
    } finally {
      setIsBatchDeleting(false)
    }
  }

  // Room unlock handler
  const handleUnlock = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!enterPass) return
    setIsAuthenticating(true)
    try {
      await authenticate(enterPass)
    } catch (err: unknown) {
      console.error('验证失败', err)
    } finally {
      setIsAuthenticating(false)
    }
  }

  // Make Room Public handler
  const handleMakePublic = async () => {
    if (!slug) return
    setSecurityLoading(true)
    setSecurityError(null)
    try {
      const currentPass = (slug ? sessionStorage.getItem('clip_live_pass_' + slug) : null) || enterPass || ''
      // Use the room's current salt: it changes every time the password is set
      const live = await getLiveState(slug).catch(() => null)
      let currentHash: string | undefined = undefined
      if (live?.salt && currentPass) {
        currentHash = await computeAuthHash(currentPass, live.salt)
      }
      // Files here are encrypted with the password: read them all first, or nobody could open them afterwards
      const plain = await readLiveFiles(slug, files, currentPass, getP2PBlob)
      await setLiveSecurity(slug, false, undefined, undefined, currentHash)
      expectPassword(null)
      sessionStorage.removeItem('clip_live_pass_' + slug)
      setIsProtected(false)
      setIsAuthenticated(true)
      await replaceLiveFiles(slug, files, plain, '')
      setShowSecurityModal(false)
      showToast('房间已公开，持有链接即可加入。', 'success')
    } catch (err: unknown) {
      setSecurityError(err instanceof Error ? err.message : '无法公开房间。')
    } finally {
      setSecurityLoading(false)
    }
  }

  // Update / Set Room Password handler
  const handleSetRoomPassword = async () => {
    if (!slug || newRoomPassword.length < 4) {
      setSecurityError('密码至少需要 4 个字符。')
      return
    }
    setSecurityLoading(true)
    setSecurityError(null)
    try {
      const currentPass = isProtected ? ((slug ? sessionStorage.getItem('clip_live_pass_' + slug) : null) || enterPass || '') : ''
      const live = await getLiveState(slug).catch(() => null)
      let currentHash: string | undefined = undefined
      if (isProtected && live?.salt && currentPass) {
        currentHash = await computeAuthHash(currentPass, live.salt)
      }
      const newSalt = generateSalt()
      const newAuthHash = await computeAuthHash(newRoomPassword, newSalt)
      // Move every file to the new password. Reading them first means a problem stops this before anything changes.
      const plain = await readLiveFiles(slug, files, currentPass, getP2PBlob)
      const previous = expectPassword(newRoomPassword)
      try {
        await setLiveSecurity(slug, true, newAuthHash, newSalt, currentHash)
      } catch (err) {
        expectPassword(previous)
        throw err
      }
      sessionStorage.setItem('clip_live_pass_' + slug, newRoomPassword)
      setIsProtected(true)
      setIsAuthenticated(true)
      await replaceLiveFiles(slug, files, plain, newRoomPassword)
      setNewRoomPassword('')
      setShowSecurityModal(false)
      showToast('房间密码已更新！', 'success')
    } catch (err: unknown) {
      setSecurityError(err instanceof Error ? err.message : '更新房间密码失败。')
    } finally {
      setSecurityLoading(false)
    }
  }

  const handleDownloadLiveFile = useCallback(async (f: { id: string; fileName: string; fileMime: string }) => {
    const livePass = sessionStorage.getItem('clip_live_pass_' + slug) || ''
    const p2pBlob = getP2PBlob(f.id)

    try {
      let buf: ArrayBuffer
      if (p2pBlob) {
        buf = await p2pBlob.arrayBuffer()
      } else {
        const res = await fetchLiveFile(slug, f)
        if (!res.ok) throw new Error('获取失败')
        buf = await res.arrayBuffer()
      }

      if (isEncryptedFileBuffer(buf)) {
        if (livePass) {
          const dec = await decryptFileBuffer(buf, livePass)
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
      }

      const blob = new Blob([buf], { type: f.fileMime || 'application/octet-stream' })
      const blobUrl = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = f.fileName.split(/[/\\]/).pop() || f.fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000)
    } catch (err) {
      console.error('下载错误', err)
      if (isProtected) {
        showToast('下载失败，请重试。', 'error')
        return
      }
      const a = document.createElement('a')
      a.href = liveFileDownloadUrl(slug, f.id, f.fileMime, f.fileName)
      a.download = f.fileName.split(/[/\\]/).pop() || f.fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
    }
  }, [slug, getP2PBlob, isProtected, showToast])

  /** A locked pad is zipped here, so its password never leaves the browser. */
  const [isZipping, setIsZipping] = useState(false)
  const handleDownloadLockedZip = async () => {
    setIsZipping(true)
    try {
      const zip = await zipLivePad(slug, text, files, sessionStorage.getItem('clip_live_pass_' + slug) || '', getP2PBlob)
      const url = URL.createObjectURL(zip)
      const a = document.createElement('a')
      a.href = url
      a.download = `${slug}-live.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '创建 ZIP 失败，请重试。', 'error')
    } finally {
      setIsZipping(false)
    }
  }

  const handleTriggerPreview = useCallback(async (f: { id: string; fileName: string; fileMime: string; fileSize: number }) => {
    const livePass = sessionStorage.getItem('clip_live_pass_' + slug) || ''
    const p2pBlob = getP2PBlob(f.id)

    if (p2pBlob || livePass) {
      try {
        let buf: ArrayBuffer
        if (p2pBlob) {
          buf = await p2pBlob.arrayBuffer()
        } else {
          const res = await fetchLiveFile(slug, f)
          if (!res.ok) throw new Error('获取失败')
          buf = await res.arrayBuffer()
        }

        if (isEncryptedFileBuffer(buf) && livePass) {
          const dec = await decryptFileBuffer(buf, livePass)
          if (dec) {
            const blobUrl = URL.createObjectURL(dec.blob)
            setPreviewFile({
              id: f.id,
              url: blobUrl,
              blob: dec.blob,
              name: dec.fileName,
              mime: dec.fileMime,
              size: dec.blob.size,
            })
            return
          }
        } else {
          const blob = p2pBlob ?? new Blob([buf], { type: f.fileMime || 'application/octet-stream' })
          const blobUrl = URL.createObjectURL(blob)
          setPreviewFile({
            id: f.id,
            url: blobUrl,
            blob,
            name: f.fileName,
            mime: f.fileMime,
            size: f.fileSize,
          })
          return
        }
      } catch {
        // ignore: a failed optional step should not block the page
      }
    }

    setPreviewFile({
      id: f.id,
      url: liveFileDownloadUrl(slug, f.id, f.fileMime, f.fileName),
      name: f.fileName,
      mime: f.fileMime,
      size: f.fileSize,
    })
  }, [slug, getP2PBlob])

  // Clean up selected files when files list updates
  useEffect(() => {
    setSelectedFileIds(prev => prev.filter(id => files.some(f => f.id === id)))
  }, [files])

  // Custom slug validation helper
  const validateCustomSlug = (s: string): string | null => {
    const trimmed = s.trim().toLowerCase()
    if (!trimmed) return '请输入自定义网址。'
    if (trimmed.length < 3) return '网址至少需要 3 个字符。'
    if (trimmed.length > 50) return '网址不能超过 50 个字符。'
    if (trimmed.startsWith('-') || trimmed.endsWith('-')) return '网址首尾不能是连字符。'
    if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(trimmed)) return '网址只能包含小写字母、数字和连字符。'
    const reserved = new Set([
      'api', 'edit', 'new', 'create', 'help', 'about',
      '404', 'not-found', 'admin', 'login', 'signup',
      'static', '_next', '_headers', '_redirects',
      'favicon.ico', 'robots.txt', 'sitemap.xml',
      'raw', 'zip', 'r', 'z', 'f',
      'live', 'livepad', 'room', 'ws', 'new-slug',
    ])
    if (reserved.has(trimmed)) return `'${trimmed}' 是保留网址，请换一个。`
    return null
  }

  // Save as permanent / custom clip
  const handleSaveAsClip = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!slug) return
    setSaveSaving(true)
    setSaveError(null)

    try {
      if (!text.trim() && files.length === 0) {
        setSaveError('请先添加文本或文件。')
        setSaveSaving(false)
        return
      }

      if (savePassword && savePassword.length < 4) {
        setSaveError('密码至少需要 4 个字符。')
        setSaveSaving(false)
        return
      }

      let targetSlug = ''
      if (saveSlugChoice === 'room') {
        targetSlug = slug
      } else if (saveSlugChoice === 'custom') {
        const customErr = validateCustomSlug(saveCustomSlug)
        if (customErr) {
          setSaveError(customErr)
          setSaveSaving(false)
          return
        }
        targetSlug = saveCustomSlug.trim().toLowerCase()
      }

      // Check total aggregate file size before attempting download & upload
      const totalFileSize = files.reduce((acc, f) => acc + (f.fileSize || 0), 0)
      if (totalFileSize > 50 * 1024 * 1024) {
        setSaveError(`附件（${formatBytes(totalFileSize)}）超过 50 MB 导出上限，请先移除部分文件。`)
        setSaveSaving(false)
        return
      }

      const livePass = (slug ? sessionStorage.getItem('clip_live_pass_' + slug) : null) || ''
      const effectiveSavePass = savePassword || (isProtected ? livePass : '')

      let finalContent = text
      if (effectiveSavePass && effectiveSavePass.length >= 4) {
        if (text.trim()) {
          finalContent = await encryptContent(text, effectiveSavePass)
        } else if (files.length > 0) {
          finalContent = await encryptContent('{"file_lock":true}', effectiveSavePass)
        }
      }

      const form = new FormData()
      form.append('type', files.length > 0 ? 'file' : 'text')
      form.append('content', finalContent)
      form.append('editCode', saveEditCode)
      form.append('ttl', saveTtl)
      form.append('fromLiveRoom', 'true')

      if (targetSlug) {
        form.append('slug', targetSlug)
      }

      // Fetch file blobs and attach them to the creation form (encrypting if password is set)
      for (const f of files) {
        let buf: ArrayBuffer | null = null
        const p2pBlob = getP2PBlob(f.id)
        if (p2pBlob) {
          buf = await p2pBlob.arrayBuffer()
        } else {
          try {
            const res = await fetchLiveFile(slug, f)
            if (res.ok) {
              buf = await res.arrayBuffer()
            }
          } catch (e) {
            if (import.meta.env.DEV) console.warn('获取协作文件失败', e)
          }
        }
        if (!buf) {
          // Saving without it would lose the file, and replacing an existing clip would delete the saved copy too
          setSaveError(`Could not read "${f.fileName}" from this pad. Try again, or remove that file and save the rest.`)
          return
        }

        let rawFile: File
        let isAlreadyEncrypted = false
        if (isEncryptedFileBuffer(buf)) {
          if (livePass) {
            const dec = await decryptFileBuffer(buf, livePass)
            if (dec) {
              rawFile = new File([dec.blob], dec.fileName, { type: dec.fileMime })
            } else {
              rawFile = new File([buf], f.fileName, { type: f.fileMime })
              isAlreadyEncrypted = true
            }
          } else {
            rawFile = new File([buf], f.fileName, { type: f.fileMime })
            isAlreadyEncrypted = true
          }
        } else {
          rawFile = new File([buf], f.fileName, { type: f.fileMime })
        }

        // Avoid double-encrypting already encrypted blobs
        const fileObj = (effectiveSavePass && effectiveSavePass.length >= 4 && !isAlreadyEncrypted)
          ? await encryptFile(rawFile, effectiveSavePass)
          : rawFile

        form.append('files', fileObj)
      }

      let createdSlug = targetSlug
      try {
        const created = await createEntryWithProgress(form, () => {})
        createdSlug = created.slug
      } catch (err: unknown) {
        if ((err as { error?: string })?.error === 'slug_taken' && targetSlug) {
          // If the entry already exists, update it if the user provided the edit code
          try {
            form.append('removeFile', 'true')
            await updateEntryWithProgress(targetSlug, form, () => {})
            createdSlug = targetSlug
          } catch (updateErr: unknown) {
            if ((updateErr as { error?: string })?.error === 'wrong_edit_code') {
              setSaveError(`网址 /${targetSlug} 已存在，请提供原编辑码以更新，或换一个网址。`)
            } else {
              setSaveError(`网址 /${targetSlug} 已被占用，请换一个。`)
            }
            return
          }
        } else {
          const apiErr = err as { error?: string }
          const errorMap: Record<string, string> = {
            slug_taken: `网址 /${targetSlug} 已被占用，请换一个。`,
            slug_invalid: '网址应为 3 至 50 位小写字母、数字或连字符。',
            slug_reserved: '此网址为系统保留，请换一个。',
            missing_edit_code: '编辑码至少需要 4 个字符。',
            no_content: '请先输入文本或添加文件。',
            file_too_large: '文件总大小超过 50 MB。',
            text_too_large: '文本超过 2 MB。',
          }
          setSaveError(errorMap[apiErr?.error ?? ''] || apiErr?.error || '保存分享失败，请重试。')
          return
        }
      }

      sessionStorage.setItem('clip_edit_code_' + createdSlug, saveEditCode)
      sessionStorage.removeItem('clip_decrypt_' + createdSlug)
      showToast(`Exported to /${createdSlug}!`, 'success')
      navigate(`/${createdSlug}`)
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : '保存分享失败，请重试。')
    } finally {
      setSaveSaving(false)
    }
  }

  // File icon helper with comprehensive format detection
  const getFileIcon = (mime: string, filename: string = '') => {
    if (isImageFile(mime, filename)) return <ImageIcon size={18} style={{ color: '#34d399' }} />
    if (isVideoFile(mime, filename)) return <Film size={18} style={{ color: '#f472b6' }} />
    if (isAudioFile(mime, filename)) return <Music size={18} style={{ color: 'var(--mono-ffffff)' }} />
    if (isPdfFile(mime, filename)) return <FileText size={18} style={{ color: '#ef4444' }} />
    if (isArchiveFile(mime, filename)) return <FileArchive size={18} style={{ color: 'var(--mono-a1a1aa)' }} />
    if (isTextOrCodeFile(mime, filename)) return <Code size={18} style={{ color: '#60a5fa' }} />
    return <FileIcon size={18} style={{ color: '#94a3b8' }} />
  }

  // Word & character stats
  const charCount = text.length
  const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0
  const lineCount = text ? text.split('\n').length : 1

  return (
    <div className="page-wrapper" style={{ height: isMobile ? '100dvh' : '100vh', maxHeight: isMobile ? '100dvh' : '100vh', overflow: 'hidden', padding: isMobile ? '0.5rem 0.6rem' : '1rem 1.5rem', boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
      <QuoteWidget />
      {/* ── Drag & Drop Screen Overlay ────────────────────────────────────── */}
      {isDragging && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.92)',
            backdropFilter: 'blur(8px)',
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            border: '2px dashed var(--mono-ffffff)',
            pointerEvents: 'none',
            animation: 'fadeIn 150ms ease-out',
          }}
        >
          <Upload size={56} style={{ color: 'var(--mono-ffffff)', marginBottom: '1.25rem' }} />
          <h2 style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--mono-ffffff)', marginBottom: '0.5rem' }}>
            拖入文件或文件夹即可实时分享
          </h2>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.95rem' }}>
            协作板内的所有设备都会立即收到文件
          </p>
        </div>
      )}

      <main className="content-box animate-fade-up" style={{ height: '100%', maxHeight: isMobile ? 'calc(100dvh - 1rem)' : 'calc(100vh - 2rem)', display: 'flex', flexDirection: 'column' }}>
        <h1 style={{ position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', border: 0 }}>
          协作板 - 实时分享文本和文件
        </h1>
        {/* ── Top Header Navigation ────────────────────────────────────────── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem', flexWrap: 'wrap', gap: '0.5rem', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <Link
              to="/"
              className="btn btn-ghost"
              aria-label="首页"
              style={{ padding: '0.4rem 0.65rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              <ArrowLeft size={16} /> {!isMobile && '首页'}
            </Link>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Logo />
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.2rem 0.55rem',
                  background: 'var(--mono-141414)',
                  border: '1px solid var(--border)',
                  borderRadius: '20px',
                  color: 'var(--mono-ffffff)',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  letterSpacing: '0.04em',
                }}
              >
                <Zap size={13} style={{ color: 'var(--mono-ffffff)' }} /> 协作板
              </span>
            </div>
          </div>

          {/* Right Action Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            {/* Status Indicator */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.45rem',
                padding: '0.35rem 0.65rem',
                background: 'var(--mono-0a0a0a)',
                border: '1px solid var(--border)',
                borderRadius: '20px',
                fontSize: '0.8rem',
                color: status === 'connected' ? 'var(--mono-ffffff)' : 'var(--text-muted)',
              }}
              title={status === 'connected' ? `${peers} 台设备在线` : ({ connecting: '连接中', disconnected: '已断开', reconnecting: '重连中' })[status]}
            >
              <span
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: status === 'connected' ? 'var(--mono-ffffff)' : 'var(--mono-52525b)',
                  boxShadow: status === 'connected' ? '0 0 6px rgba(var(--ink-rgb), 0.6)' : 'none',
                }}
              />
              <span style={{ fontWeight: 600, color: 'var(--mono-ffffff)' }}>
                {status === 'connected' ? (isMobile ? peers : `${peers} 台设备`) : ({ connecting: '连接中', disconnected: '已断开', reconnecting: '重连中' })[status]}
              </span>
            </div>

            {/* P2P LAN Direct Indicator */}
            {isP2PActive && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.35rem 0.65rem',
                  background: 'var(--mono-141414)',
                  border: '1px solid var(--mono-27272a)',
                  borderRadius: '20px',
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  color: 'var(--mono-ffffff)',
                  letterSpacing: '0.02em',
                }}
                title={`WebRTC DataChannel active with ${p2pPeerCount} local peer${p2pPeerCount === 1 ? '' : 's'}. Direct LAN transfer speed.`}
              >
                <span
                  style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    background: 'var(--mono-ffffff)',
                    boxShadow: '0 0 6px rgba(var(--ink-rgb), 0.8)',
                  }}
                />
                <span>局域网直连</span>
              </div>
            )}

            {/* QR Code Button (Desktop/Tablet only) */}
            {!isMobile && isAuthenticated && (
              <button
                type="button"
                onClick={() => setShowQrModal(true)}
                className="btn btn-secondary"
                title="用手机扫描二维码"
                style={{ padding: '0.4rem 0.75rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
              >
                <QrCode size={15} /> 手机配对
              </button>
            )}

            {/* Copy Link Button */}
            <button
              type="button"
              onClick={copyLiveLink}
              className="btn btn-secondary"
              style={{ padding: '0.4rem 0.75rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
            >
              {copiedLink ? <Check size={15} style={{ color: 'var(--mono-ffffff)' }} /> : <Copy size={15} />}
              <span>{copiedLink ? '已复制' : (isMobile ? 'URL' : '分享链接')}</span>
            </button>

            {/* Room Security / Public Status Toggle */}
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => {
                  setSecurityError(null)
                  setNewRoomPassword('')
                  setShowSecurityModal(true)
                }}
                className="btn btn-secondary"
                style={{
                  padding: '0.4rem 0.75rem',
                  fontSize: '0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.4rem',
                  borderColor: isProtected ? 'rgba(16, 185, 129, 0.4)' : undefined,
                }}
                title={isProtected ? '房间已加密保护，点击管理密码或公开房间。' : '房间已公开，点击设置密码。'}
              >
                {isProtected ? (
                  <><Lock size={14} color="#10b981" /> <span>已保护</span></>
                ) : (
                  <><Unlock size={14} style={{ color: 'var(--text-muted)' }} /> <span>公开</span></>
                )}
              </button>
            )}

            {/* Save as Clip Button */}
            {isAuthenticated && (
              <button
                type="button"
                onClick={handleOpenSaveModal}
                className="btn btn-primary"
                style={{ padding: '0.4rem 0.85rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}
                title="保存为永久分享（Ctrl+S）"
              >
                <Lock size={14} /> <span>{isMobile ? '保存' : '另存为分享'}</span>
              </button>
            )}
          </div>
        </div>

        {/* ── Main Workspace Card ──────────────────────────────────────────── */}
        <div className="card card-glow" style={{ padding: '0.9rem 1.15rem', display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, overflow: 'hidden' }}>
          {!isProtectionChecked ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '3.5rem 1rem', textAlign: 'center' }}>
              <div className="spinner" style={{ width: 28, height: 28, borderWidth: 3, marginBottom: '0.85rem' }} />
              <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>正在连接协作板…</p>
            </div>
          ) : isProtected && !isAuthenticated ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2.5rem 1rem', textAlign: 'center' }}>
              <div style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--mono-141414)', border: '1px solid var(--mono-27272a)', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '1.25rem' }}>
                <Lock size={26} color="var(--mono-ffffff)" />
              </div>
              <h2 style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--mono-ffffff)', marginBottom: '0.5rem' }}>
                协作板已设置密码
              </h2>
              <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)', marginBottom: '1.5rem', maxWidth: 420, lineHeight: 1.6 }}>
                输入房间密码即可加入。
              </p>
              <form onSubmit={handleUnlock} style={{ display: 'flex', gap: '0.6rem', width: '100%', maxWidth: 360 }}>
                <input
                  type="password"
                  className="input"
                  placeholder="输入密码…"
                  value={enterPass}
                  onChange={e => setEnterPass(e.target.value)}
                  autoFocus
                  style={{ flex: 1 }}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={isAuthenticating || !enterPass}
                  style={{ padding: '0 1.5rem', fontWeight: 600 }}
                >
                  {isAuthenticating ? <div className="spinner" style={{ borderColor: 'var(--mono-000000)', borderTopColor: 'transparent' }} /> : '解锁'}
                </button>
              </form>
              {authError && (
                <p style={{ marginTop: '1rem', fontSize: '0.825rem', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <AlertCircle size={14} />
                  <span>{authError}</span>
                </p>
              )}
            </div>
          ) : (
            <>
              {/* Room Closed or Terminated Notice */}
              {roomClosedMessage && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    padding: '0.75rem 1rem',
                    background: 'var(--mono-18181b)',
                    border: '1px solid #ef4444',
                    borderRadius: '8px',
                    color: '#f87171',
                    fontSize: '0.85rem',
                    fontWeight: 500,
                    marginBottom: '0.75rem',
                    flexShrink: 0,
                  }}
                >
                  <AlertCircle size={18} style={{ color: '#ef4444', flexShrink: 0 }} />
                  <span style={{ color: '#fca5a5' }}>{roomClosedMessage}</span>
                </div>
              )}

              {/* Room Banner / Notification Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '0.4rem 0.75rem',
              background: 'var(--mono-050505)',
              border: '1px solid var(--border)',
              borderRadius: '8px',
              fontSize: '0.8125rem',
              flexWrap: 'wrap',
              gap: '0.5rem',
              marginBottom: '0.75rem',
              flexShrink: 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text-muted)' }}>
              <span style={{ color: 'var(--mono-ffffff)', fontWeight: 600 }}>房间 /{slug}</span>
              {!isMobile && (
                <>
                  <span>•</span>
                  <span>随时输入或拖入文件，自动同步，无需保存。</span>
                </>
              )}
            </div>

            {/* Mobile Tab Switcher or Desktop Stats */}
            {isMobile ? (
              <div style={{ display: 'flex', gap: '0.25rem', background: 'var(--mono-121214)', padding: '0.2rem', borderRadius: '6px', border: '1px solid var(--border)' }}>
                <button
                  type="button"
                  onClick={() => setMobileTab('editor')}
                  style={{
                    padding: '0.2rem 0.6rem',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    borderRadius: '4px',
                    border: 'none',
                    background: mobileTab === 'editor' ? 'var(--mono-ffffff)' : 'transparent',
                    color: mobileTab === 'editor' ? 'var(--mono-000000)' : 'var(--text-muted)',
                    cursor: 'pointer',
                    transition: 'all 120ms ease',
                  }}
                >
                  编辑器
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTab('files')}
                  style={{
                    padding: '0.2rem 0.6rem',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    borderRadius: '4px',
                    border: 'none',
                    background: mobileTab === 'files' ? 'var(--mono-ffffff)' : 'transparent',
                    color: mobileTab === 'files' ? 'var(--mono-000000)' : 'var(--text-muted)',
                    cursor: 'pointer',
                    transition: 'all 120ms ease',
                  }}
                >
                  文件（{files.length})
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', color: 'var(--text-dim)', fontSize: '0.775rem' }}>
                <span>{charCount} 字符</span>
                <span>{wordCount} 词</span>
                <span>{lineCount} lines</span>
                <button
                  type="button"
                  onClick={() => setShowFilesPanel(prev => !prev)}
                  className="btn btn-ghost"
                  style={{ padding: '0.2rem 0.5rem', fontSize: '0.75rem', gap: '0.35rem', color: showFilesPanel ? 'var(--mono-ffffff)' : 'var(--text-muted)' }}
                  title={showFilesPanel ? '隐藏文件面板' : '显示文件面板'}
                >
                  <Folder size={13} /> {showFilesPanel ? '隐藏文件' : `Files (${files.length})`}
                </button>
              </div>
            )}
          </div>

          {/* Main Workspace Body: Two Columns (Desktop) or Tab View (Mobile) */}
          <div style={{ display: 'flex', gap: '1rem', flex: 1, minHeight: 0, overflow: 'hidden' }}>
            {/* Real-time Synchronized Textarea Column */}
            {(!isMobile || mobileTab === 'editor') && (
              <div style={{ flex: 1, minWidth: 0, height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                <CursorBar store={cursorStore} />
                <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
                <textarea
                  ref={textareaRef}
                  className="input"
                  readOnly={!!roomClosedMessage}
                  value={text}
                  onChange={handleTextChange}
                  onKeyUp={handleCursorTrack}
                  onClick={handleCursorTrack}
                  onSelect={handleCursorTrack}
                  placeholder={`在此输入，内容将实时同步到房间内的其他设备…`}
                  style={{
                    width: '100%',
                    height: '100%',
                    minHeight: 0,
                    resize: 'none',
                    fontSize: isMobile ? '16px' : '0.95rem',
                    lineHeight: 1.65,
                    fontFamily: 'var(--font-mono)',
                    background: 'var(--mono-050505)',
                    padding: isMobile ? '0.85rem' : '1.1rem',
                    borderRadius: '10px',
                    border: '1px solid var(--border)',
                    boxSizing: 'border-box',
                  }}
                />
                <RemoteCursorsOverlay textareaRef={textareaRef} text={text} store={cursorStore} />
                </div>
              </div>
            )}

            {/* Live Shared Files & Media Panel */}
            {(!isMobile ? showFilesPanel : mobileTab === 'files') && (
              <div
                style={{
                  width: isMobile ? '100%' : 'clamp(340px, 26vw, 420px)',
                  minWidth: isMobile ? '100%' : '300px',
                  height: '100%',
                  minHeight: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  background: 'var(--mono-050505)',
                  border: '1px solid var(--border)',
                  borderRadius: '10px',
                  padding: '0.85rem',
                  boxSizing: 'border-box',
                  overflow: 'hidden',
                }}
              >
                {/* Header */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', marginBottom: '0.75rem', flexShrink: 0 }}>
                  {/* Title Bar */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0, flexWrap: 'nowrap' }}>
                      <span style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--mono-ffffff)', whiteSpace: 'nowrap' }}>
                        文件与媒体
                      </span>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          color: 'var(--mono-ffffff)',
                          background: 'var(--mono-27272a)',
                          padding: '0.1rem 0.45rem',
                          borderRadius: '999px',
                          lineHeight: 1,
                          flexShrink: 0,
                        }}
                      >
                        {files.length}
                      </span>
                      <span
                        style={{
                          fontSize: '0.68rem',
                          color: 'var(--text-muted)',
                          background: 'var(--mono-141414)',
                          border: '1px solid var(--mono-27272a)',
                          padding: '0.15rem 0.45rem',
                          borderRadius: '4px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.25rem',
                          whiteSpace: 'nowrap',
                          lineHeight: 1,
                          flexShrink: 0,
                        }}
                        title="临时保存 24 小时"
                      >
                        <Clock size={10} /> 24 小时
                      </span>
                    </div>

                    {/* Quick ZIP download if files exist */}
                    {files.length > 0 && (() => {
                      return (
                        <a
                          href={liveZipDownloadUrl(slug)}
                          onClick={(e) => {
                            if (!isProtected) return
                            e.preventDefault()
                            if (!isZipping) void handleDownloadLockedZip()
                          }}
                          aria-busy={isZipping}
                          download={`${slug}_files.zip`}
                          className="btn btn-secondary"
                          style={{
                            padding: '0.25rem 0.55rem',
                            fontSize: '0.725rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            textDecoration: 'none',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                            height: '28px',
                          }}
                          title="打包下载所有房间文件"
                        >
                          <Download size={12} /> ZIP
                        </a>
                      )
                    })()}
                  </div>

                  {/* Upload Action Buttons */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem' }}>
                    <label
                      className="btn btn-secondary"
                      style={{
                        padding: '0.35rem 0.5rem',
                        fontSize: '0.75rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.35rem',
                        cursor: 'pointer',
                        margin: 0,
                        height: '32px',
                        boxSizing: 'border-box',
                        whiteSpace: 'nowrap',
                      }}
                      title="上传文件或媒体"
                    >
                      <Upload size={13} /> 添加文件
                      <input
                        type="file"
                        multiple
                        style={{ display: 'none' }}
                        onChange={e => {
                          if (e.target.files && e.target.files.length > 0) {
                            handleUpload(e.target.files)
                            e.target.value = ''
                          }
                        }}
                      />
                    </label>

                    <label
                      className="btn btn-secondary"
                      style={{
                        padding: '0.35rem 0.5rem',
                        fontSize: '0.75rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '0.35rem',
                        cursor: 'pointer',
                        margin: 0,
                        height: '32px',
                        boxSizing: 'border-box',
                        whiteSpace: 'nowrap',
                      }}
                      title="上传整个文件夹"
                    >
                      <FolderPlus size={13} /> 添加文件夹
                      <input
                        type="file"
                        // @ts-expect-error webkitdirectory is standard in HTML5 directory picker
                        webkitdirectory=""
                        multiple
                        style={{ display: 'none' }}
                        onChange={e => {
                          if (e.target.files && e.target.files.length > 0) {
                            handleUpload(e.target.files)
                            e.target.value = ''
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>

                {/* Uploading progress bars */}
                {uploadingFiles.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.75rem', flexShrink: 0 }}>
                    {uploadingFiles.map(u => (
                      <div
                        key={u.id}
                        style={{
                          padding: '0.5rem 0.75rem',
                          background: 'var(--mono-121214)',
                          border: '1px solid var(--border)',
                          borderRadius: '8px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginBottom: '0.25rem' }}>
                          <span style={{ color: 'var(--mono-ffffff)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>正在上传 {u.name}...</span>
                          <span style={{ color: 'var(--mono-ffffff)' }}>{u.pct}%</span>
                        </div>
                        <div style={{ height: '3px', background: 'var(--mono-27272a)', borderRadius: '2px', overflow: 'hidden' }}>
                          <div
                            style={{
                              height: '100%',
                              width: `${u.pct}%`,
                              background: 'var(--mono-ffffff)',
                              transition: 'width 100ms ease',
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Batch selection & delete toolbar */}
                {files.length > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '0.35rem 0.6rem',
                      background: 'var(--mono-0d0d10)',
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      marginBottom: '0.6rem',
                      fontSize: '0.75rem',
                      flexShrink: 0
                    }}
                  >
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', margin: 0, color: 'var(--text-muted)' }}>
                      <input
                        type="checkbox"
                        checked={files.length > 0 && selectedFileIds.length === files.length}
                        onChange={toggleSelectAll}
                      />
                      <span>全选（{files.length})</span>
                    </label>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      {selectedFileIds.length > 0 && (
                        <>
                          <span style={{ color: 'var(--mono-ffffff)', fontWeight: 600 }}>
                            已选 {selectedFileIds.length} 项
                          </span>
                          <button
                            type="button"
                            onClick={handleBatchDelete}
                            disabled={isBatchDeleting}
                            className="btn btn-ghost"
                            style={{ padding: '0.2rem 0.5rem', fontSize: '0.725rem', color: '#ef4444', gap: '0.3rem' }}
                          >
                            {isBatchDeleting ? <div className="spinner" style={{ width: 12, height: 12 }} /> : <Trash2 size={12} />}
                            删除（{selectedFileIds.length})
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Files List / Empty Drop Area */}
                {files.length === 0 && uploadingFiles.length === 0 ? (
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'var(--mono-070707)',
                      border: '1px dashed var(--border)',
                      borderRadius: '8px',
                      textAlign: 'center',
                      padding: '1.25rem',
                      color: 'var(--text-muted)',
                    }}
                  >
                    <Upload size={28} style={{ color: 'var(--text-dim)', marginBottom: '0.65rem' }} />
                    <p style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--mono-ffffff)', margin: 0 }}>
                      暂无文件
                    </p>
                    <p style={{ fontSize: '0.775rem', color: 'var(--text-dim)', marginTop: '0.4rem', lineHeight: 1.4 }}>
                      粘贴截图请按 <kbd style={{ background: 'var(--mono-222222)', padding: '0.1rem 0.3rem', borderRadius: '4px' }}>Ctrl+V</kbd> 或将文件、文件夹拖到这里。
                    </p>
                  </div>
                ) : (
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      overflowY: 'auto',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.6rem',
                      paddingRight: '0.25rem',
                    }}
                  >
                    {files.map(f => {
                      const isImg = isImageFile(f.fileMime, f.fileName)
                      const isVid = isVideoFile(f.fileMime, f.fileName)
                      const isAud = isAudioFile(f.fileMime, f.fileName)
                      const isCode = isTextOrCodeFile(f.fileMime, f.fileName)
                      const badge = getFileTypeBadge(f.fileName, f.fileMime)

                      const lastSlash = f.fileName.lastIndexOf('/')
                      const dirPart = lastSlash >= 0 ? f.fileName.slice(0, lastSlash + 1) : ''
                      const namePart = lastSlash >= 0 ? f.fileName.slice(lastSlash + 1) : f.fileName

                      return (
                        <div
                          key={f.id}
                          style={{
                            background: selectedFileIds.includes(f.id) ? 'var(--mono-18181b)' : 'var(--mono-0a0a0a)',
                            border: selectedFileIds.includes(f.id) ? '1px solid var(--mono-71717a)' : '1px solid var(--border)',
                            borderRadius: '8px',
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column',
                            flexShrink: 0,
                          }}
                        >
                          {/* Image Thumbnail Preview */}
                          {isImg ? (
                            <LiveImageThumbnail
                              slug={slug}
                              file={f}
                              isProtected={isProtected}
                              isAuthenticated={isAuthenticated}
                              getP2PBlob={getP2PBlob}
                              onClick={() => handleTriggerPreview(f)}
                            />
                          ) : isVid ? (
                            <div
                              onClick={() => handleTriggerPreview(f)}
                              style={{
                                height: '70px',
                                background: 'linear-gradient(135deg, var(--mono-180d1e) 0%, var(--mono-0d0d12) 100%)',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                position: 'relative',
                                gap: '0.5rem',
                              }}
                              title="点击播放视频"
                            >
                              <div style={{ background: 'rgba(244,114,182,0.15)', border: '1px solid rgba(244,114,182,0.3)', padding: '0.4rem', borderRadius: '50%' }}>
                                <Play size={18} style={{ color: '#f472b6', marginLeft: '2px' }} />
                              </div>
                              <span style={{ fontSize: '0.75rem', color: '#f472b6', fontWeight: 600 }}>播放视频</span>
                            </div>
                          ) : isAud ? (
                            <div
                              onClick={() => handleTriggerPreview(f)}
                              style={{
                                height: '56px',
                                background: 'linear-gradient(135deg, var(--mono-18181b) 0%, var(--mono-0e0e10) 100%)',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.5rem',
                              }}
                              title="点击播放音频"
                            >
                              <Music size={18} style={{ color: 'var(--mono-ffffff)' }} />
                              <span style={{ fontSize: '0.75rem', color: 'var(--mono-ffffff)', fontWeight: 600 }}>播放音频</span>
                            </div>
                          ) : isCode ? (
                            <div
                              onClick={() => handleTriggerPreview(f)}
                              style={{
                                height: '56px',
                                background: 'var(--mono-0a0d14)',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.5rem',
                              }}
                              title="点击预览代码"
                            >
                              <Code size={18} style={{ color: '#60a5fa' }} />
                              <span style={{ fontSize: '0.75rem', color: '#60a5fa', fontWeight: 600 }}>预览源码</span>
                            </div>
                          ) : (
                            <div
                              onClick={() => handleTriggerPreview(f)}
                              style={{
                                height: '56px',
                                background: 'var(--mono-0e0e10)',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.5rem',
                              }}
                              title="点击预览文件"
                            >
                              {getFileIcon(f.fileMime, f.fileName)}
                              <span style={{ fontSize: '0.75rem', color: 'var(--mono-a1a1aa)', fontWeight: 500 }}>{badge} 文件</span>
                            </div>
                          )}

                          {/* File Details & Actions */}
                          <div style={{ padding: '0.6rem 0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0, flex: 1 }}>
                              <input
                                type="checkbox"
                                checked={selectedFileIds.includes(f.id)}
                                onChange={() => toggleSelectFile(f.id)}
                                onClick={e => e.stopPropagation()}
                                style={{ cursor: 'pointer', flexShrink: 0 }}
                                title="选择文件"
                              />
                              <div
                                onClick={() => handleTriggerPreview(f)}
                                style={{ minWidth: 0, flex: 1, cursor: 'pointer' }}
                                title={`Click to view: ${f.fileName}`}
                              >
                              <p
                                style={{
                                  fontSize: '0.8rem',
                                  fontWeight: 600,
                                  color: 'var(--mono-ffffff)',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  margin: 0,
                                }}
                              >
                                {dirPart && <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>{dirPart}</span>}
                                {namePart}
                              </p>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.15rem' }}>
                                <span style={{ fontSize: '0.725rem', color: 'var(--text-dim)' }}>
                                  {formatBytes(f.fileSize)}
                                </span>
                                <span
                                  style={{
                                    fontSize: '0.625rem',
                                    background: 'var(--mono-1a1a1e)',
                                    border: '1px solid rgba(var(--ink-rgb),0.08)',
                                    color: 'var(--mono-d4d4d8)',
                                    padding: '0.05rem 0.35rem',
                                    borderRadius: '3px',
                                    fontWeight: 600,
                                    letterSpacing: '0.4px',
                                  }}
                                >
                                  {badge}
                                </span>
                              </div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', flexShrink: 0 }}>
                              <button
                                type="button"
                                onClick={() => handleTriggerPreview(f)}
                                className="btn btn-ghost"
                                style={{ padding: '0.25rem 0.4rem', color: 'var(--text-muted)' }}
                                title="预览文件"
                                aria-label="预览文件"
                                onMouseEnter={e => (e.currentTarget.style.color = 'var(--mono-ffffff)')}
                                onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-muted)')}
                              >
                                <Eye size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadLiveFile(f)}
                                className="btn btn-secondary"
                                style={{ padding: '0.25rem 0.5rem', fontSize: '0.725rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}
                                title="下载"
                                aria-label="下载文件"
                              >
                                <Download size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteFile(f.id)}
                                className="btn btn-ghost"
                                title="为所有人移除此文件"
                                aria-label="为所有人移除此文件"
                                style={{ padding: '0.25rem 0.4rem', color: 'var(--text-muted)' }}
                                onMouseEnter={e => (e.currentTarget.style.color = 'var(--mono-ffffff)')}
                                onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-muted)')}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
            </>
          )}
        </div>
      </main>

      {/* ── High-Quality File Preview Modal ─────────────────────────────── */}
      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          onClose={() => {
            if (previewFile.blob) URL.revokeObjectURL(previewFile.url)
            setPreviewFile(null)
          }}
          onDownload={(item) => {
            const f = files.find(item2 => item2.id === item.id || item2.fileName === item.name)
            if (f) {
              handleDownloadLiveFile(f)
            } else {
              const a = document.createElement('a')
              a.href = item.url
              a.download = item.name.split(/[/\\]/).pop() || item.name
              document.body.appendChild(a)
              a.click()
              document.body.removeChild(a)
            }
          }}
          onDelete={async (item) => {
            const f = files.find(item2 => item2.id === item.id || item2.fileName === item.name)
            if (!f) return
            // Keep the preview open if the person cancels the confirmation
            if (await handleDeleteFile(f.id)) {
              if (previewFile.blob) URL.revokeObjectURL(previewFile.url)
              setPreviewFile(null)
            }
          }}
          hasPrev={(() => {
            const idx = files.findIndex(f => f.fileName === previewFile.name || f.id === previewFile.id)
            return idx > 0
          })()}
          hasNext={(() => {
            const idx = files.findIndex(f => f.fileName === previewFile.name || f.id === previewFile.id)
            return idx >= 0 && idx < files.length - 1
          })()}
          onNavigatePrev={() => {
            const idx = files.findIndex(f => f.fileName === previewFile.name || f.id === previewFile.id)
            if (idx > 0) {
              if (previewFile.blob) URL.revokeObjectURL(previewFile.url)
              handleTriggerPreview(files[idx - 1])
            }
          }}
          onNavigateNext={() => {
            const idx = files.findIndex(f => f.fileName === previewFile.name || f.id === previewFile.id)
            if (idx >= 0 && idx < files.length - 1) {
              if (previewFile.blob) URL.revokeObjectURL(previewFile.url)
              handleTriggerPreview(files[idx + 1])
            }
          }}
        />
      )}

      {/* ── QR Code / Phone Pairing Modal ─────────────────────────────────── */}
      {showQrModal && (
        <div
          onClick={() => setShowQrModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(8px)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.5rem',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="card"
            style={{
              width: '100%',
              maxWidth: '380px',
              padding: '1.75rem',
              textAlign: 'center',
              border: '1px solid var(--border-active)',
              boxShadow: '0 25px 60px rgba(0,0,0,0.9)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <QrCode size={20} style={{ color: 'var(--mono-ffffff)' }} />
                <h3 style={{ fontSize: '1.1rem', fontWeight: 700, margin: 0 }}>连接手机</h3>
              </div>
              <button onClick={() => setShowQrModal(false)} className="btn btn-ghost" style={{ padding: '0.25rem' }}>
                <X size={18} />
              </button>
            </div>

            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1.5rem' }}>
              用手机相机扫码即可加入此协作板。
            </p>

            <div
              style={{
                display: 'inline-block',
                padding: '1.25rem',
                background: '#fff',
                borderRadius: '12px',
                boxShadow: '0 0 25px rgba(var(--ink-rgb), 0.08)',
                marginBottom: '1.25rem',
              }}
            >
              <Suspense fallback={<div style={{ width: 180, height: 180 }} />}>
                <QRCodeSVG value={window.location.href} size={180} level="M" />
              </Suspense>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                readOnly
                value={window.location.href}
                className="input"
                style={{ flex: 1, fontSize: '0.75rem', padding: '0.45rem 0.65rem' }}
              />
              <button
                type="button"
                onClick={copyLiveLink}
                className="btn btn-primary"
                style={{ padding: '0.45rem 0.85rem', fontSize: '0.8rem' }}
              >
                {copiedLink ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Save as Permanent Clip Modal ──────────────────────────────────── */}
      {showSaveModal && (
        <div
          onClick={() => setShowSaveModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.85)',
            backdropFilter: 'blur(8px)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.5rem',
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="card"
            style={{
              width: '100%',
              maxWidth: '460px',
              padding: '1.75rem',
              border: '1px solid var(--border-active)',
              boxShadow: '0 25px 60px rgba(0,0,0,0.9)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Lock size={18} style={{ color: 'var(--mono-ffffff)' }} />
                <h3 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0 }}>保存为永久分享</h3>
              </div>
              <button onClick={() => setShowSaveModal(false)} className="btn btn-ghost" style={{ padding: '0.25rem' }}>
                <X size={18} />
              </button>
            </div>

            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '1.25rem' }}>
              将当前协作内容保存为永久或限时分享链接。
            </p>

            {saveError && (
              <div style={{ padding: '0.65rem 0.85rem', background: 'var(--mono-18181b)', border: '1px solid var(--mono-52525b)', borderRadius: '8px', color: 'var(--mono-ffffff)', fontSize: '0.8rem', marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <AlertCircle size={14} style={{ color: 'var(--mono-ffffff)', flexShrink: 0 }} />
                <span>{saveError}</span>
              </div>
            )}

            <form onSubmit={handleSaveAsClip} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label className="label">分享网址</label>
                <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.5rem' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setSaveSlugChoice('room')
                      const cached = sessionStorage.getItem('clip_edit_code_' + slug)
                      if (cached) setSaveEditCode(cached)
                    }}
                    className={`btn ${saveSlugChoice === 'room' ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ flex: 1, padding: '0.35rem 0.5rem', fontSize: '0.78rem' }}
                  >
                    当前房间（/{slug})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSaveSlugChoice('custom')
                      if (saveCustomSlug) {
                        const cached = sessionStorage.getItem('clip_edit_code_' + saveCustomSlug)
                        if (cached) setSaveEditCode(cached)
                      }
                    }}
                    className={`btn ${saveSlugChoice === 'custom' ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ flex: 1, padding: '0.35rem 0.5rem', fontSize: '0.78rem' }}
                  >
                    自定义
                  </button>
                  <button
                    type="button"
                    onClick={() => setSaveSlugChoice('random')}
                    className={`btn ${saveSlugChoice === 'random' ? 'btn-primary' : 'btn-ghost'}`}
                    style={{ flex: 1, padding: '0.35rem 0.5rem', fontSize: '0.78rem' }}
                  >
                    随机
                  </button>
                </div>
                {saveSlugChoice === 'custom' && (
                  <div style={{ marginTop: '0.35rem' }}>
                    <div style={{ display: 'flex', alignItems: 'stretch' }}>
                      <span
                        style={{
                          padding: '0 0.65rem',
                          background: 'var(--mono-0a0a0c)',
                          border: '1px solid var(--border)',
                          borderRight: 'none',
                          borderRadius: '8px 0 0 8px',
                          color: 'var(--text-dim)',
                          fontSize: '0.8rem',
                          display: 'flex',
                          alignItems: 'center',
                          userSelect: 'none',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {window.location.host}/
                      </span>
                      <input
                        type="text"
                        value={saveCustomSlug}
                        onChange={e => {
                          const val = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')
                          setSaveCustomSlug(val)
                          const cached = sessionStorage.getItem('clip_edit_code_' + val)
                          if (cached) setSaveEditCode(cached)
                        }}
                        className="input"
                        placeholder="自定义路径"
                        style={{ fontSize: '0.85rem', borderRadius: '0 8px 8px 0', flex: 1 }}
                        maxLength={50}
                        spellCheck={false}
                        autoFocus
                      />
                    </div>
                    {saveCustomSlug.length > 0 && saveCustomSlug.length < 3 && (
                      <p style={{ margin: '0.35rem 0 0', fontSize: '0.72rem', color: 'var(--text-dim)' }}>
                        网址至少需要 3 个字符。
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="label">编辑码 <span style={{ color: 'var(--text-muted)' }}>*</span></label>
                <input
                  type="text"
                  required
                  value={saveEditCode}
                  onChange={e => setSaveEditCode(e.target.value)}
                  className="input"
                  placeholder="用于日后编辑的密钥"
                />
              </div>

              <div>
                <label className="label">有效期</label>
                <select
                  value={saveTtl}
                  onChange={e => setSaveTtl(e.target.value)}
                  className="input"
                >
                  <option value="3600">1 小时</option>
                  <option value="21600">6 小时（默认）</option>
                  <option value="86400">1 天</option>
                  <option value="604800">7 天</option>
                  <option value="2592000">30 天</option>
                  <option value="permanent">永久（仅文本）</option>
                </select>
              </div>

              <div>
                <label className="label">
                  密码加密{' '}
                  <span style={{ color: 'var(--text-dim)' }}>
                    {sessionStorage.getItem('clip_live_pass_' + slug) ? '（已填入房间密码）' : '(Optional)'}
                  </span>
                </label>
                <input
                  type="password"
                  value={savePassword}
                  onChange={e => setSavePassword(e.target.value)}
                  className="input"
                  placeholder="可选，输入加密密码"
                />
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowSaveModal(false)}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={
                    saveSaving ||
                    saveEditCode.length < 4 ||
                    (saveSlugChoice === 'custom' && saveCustomSlug.trim().length < 3)
                  }
                  className="btn btn-primary"
                  style={{ flex: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
                >
                  {saveSaving ? (
                    '正在保存…'
                  ) : (
                    <>
                      <span>创建分享</span>
                      <ArrowRight size={14} />
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Room Security Modal ─────────────────────────────────────────── */}
      {showSecurityModal && (
        <div className="modal-backdrop" onClick={() => !securityLoading && setShowSecurityModal(false)}>
          <div
            className="card animate-fade-up"
            onClick={e => e.stopPropagation()}
            style={{ maxWidth: 440, width: '92%', padding: '1.75rem', border: '1px solid var(--mono-3f3f46)', background: 'var(--mono-0a0a0a)' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <div style={{ width: 34, height: 34, borderRadius: 8, background: 'var(--mono-18181b)', border: '1px solid var(--mono-27272a)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {isProtected ? <Lock size={18} color="#10b981" /> : <Unlock size={18} color="var(--mono-ffffff)" />}
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--mono-ffffff)' }}>协作板安全设置</h3>
                  <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)' }}>房间 /{slug}</p>
                </div>
              </div>
              <button
                onClick={() => setShowSecurityModal(false)}
                disabled={securityLoading}
                className="btn btn-ghost"
                style={{ padding: '0.35rem 0.5rem', color: 'var(--mono-a1a1aa)' }}
              >
                <X size={16} />
              </button>
            </div>

            {isProtected ? (
              <div>
                <div style={{ padding: '0.75rem', background: 'var(--mono-121214)', border: '1px solid var(--mono-27272a)', borderRadius: 8, marginBottom: '1.25rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#10b981', fontWeight: 600, fontSize: '0.85rem', marginBottom: 4 }}>
                    <Check size={14} /> 已开启密码保护
                  </div>
                  <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                    访客需输入房间密码才能加入并访问内容。
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <button
                    type="button"
                    onClick={handleMakePublic}
                    disabled={securityLoading}
                    className="btn btn-secondary"
                    style={{ width: '100%', justifyContent: 'center', gap: '0.45rem', padding: '0.6rem 1rem', fontWeight: 600 }}
                  >
                    {securityLoading ? <div className="spinner" /> : <><Unlock size={15} /> 公开房间（移除密码）</>}
                  </button>

                  <div style={{ borderTop: '1px solid var(--border)', paddingTop: '0.85rem', marginTop: '0.25rem' }}>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                      或修改房间密码
                    </label>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      <input
                        type="password"
                        className="input"
                        placeholder="新密码（至少 4 个字符）"
                        value={newRoomPassword}
                        onChange={e => setNewRoomPassword(e.target.value)}
                        style={{ flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={handleSetRoomPassword}
                        disabled={securityLoading || newRoomPassword.length < 4}
                        className="btn btn-primary"
                        style={{ padding: '0 1rem', fontWeight: 600 }}
                      >
                        修改
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div style={{ padding: '0.75rem', background: 'var(--mono-121214)', border: '1px solid var(--mono-27272a)', borderRadius: 8, marginBottom: '1.25rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: 'var(--mono-ffffff)', fontWeight: 600, fontSize: '0.85rem', marginBottom: 4 }}>
                    <Unlock size={14} /> 公开房间
                  </div>
                  <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                    持有链接的任何人均可查看、编辑文本和发送文件。
                  </p>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                    设置密码保护
                  </label>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <input
                      type="password"
                      className="input"
                      placeholder="输入密码（至少 4 个字符）"
                      value={newRoomPassword}
                      onChange={e => setNewRoomPassword(e.target.value)}
                      style={{ flex: 1 }}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleSetRoomPassword}
                      disabled={securityLoading || newRoomPassword.length < 4}
                      className="btn btn-primary"
                      style={{ padding: '0 1.25rem', fontWeight: 600 }}
                    >
                      {securityLoading ? <div className="spinner" /> : '设置密码'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {securityError && (
              <p style={{ marginTop: '0.85rem', marginBottom: 0, fontSize: '0.8rem', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <AlertCircle size={14} />
                <span>{securityError}</span>
              </p>
            )}
          </div>
        </div>
      )}

      {/* ── Sleek Floating Toast Notification ─────────────────────────────── */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: '1.5rem',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'var(--mono-121214)',
            border: '1px solid var(--mono-3f3f46)',
            color: 'var(--mono-ffffff)',
            padding: '0.65rem 1.25rem',
            borderRadius: '10px',
            fontSize: '0.85rem',
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            boxShadow: '0 10px 30px rgba(0,0,0,0.85)',
            zIndex: 11000,
            animation: 'fadeIn 150ms ease',
          }}
        >
          {toast.type === 'error' && <AlertCircle size={16} style={{ color: 'var(--mono-ffffff)' }} />}
          {toast.type === 'success' && <Check size={16} style={{ color: 'var(--mono-ffffff)' }} />}
          {toast.type === 'info' && <Zap size={16} style={{ color: 'var(--mono-ffffff)' }} />}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  )
}
