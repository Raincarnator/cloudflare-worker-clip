import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'

export default function ThemeToggle() {
  const [light, setLight] = useState(document.documentElement.dataset.theme === 'light')
  const label = light ? '切换到暗色主题' : '切换到亮色主题'
  function toggle() {
    const theme = light ? 'dark' : 'light'
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('clip-theme', theme) } catch { /* Storage may be disabled. */ }
    setLight(!light)
  }
  return (
    <button type="button" className="theme-toggle" onClick={toggle} title={label} aria-label={label}>
      {light ? <Moon size={18} /> : <Sun size={18} />}
    </button>
  )
}
