import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { SeoNav, SeoFaq, SeoFooter } from '../components/SeoLayout'
import { useSeo } from '../lib/useSeo'
import ALTERNATIVES from '../lib/alternatives.json'
import '../styles/landing.css'
import '../styles/landing-sections.css'
import '../styles/alternative.css'

export type AlternativeKind = keyof typeof ALTERNATIVES

export default function AlternativePage({ kind }: { kind: AlternativeKind }) {
  const data = ALTERNATIVES[kind]

  useSeo({
    title: data.seoTitle,
    description: data.description,
    canonicalUrl: data.canonical,
  })

  return (
    <div className="alt-page">
      <SeoNav />

      <header className="alt-hero">
        <span className="sx-eyebrow">{data.eyebrow}</span>
        <h1>{data.h1}</h1>
        <p>{data.intro}</p>
        <div className="lp-actions">
          <Link to="/" className="lp-btn lp-btn-primary">创建分享 <ArrowRight size={16} /></Link>
          <Link to="/beam" className="lp-btn lp-btn-ghost">打开 Clip Beam</Link>
        </div>
      </header>

      <section className="sx-section" id="compare">
        <div className="sx-head">
          <span className="sx-eyebrow">并排对比</span>
          <h2>功能 <em>对比</em></h2>
          <p>各有优势，请按实际需求选择。</p>
        </div>
        <div className="sx-compare-wrap">
          <table className="sx-compare-table">
            <thead>
              <tr>
                <th>功能</th>
                <th className="sx-col-clip-head">{data.columns.clip}</th>
                <th>{data.columns.other}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.feature}>
                  <td>{row.feature}</td>
                  <td className="sx-col-clip"><span className="sx-cell-val">{row.clip}</span></td>
                  <td><span className="sx-cell-dim">{row.other}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="alt-crosslink">
          延伸阅读 <Link to={data.crossLink.path}>{data.crossLink.label}</Link> 或浏览 <Link to="/alternatives">全部 13 篇对比</Link>.
        </p>
      </section>

      <section className="sx-section sx-section-narrow">
        <div className="sx-head">
          <span className="sx-eyebrow">简要结论</span>
          <h2>{data.whenOtherTitle}</h2>
        </div>
        <div className="alt-prose">
          <ul>
            {data.whenOther.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="sx-section sx-section-narrow" id="faq">
        <div className="sx-head">
          <span className="sx-eyebrow">常见问题</span>
          <h2>常见问题 <em>解答</em></h2>
        </div>
        <SeoFaq items={data.faq} />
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
