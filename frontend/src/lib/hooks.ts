import { useEffect, useState } from 'react'

/** Current time, refreshed every second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  return now
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const IDLE_MS = 2 * 60_000
const INPUT_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const

/** False while the browser tab is hidden or there has been no mouse, touch or keyboard input for two minutes. */
export function useActive(): boolean {
  const [active, setActive] = useState(() => !document.hidden)
  useEffect(() => {
    let idle: number | undefined
    const onInput = () => {
      if (document.hidden) return
      setActive(true)
      window.clearTimeout(idle)
      idle = window.setTimeout(() => setActive(false), IDLE_MS)
    }
    const onVisibility = () => (document.hidden ? setActive(false) : onInput()) // coming back counts as input
    for (const e of INPUT_EVENTS) window.addEventListener(e, onInput, { passive: true, capture: true })
    document.addEventListener('visibilitychange', onVisibility)
    onInput()
    return () => {
      window.clearTimeout(idle)
      for (const e of INPUT_EVENTS) window.removeEventListener(e, onInput, { capture: true })
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
  return active
}
