import { Link } from 'react-router-dom'
import { Link2Off, Plus } from 'lucide-react'
import { useSeo } from '../lib/useSeo'

export default function ExpiredPage() {
  useSeo({
    title: '链接不存在 - Clip',
    description: '链接已过期或不存在。',
    canonicalUrl: 'https://cloudflare-worker-clip.225320299.workers.dev/',
    noindex: true,
  })

  return (
    <div className="page-wrapper">
      <div className="animate-fade-up" style={{ textAlign:'center', maxWidth:'480px' }}>

        <div style={{ display:'inline-flex', alignItems:'center', justifyContent:'center', width:80, height:80, borderRadius:'50%', background:'var(--mono-0a0a0a)', border:'1px solid var(--border)', marginBottom:'1.5rem' }}>
          <Link2Off size={36} color="var(--mono-a1a1aa)" />
        </div>

        <h1 style={{ fontSize:'2rem', fontWeight:700, letterSpacing:'-0.025em', marginBottom:'0.75rem', color:'var(--mono-ffffff)' }}>
          找不到链接
        </h1>
        <p style={{ color:'var(--text-muted)', fontSize:'0.9375rem', lineHeight:1.65, marginBottom:'2rem' }}>
          链接已过期或不存在。<br/>
          临时链接的有效期为 <strong style={{color:'var(--mono-ffffff)'}}>10 分钟至 30 天</strong>，具体取决于创建时的设置。
        </p>

        <Link to="/" className="btn btn-primary" style={{ padding:'0.875rem 2rem', fontSize:'1rem', gap:'0.5rem' }}>
          <Plus size={18} /> 创建新链接
        </Link>

        <p style={{ marginTop:'1.5rem', fontSize:'0.8rem', color:'var(--text-dim)' }}>
          无需账号 · 完全免费
        </p>
      </div>
    </div>
  )
}
