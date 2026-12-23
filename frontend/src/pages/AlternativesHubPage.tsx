import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { SeoNav, SeoFooter } from '../components/SeoLayout'
import { useSeo } from '../lib/useSeo'
import ALTERNATIVES from '../lib/alternatives.json'
import '../styles/landing.css'
import '../styles/landing-sections.css'
import '../styles/alternative.css'

export default function AlternativesHubPage() {
  const items = Object.values(ALTERNATIVES)

  useSeo({
    title: 'Clip 与同类工具对比',
    description: '对比 Clip、Clip Beam 和其他文件分享工具。',
    canonicalUrl: 'https://cloudflare-worker-clip.225320299.workers.dev/alternatives',
  })

  return (
    <div className="alt-page">
      <SeoNav />

      <header className="alt-hero">
        <span className="sx-eyebrow">工具对比</span>
        <h1>Clip 与常用文件和文本分享工具</h1>
        <p>比较文件大小限制、客户端加密和隐私保护。</p>
        <div className="lp-actions">
          <Link to="/" className="lp-btn lp-btn-primary">创建分享 <ArrowRight size={16} /></Link>
          <Link to="/beam" className="lp-btn lp-btn-ghost">打开 Clip Beam</Link>
        </div>
      </header>

      <section className="sx-section">
        <div className="hub-grid">
          {items.map((item) => (
            <Link key={item.path} to={item.path} className="sx-card hub-card">
              <div className="sx-card-glow" />
              <span className="hub-eyebrow">{item.eyebrow}</span>
              <h2>{item.h1}</h2>
              <p>{item.description}</p>
              <span className="hub-link">查看对比 <ArrowRight size={14} /></span>
            </Link>
          ))}
        </div>
      </section>

      <section className="sx-cta">
        <div className="sx-cta-glow" />
        <h2>几秒钟即可分享。</h2>
        <p>无需账号、排队或邮箱。</p>
        <div className="lp-actions">
          <Link to="/" className="lp-btn lp-btn-primary">创建分享 <ArrowRight size={16} /></Link>
          <Link to="/beam" className="lp-btn lp-btn-ghost">使用 Beam 发送</Link>
        </div>
      </section>

      <SeoFooter />
    </div>
  )
}
