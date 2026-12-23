import { Fragment, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { gsap } from 'gsap'
import Logo from './Logo'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import {
  Link2, Quote, Zap, Lock, Timer, FileUp, Terminal, ArrowRight, Plus, Check, Copy,
  ClipboardPaste, Share2, Flame, Code2, QrCode, Radio, ShieldCheck, RotateCcw, Users, Play, X,
} from 'lucide-react'

import FAQ from '../lib/faq.json'

gsap.registerPlugin(ScrollTrigger)

const MARQUEE = [
  '代码片段', 'Markdown 笔记', '截图', 'PDF 文档', 'ZIP 压缩包', '密码和密钥',
  'KaTeX 数学公式', '语音备忘', '会议链接', '实验文件', '作业',
]

function Spotlight({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`)
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`)
  }
  return (
    <div className={`sx-card ${className}`} onPointerMove={onMove}>
      <div className="sx-card-glow" />
      {children}
    </div>
  )
}

function UrlMock() {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const slug = 'my-notes'
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = slug; return }
    const o = { n: 0 }
    const tw = gsap.to(o, {
      n: slug.length, duration: 1.6, ease: 'none', repeat: -1, repeatDelay: 2.2,
      onUpdate: () => { el.textContent = slug.slice(0, Math.round(o.n)) },
      scrollTrigger: { trigger: el, start: 'top 90%', toggleActions: 'play pause resume pause' },
    })
    return () => { tw.scrollTrigger?.kill(); tw.kill() }
  }, [])
  return (
    <div className="mock-url">
      <Link2 size={15} />
      <span className="mock-url-host">cloudflare-worker-clip.225320299.workers.dev/</span>
      <span ref={ref} className="mock-url-slug" />
      <i className="mock-caret" />
      <span className="mock-url-btn"><Copy size={13} /> 复制</span>
    </div>
  )
}

function Ring() {
  return (
    <div className="mock-ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="42" className="ring-bg" />
        <circle cx="50" cy="50" r="42" className="ring-fg" />
      </svg>
      <div><b>06:00:00</b><span>后自动删除</span></div>
    </div>
  )
}

function Faq() {
  const [open, setOpen] = useState<number | null>(0)
  return (
    <div className="sx-faq">
      {FAQ.map((f, i) => (
        <Fragment key={f.q}>
          {(i === 0 || FAQ[i - 1].group !== f.group) && (
            <h3 className="sx-faq-group">
              {f.group}
              {f.group === 'Clip Beam' && <Link to="/beam">打开 Clip Beam <ArrowRight size={14} /></Link>}
            </h3>
          )}
          <div className={`sx-faq-item sx-reveal ${open === i ? 'is-open' : ''}`}>
            <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}>
              {f.q}
              <Plus size={18} />
            </button>
            <div className="sx-faq-body"><p>{f.a}</p></div>
          </div>
        </Fragment>
      ))}
    </div>
  )
}

export default function LandingSections() {
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const hash = window.location.hash
    if (!/^#[a-z-]+$/.test(hash)) return
    const id = window.setTimeout(() => document.querySelector(hash)?.scrollIntoView({ block: 'start' }), 350)
    return () => clearTimeout(id)
  }, [])

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.current?.querySelectorAll<HTMLElement>('.sx-reveal').forEach(el => { el.style.opacity = '1' })
      return
    }
    let ctx: gsap.Context | undefined
    // Set up the scroll animations once the first screen has painted, so they do not delay it
    const start = () => ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>('.sx-reveal').forEach(el => {
        gsap.from(el, {
          y: 40, opacity: 0, filter: 'blur(8px)', duration: 1, ease: 'expo.out', clearProps: 'filter,transform,opacity',
          scrollTrigger: { trigger: el, start: 'top 88%', once: true },
        })
      })
      gsap.from('.sx-step-line i', {
        scaleX: 0, transformOrigin: 'left center', duration: 1.6, ease: 'power3.inOut',
        scrollTrigger: { trigger: '.sx-steps', start: 'top 75%', once: true },
      })
      gsap.from('.mock-cursor', {
        scale: 0, opacity: 0, duration: 0.6, stagger: 0.25, ease: 'back.out(2)',
        scrollTrigger: { trigger: '.mock-pad', start: 'top 85%', once: true },
      })
      gsap.to('.mock-cursor-a', { x: 70, y: 16, duration: 3.2, yoyo: true, repeat: -1, ease: 'sine.inOut' })
      gsap.to('.mock-cursor-b', { x: -60, y: 26, duration: 3.8, yoyo: true, repeat: -1, ease: 'sine.inOut' })
      gsap.to('.sx-cta-glow', {
        scale: 1.12, opacity: 0.8, duration: 4, yoyo: true, repeat: -1, ease: 'sine.inOut',
      })
    }, root)
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void }
    const id = w.requestIdleCallback ? w.requestIdleCallback(start, { timeout: 1200 }) : window.setTimeout(start, 400)
    return () => {
      if (w.requestIdleCallback) w.cancelIdleCallback?.(id)
      else clearTimeout(id)
      ctx?.revert()
    }
  }, [])

  return (
    <div className="sx" ref={root}>
      {/* ── Marquee ─────────────────────────────────────────────── */}
      <section className="sx-marquee" aria-label="大家都在分享什么">
        <div className="sx-marquee-track">
          {[...MARQUEE, ...MARQUEE].map((m, i) => (
            <span key={i}><i /> {m}</span>
          ))}
        </div>
      </section>

      {/* ── Product film ────────────────────────────────────────── */}
      <section className="sx-section sx-film" id="film">
        <div className="sx-head sx-reveal">
          <span className="sx-eyebrow"><Play size={12} /> 产品短片</span>
          <h2>看看 Clip <em>怎么用</em></h2>
          <p>从粘贴代码到直传大文件，一部带旁白和字幕的短片带你了解 Clip。</p>
        </div>
        <div className="sx-film-frame sx-reveal">
          <video controls playsInline preload="metadata" poster="/film-poster.jpg" aria-label="Clip 产品短片">
            <source src="/film.mp4" type="video/mp4" />
            浏览器无法播放此视频。 <a href="/film.mp4">下载视频</a>.
          </video>
        </div>
      </section>

      {/* ── Bento features ──────────────────────────────────────── */}
      <section className="sx-section" id="features">
        <div className="sx-head sx-reveal">
          <span className="sx-eyebrow">功能</span>
          <h2>轻松在设备之间<br /><em>传递内容</em></h2>
          <p>无需安装或登录，在不同屏幕之间快速分享。</p>
        </div>

        <div className="sx-bento">
          <Spotlight className="a-url sx-reveal">
            <div className="sx-ico"><Link2 size={18} /></div>
            <h3>自定义短链接</h3>
            <p>自己取一个好记的网址，或让 Clip 自动生成。</p>
            <UrlMock />
          </Spotlight>

          <Spotlight className="a-pad sx-reveal">
            <div className="sx-ico"><Zap size={18} /></div>
            <h3>实时协作板</h3>
            <p>多人同步输入、分享文件，手机扫码即可加入。</p>
            <div className="mock-pad">
              <div className="mock-pad-bar"><i /><i /><i /><span>/live/study-group</span></div>
              <div className="mock-pad-body">
                <p><b>实验四笔记</b></p>
                <p>- 令牌在 24 小时后过期</p>
                <p>- 在这里上传数据集</p>
                <span className="mock-cursor mock-cursor-a"><em>Aarav</em></span>
                <span className="mock-cursor mock-cursor-b"><em>你</em></span>
              </div>
              <div className="mock-qr"><QrCode size={16} /> 扫码加入</div>
            </div>
          </Spotlight>

          <Spotlight className="a-lock sx-reveal">
            <div className="sx-ico"><Lock size={18} /></div>
            <h3>零知识加密</h3>
            <p>浏览器使用 PBKDF2 和 AES-256-GCM 加密，密码由你保管。</p>
            <div className="mock-lock">
              <Lock size={16} />
              <span>••••••••••</span>
              <b>AES-256</b>
            </div>
          </Spotlight>

          <Spotlight className="a-ring sx-reveal">
            <div className="sx-ico"><Timer size={18} /></div>
            <h3>到期自动删除</h3>
            <p>有效期从 10 分钟到 30 天，也可永久保留文本。</p>
            <Ring />
          </Spotlight>

          <Spotlight className="a-files sx-reveal">
            <div className="sx-ico"><FileUp size={18} /></div>
            <h3>一个链接分享多个文件</h3>
            <p>把文件拖到同一链接下，稍后还可以追加。</p>
            <div className="mock-files">
              <span>report.pdf</span><span>diagram.png</span><span>dataset.zip</span>
            </div>
          </Spotlight>

          <Spotlight className="a-term sx-reveal">
            <div className="sx-ico"><Terminal size={18} /></div>
            <h3>支持终端操作</h3>
            <p>一条命令下载文本、文件或整个 ZIP 包。</p>
            <pre className="mock-term"><code><span className="t-dim">$</span> curl -sL cloudflare-worker-clip.225320299.workers.dev/r/<span className="t-hl">my-notes</span>{'\n'}<span className="t-dim">实验四笔记{'\n'}- 令牌在 24 小时后过期</span></code></pre>
          </Spotlight>
        </div>
      </section>

      {/* ── Clip Beam ───────────────────────────────────────────── */}
      <section className="sx-section" id="beam">
        <div className="sx-beam">
          <div className="sx-beam-copy sx-reveal">
            <span className="sx-eyebrow"><Radio size={12} /> Clip Beam</span>
            <h2>大文件，<br /><em>浏览器之间直接传</em></h2>
            <p>
              无需上传到服务器。分享六位配对码、二维码，或选择附近设备。
            </p>
            <ul className="sx-beam-points">
              <li><Users size={16} /><span><b>同时发送给多人</b> 连接期间随时追加文件，对方可以逐个接收或全部接收。</span></li>
              <li><RotateCcw size={16} /><span><b>断点续传</b> 断线后自动重连，从上次中断的位置继续。</span></li>
              <li><ShieldCheck size={16} /><span><b>接收后自动校验</b> 逐个文件进行 SHA-256 校验，实时显示速度和剩余时间。</span></li>
            </ul>
            <div className="lp-actions">
              <Link to="/beam" className="lp-btn lp-btn-primary">打开 Clip Beam <ArrowRight size={16} /></Link>
              <span className="sx-beam-note">Chrome 和 Edge 支持数 GB 的文件。传输期间双方都要保持页面打开。</span>
            </div>
          </div>

          <Spotlight className="sx-beam-card sx-reveal">
            <div className="sx-beam-peers">
              <div className="sx-beam-peer"><span className="sx-beam-av">🦊</span><b>Aarav</b><em>正在发送</em></div>
              <div className="sx-beam-wire" aria-hidden="true"><i /><i /><i /></div>
              <div className="sx-beam-peer"><span className="sx-beam-av">🐼</span><b>你</b><em>正在接收</em></div>
            </div>
            <div className="sx-beam-file">
              <div className="sx-beam-file-head"><FileUp size={16} /><span>design-assets.zip</span><em>3.2 GB</em></div>
              <div className="sx-beam-bar"><i /></div>
              <div className="sx-beam-stats"><span>68%</span><span>84 MB/s</span><span>剩余 0:42</span></div>
            </div>
            <div className="sx-beam-foot">
              <div className="sx-beam-pin"><small>PIN</small><b>482 916</b></div>
              <div className="sx-beam-live"><i /> 已连接 2 人</div>
            </div>
          </Spotlight>
        </div>
      </section>

      {/* ── How it works ────────────────────────────────────────── */}
      <section className="sx-section" id="how">
        <div className="sx-head sx-reveal">
          <span className="sx-eyebrow">使用方法</span>
          <h2>只需三步， <em>十秒内完成</em></h2>
        </div>
        <div className="sx-steps">
          <div className="sx-step-line"><i /></div>
          {[
            { i: ClipboardPaste, t: '粘贴或拖放', d: '支持文本、Markdown、代码和文件，也能用 Ctrl+V 粘贴截图。' },
            { i: Share2, t: '生成链接', d: '自定义网址、设置密码和有效期。' },
            { i: Flame, t: '随处打开', d: '使用浏览器或终端访问，到期自动删除。' },
          ].map((s, n) => (
            <div className="sx-step sx-reveal" key={s.t}>
              <div className="sx-step-n"><s.i size={20} /><span>0{n + 1}</span></div>
              <h3>{s.t}</h3>
              <p>{s.d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Comparison Matrix ───────────────────────────────────── */}
      <section className="sx-section" id="compare">
        <div className="sx-head sx-reveal">
          <span className="sx-eyebrow">功能对比</span>
          <h2>为什么选择 <em>Clip 分享</em></h2>
          <p>无需注册，支持点对点文件直传。</p>
        </div>
        <div className="sx-compare-wrap sx-reveal">
          <table className="sx-compare-table">
            <thead>
              <tr>
                <th>功能</th>
                <th className="sx-col-clip-head">Clip</th>
                <th>WeTransfer</th>
                <th>Google Drive</th>
                <th>Pastebin</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>是否需要账号</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><X size={13} strokeWidth={2.5} style={{ color: 'var(--mono-71717a)' }} /> 无需账号</span></td>
                <td><span className="sx-cell-dim">可选 / 邮箱</span></td>
                <td><span className="sx-cell-dim">需要账号</span></td>
                <td><span className="sx-cell-dim">可选</span></td>
              </tr>
              <tr>
                <td>自定义网址</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><Link2 size={13} /> 随时自定义路径（/my-link）</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 仅随机网址</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 仅随机 ID</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 仅随机网址</span></td>
              </tr>
              <tr>
                <td>文件大小限制</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><Zap size={13} /> 不限大小（Clip Beam 点对点）</span></td>
                <td><span className="sx-cell-dim">免费上限 2 GB</span></td>
                <td><span className="sx-cell-dim">共享 15 GB 配额</span></td>
                <td><span className="sx-cell-dim">512 KB（仅文本）</span></td>
              </tr>
              <tr>
                <td>端到端加密</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><Lock size={13} /> 浏览器内 AES-256-GCM 加密</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 服务器未加密</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 服务器可访问</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 明文</span></td>
              </tr>
              <tr>
                <td>实时协作</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><Radio size={13} /> 协作板和手机扫码</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 无</span></td>
                <td><span className="sx-cell-dim">需要 Google 文档</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 无</span></td>
              </tr>
              <tr>
                <td>保留时间</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><Timer size={13} /> 文件 2 小时 / 文本 10 分钟至 30 天</span></td>
                <td><span className="sx-cell-dim">7 天</span></td>
                <td><span className="sx-cell-dim">永久存储</span></td>
                <td><span className="sx-cell-dim">公开归档</span></td>
              </tr>
              <tr>
                <td>终端访问</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><Terminal size={13} /> 直接使用 curl</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 无</span></td>
                <td><span className="sx-cell-dim"><X size={13} strokeWidth={2} /> 复杂的 API</span></td>
                <td><span className="sx-cell-dim">需要 API 密钥</span></td>
              </tr>
              <tr>
                <td>费用</td>
                <td className="sx-col-clip"><span className="sx-cell-val"><Check size={13} strokeWidth={2.5} /> 免费开源</span></td>
                <td><span className="sx-cell-dim">大文件每月 12 美元起</span></td>
                <td><span className="sx-cell-dim">分级付费订阅</span></td>
                <td><span className="sx-cell-dim">付费专业版</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* ── FAQ ─────────────────────────────────────────────────── */}
      <section className="sx-section sx-section-narrow" id="faq">
        <div className="sx-head sx-reveal">
          <span className="sx-eyebrow">常见问题</span>
          <h2>常见问题 <em>解答</em></h2>
        </div>
        <Faq />
      </section>

      {/* ── CTA ─────────────────────────────────────────────────── */}
      <section className="sx-cta sx-reveal">
        <div className="sx-cta-glow" />
        <h2>不用再给自己发邮件传文件了。</h2>
        <p>打开 Clip，几秒钟就能获得分享链接。</p>
        <div className="lp-actions">
          <Link to="/" className="lp-btn lp-btn-primary">创建分享 <ArrowRight size={16} /></Link>
          <Link to="/live" className="lp-btn lp-btn-ghost">开启协作板</Link>
        </div>
        <span className="sx-cta-note"><Check size={14} /> 免费 · 无需账号 · 开源</span>
      </section>

      {/* ── Footer ──────────────────────────────────────────────── */}
      <footer className="sx-footer">
        <div>
          <Link to="/about" className="lp-brand"><Logo size="sm" linkable={false} /></Link>
          <span>临时分享文本和文件。</span>
        </div>
        <nav aria-label="页脚">
          <Link to="/">应用</Link>
          <Link to="/live">协作板</Link>
          <Link to="/guides">指南</Link>
          <Link to="/alternatives">对比</Link>
          <a href="https://github.com/WillyEverGreen/clip" target="_blank" rel="noreferrer"><Code2 size={15} /> GitHub</a>
          <a href="https://github.com/Chronos778/quotes_api" target="_blank" rel="noreferrer"><Quote size={15} /> 语录 API</a>
        </nav>
      </footer>
    </div>
  )
}
