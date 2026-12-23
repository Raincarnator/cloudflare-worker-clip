import { useCallback, useEffect, useState } from 'react'
import { Quote, RefreshCw, X } from 'lucide-react'
import { BASE } from '../lib/api'
import '../styles/quote.css'

const QUOTES_REPO = 'https://github.com/Chronos778/quotes_api'
const STORAGE_KEY = 'clip_show_quote'

interface QuoteData { text: string; author: string }

function readPref(): boolean {
  try { return localStorage.getItem(STORAGE_KEY) === '1' } catch { return false }
}

function writePref(on: boolean) {
  try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0') } catch { /* storage unavailable */ }
}

// Opt-in quote of the moment for viewers. Off by default; the choice is remembered per browser.
export default function QuoteWidget() {
  const [enabled, setEnabled] = useState(readPref)
  const [quote, setQuote] = useState<QuoteData | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle')

  const load = useCallback(async (signal?: AbortSignal) => {
    setState('loading')
    try {
      const res = await fetch(`${BASE}/api/quote`, { signal })
      if (!res.ok) throw new Error(String(res.status))
      const q = await res.json()
      if (!q?.text) throw new Error('bad shape')
      setQuote({ text: String(q.text), author: String(q.author ?? '未知') })
      setState('idle')
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      setState('error')
    }
  }, [])

  useEffect(() => {
    if (!enabled || quote) return
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [enabled, quote, load])

  const toggle = (on: boolean) => {
    setEnabled(on)
    writePref(on)
  }

  if (!enabled) {
    return (
      <button
        type="button"
        className="qw-fab"
        onClick={() => toggle(true)}
        title="显示语录"
        aria-label="显示语录"
      >
        <Quote size={15} />
      </button>
    )
  }

  return (
    <aside className="qw-card" aria-label="语录">
      <div className="qw-actions">
        <button type="button" onClick={() => void load()} aria-label="换一句" title="换一句" disabled={state === 'loading'}>
          <RefreshCw size={13} className={state === 'loading' ? 'qw-spin' : ''} />
        </button>
        <button type="button" onClick={() => toggle(false)} aria-label="隐藏语录" title="隐藏语录">
          <X size={14} />
        </button>
      </div>
      {state === 'error' && !quote ? (
        <p className="qw-text qw-muted">暂时无法加载语录。</p>
      ) : quote ? (
        <>
          <p className="qw-text">&ldquo;{quote.text}&rdquo;</p>
          <p className="qw-author">&mdash; {quote.author}</p>
        </>
      ) : (
        <p className="qw-text qw-muted">正在获取语录…</p>
      )}
      <a className="qw-credit" href={QUOTES_REPO} target="_blank" rel="noopener noreferrer">
        由 Quotes API 提供
      </a>
    </aside>
  )
}
