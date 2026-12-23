import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Check } from 'lucide-react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import Logo from '../components/Logo'
import HeroCubes from '../components/HeroCubes'
import LandingSections from '../components/LandingSections'
import { useSeo } from '../lib/useSeo'
import '../styles/landing.css'
import '../styles/landing-sections.css'

export default function AboutPage() {
  useSeo({
    title: 'Clip - 快速分享文本和文件',
    description: '自定义短链接，临时分享文本和文件，支持加密和实时协作。',
    canonicalUrl: 'https://cloudflare-worker-clip.225320299.workers.dev/about',
  })

  const rootRef = useRef<HTMLDivElement>(null)

  // Smooth, eased scrolling for the wheel and for the nav links. Skipped when the visitor asks for less motion.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const lenis = new Lenis({ duration: 1.15 })
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="#"]')
      const target = link ? document.querySelector<HTMLElement>(link.getAttribute('href') ?? '') : null
      if (!link || !target) return
      e.preventDefault()
      lenis.scrollTo(target.getBoundingClientRect().top + window.scrollY - 72, { duration: 1.4 })
      history.replaceState(null, '', link.getAttribute('href'))
    }
    document.addEventListener('click', onClick)
    lenis.on('scroll', ScrollTrigger.update)
    const tick = (time: number) => lenis.raf(time * 1000)
    gsap.ticker.add(tick)
    gsap.ticker.lagSmoothing(0)
    return () => {
      document.removeEventListener('click', onClick)
      gsap.ticker.remove(tick)
      lenis.destroy()
    }
  }, [])

  useEffect(() => {
    const ctx = gsap.context(() => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        gsap.set('.lp-reveal, .lp-nav', { opacity: 1, y: 0 })
        return
      }
      gsap.from('.lp-nav', { y: -40, opacity: 0, duration: 1.1, ease: 'expo.out', delay: 0.1 })
      gsap.from('.lp-reveal', {
        y: 36,
        opacity: 0,
        filter: 'blur(10px)',
        clearProps: 'filter,transform,opacity',
        duration: 1.2,
        ease: 'expo.out',
        stagger: 0.12,
        delay: 0.05,
      })
    }, rootRef)
    return () => ctx.revert()
  }, [])

  return (
    <div ref={rootRef} className="lp-page">
    <div className="lp">
      <HeroCubes />

      <nav className="lp-nav" aria-label="主导航">
        <Link to="/about" className="lp-brand"><Logo size="sm" linkable={false} /></Link>
        <a href="#film">短片</a>
        <a href="#features">功能</a>
        <a href="#beam">Beam</a>
        <a href="#compare">对比</a>
        <a href="#faq">常见问题</a>
        <Link to="/live">协作板</Link>
        <a href="https://github.com/WillyEverGreen/clip" target="_blank" rel="noreferrer">GitHub</a>
        <Link to="/" className="lp-nav-cta">打开应用</Link>
      </nav>

      <header className="lp-hero">
        <h1 className="lp-reveal">
          文本和文件，
          <br />
          <span>一个链接即可分享</span>
        </h1>
        <p className="lp-reveal">
          粘贴文字或拖入文件，几秒钟即可生成链接。支持加密、定时删除和多人协作。
        </p>
        <div className="lp-reveal lp-actions">
          <Link to="/" className="lp-btn lp-btn-primary">创建分享</Link>
          <Link to="/live" className="lp-btn lp-btn-ghost">开启协作板</Link>
        </div>
        <ul className="lp-reveal lp-trust" aria-label="为什么选择 Clip">
          <li><Check size={14} /> 免费</li>
          <li><Check size={14} /> 无需注册</li>
          <li><Check size={14} /> 支持密码保护</li>
        </ul>
        <p className="lp-reveal lp-beam-hint">想发送超大文件？ <Link to="/beam">试试浏览器直传 <ArrowRight size={14} /></Link></p>
      </header>
    </div>
    <LandingSections />
    </div>
  )
}
