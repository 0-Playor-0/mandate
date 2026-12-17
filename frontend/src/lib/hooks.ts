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
