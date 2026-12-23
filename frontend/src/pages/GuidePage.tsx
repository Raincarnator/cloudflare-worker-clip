import { Link, useParams } from 'react-router-dom'
import { ArrowRight, Check } from 'lucide-react'
import { SeoNav, SeoFaq, SeoFooter } from '../components/SeoLayout'
import { useSeo } from '../lib/useSeo'
import GUIDES from '../lib/guides.json'
import ExpiredPage from './ExpiredPage'
import '../styles/landing.css'
import '../styles/landing-sections.css'
import '../styles/alternative.css'

function GuidesHub() {
  useSeo({
    title: '文件分享与隐私指南 - Clip',
    description: '了解如何免登录分享超大文件。',
    canonicalUrl: 'https://cloudflare-worker-clip.225320299.workers.dev/guides',
  })

  return (
    <div className="alt-page">
      <SeoNav />

      <header className="alt-hero">
        <span className="sx-eyebrow">使用指南</span>
        <h1>文件分享、点对点传输与隐私指南</h1>
        <p>了解如何传输大文件、保护隐私并使用 Clip。</p>
        <div className="lp-actions">
          <Link to="/" className="lp-btn lp-btn-primary">创建分享 <ArrowRight size={16} /></Link>
          <Link to="/beam" className="lp-btn lp-btn-ghost">打开 Clip Beam</Link>
        </div>
      </header>

      <section className="sx-section">
        <div className="hub-grid">
          {GUIDES.map((g) => (
            <Link key={g.slug} to={`/guides/${g.slug}`} className="sx-card hub-card">
              <div className="sx-card-glow" />
              <span className="hub-eyebrow">{g.eyebrow}</span>
              <h2>{g.h1}</h2>
              <p>{g.description}</p>
              <span className="hub-link">阅读指南 <ArrowRight size={14} /></span>
            </Link>
          ))}
        </div>
      </section>

      <section className="sx-cta">
        <div className="sx-cta-glow" />
        <h2>不用再给自己发邮件传文件了。</h2>
        <p>打开 Clip，几秒钟即可获得分享链接。</p>
        <div className="lp-actions">
          <Link to="/" className="lp-btn lp-btn-primary">创建分享 <ArrowRight size={16} /></Link>
          <Link to="/live" className="lp-btn lp-btn-ghost">开启协作板</Link>
        </div>
      </section>

      <SeoFooter />
    </div>
  )
}

export default function GuidePage({ slugOverride }: { slugOverride?: string }) {
  const params = useParams<{ slug?: string }>()
  const slug = slugOverride ?? params.slug

  if (!slug) return <GuidesHub />

  const guide = GUIDES.find((g) => g.slug === slug)
  if (!guide) return <ExpiredPage />

  return <SingleGuideView guide={guide} />
}

function SingleGuideView({ guide }: { guide: (typeof GUIDES)[number] }) {
  useSeo({
    title: guide.title,
    description: guide.description,
    canonicalUrl: guide.canonical,
  })

  return (
    <div className="alt-page">
      <SeoNav />

      <header className="alt-hero">
        <span className="sx-eyebrow">{guide.eyebrow}</span>
        <h1>{guide.h1}</h1>
        <p>{guide.intro}</p>
        <div className="lp-actions">
          <Link to={guide.ctaPath} className="lp-btn lp-btn-primary">{guide.ctaLabel} <ArrowRight size={16} /></Link>
          <Link to="/guides" className="lp-btn lp-btn-ghost">全部指南</Link>
        </div>
      </header>

      <section className="sx-section sx-section-narrow">
        <div className="sx-card guide-highlights">
          <div className="sx-card-glow" />
          <h2>要点</h2>
          <ul>
            {guide.highlights.map((item) => (
              <li key={item}><Check size={15} /> <span>{item}</span></li>
            ))}
          </ul>
        </div>
      </section>

      {guide.sections.map((sec) => (
        <section key={sec.heading} className="sx-section sx-section-narrow guide-body">
          <h2>{sec.heading}</h2>
          {sec.paragraphs.map((p) => (
            <p key={p}>{p}</p>
          ))}
        </section>
      ))}

      <section className="sx-section sx-section-narrow">
        <div className="sx-head">
          <span className="sx-eyebrow">相关阅读</span>
          <h2>继续探索</h2>
        </div>
        <div className="guide-related">
          {guide.related.map((r) => (
            <Link key={r.path} to={r.path} className="guide-related-pill">
              {r.label} <ArrowRight size={14} />
            </Link>
          ))}
        </div>
      </section>

      <section className="sx-section sx-section-narrow" id="faq">
        <div className="sx-head">
          <span className="sx-eyebrow">常见问题</span>
          <h2>常见问题 <em>解答</em></h2>
        </div>
        <SeoFaq items={guide.faq} />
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
