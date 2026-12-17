// Press and hold for one second to confirm. Works with mouse, touch and Space/Enter; letting go early cancels.
import { animate, motion, useMotionValue, type AnimationPlaybackControls } from 'motion/react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { reducedMotion } from '@/lib/hooks'

const HOLD_S = 1

export function HoldButton({ label, busyLabel, busy, disabled, onConfirm, demoId }: { label: string; busyLabel: string; busy: boolean; disabled: boolean; onConfirm: () => void; demoId?: string }) {
  const ring = useMotionValue(0)
  const run = useRef<AnimationPlaybackControls | null>(null)
  const [holding, setHolding] = useState(false)

  const cancel = () => {
    if (!run.current) return
    run.current.stop()
    run.current = null
    setHolding(false)
    ring.set(0)
  }
  const start = () => {
    if (run.current || disabled) return
    setHolding(true)
    // Reduced motion: same hold, but the ring stays still and only the label changes.
    const still = reducedMotion()
    run.current = animate(0, 1, {
      duration: HOLD_S, ease: 'linear',
      onUpdate: (v) => { if (!still) ring.set(v) },
      onComplete: () => {
        run.current = null
        setHolding(false)
        ring.set(0)
        onConfirm()
      },
    })
  }
  useEffect(() => () => run.current?.stop(), [])

  const isKey = (e: KeyboardEvent) => e.key === ' ' || e.key === 'Enter'
  return (
    <Button
      type="button" size="lg" data-demo={demoId} disabled={disabled} className="touch-none select-none"
      onPointerDown={(e) => { if (e.button === 0) start() }} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()} onBlur={cancel}
      onKeyDown={(e) => { if (isKey(e)) { e.preventDefault(); if (!e.repeat) start() } }}
      onKeyUp={(e) => { if (isKey(e)) { e.preventDefault(); cancel() } }}
      // A click with no pointer behind it comes from assistive technology, which can't hold a button.
      onClick={(e) => { if (e.detail === 0 && !holding) onConfirm() }}
    >
      <svg viewBox="0 0 20 20" className="size-5 -rotate-90" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3">
        <circle cx="10" cy="10" r="7.5" opacity="0.3" />
        {busy ? <circle cx="10" cy="10" r="7.5" /> : holding && <motion.circle cx="10" cy="10" r="7.5" style={{ pathLength: ring }} />}
      </svg>
      {busy ? busyLabel : holding ? 'Keep holding…' : label}
    </Button>
  )
}
