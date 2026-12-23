import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus } from 'lucide-react'
import Logo from './Logo'

export function SeoNav() {
  return (
    <nav className="lp-nav" aria-label="主导航">
      <Link to="/about" className="lp-brand"><Logo size="sm" linkable={false} /></Link>
      <Link to="/">应用</Link>
      <Link to="/beam">Beam</Link>
      <Link to="/live">协作板</Link>
      <Link to="/guides">指南</Link>
      <Link to="/alternatives">对比</Link>
      <Link to="/about">关于</Link>
      <Link to="/" className="lp-nav-cta">打开应用</Link>
    </nav>
  )
}

export function SeoFaq({ items }: { items: { q: string; a: string }[] }) {
  const [open, setOpen] = useState<number | null>(0)
  return (
    <div className="sx-faq">
      {items.map((f, i) => (
        <div key={f.q} className={`sx-faq-item ${open === i ? 'is-open' : ''}`}>
          <button type="button" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
            {f.q}
            <Plus size={18} />
          </button>
          <div className="sx-faq-body"><p>{f.a}</p></div>
        </div>
      ))}
    </div>
  )
}

export function SeoFooter() {
  return (
    <footer className="sx-footer">
      <div>
        <Link to="/about" className="lp-brand"><Logo size="sm" linkable={false} /></Link>
        <span>临时分享文本和文件。</span>
      </div>
      <nav aria-label="页脚">
        <Link to="/">应用</Link>
        <Link to="/beam">Beam</Link>
        <Link to="/live">协作板</Link>
        <Link to="/guides">指南</Link>
        <Link to="/alternatives">对比</Link>
        <Link to="/about">关于</Link>
      </nav>
    </footer>
  )
}
