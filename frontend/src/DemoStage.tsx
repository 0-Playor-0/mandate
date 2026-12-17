// Autoplay demo that a room can follow: a visible cursor moves to each control, an orange ring marks it, and only
// then is the real control clicked. Knows nothing about the page: mark any element with data-demo="some-id", write
// a script of `say`, `click` and `hold` steps, and render <DemoStage view={demo.view} captionAbove="id" />. Any real click or key stops it.
import { Play } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Prose } from './ui'

const MOVE_MS = 600
const DWELL_MS = 1000 // the ring sits on the control this long before the click
const PRESS_MS = 350
const HOLD_MS = 1200

class Stopped extends Error {}

export interface DemoView {
  caption: string
  step: number // 0 before the first step
  total: number
  target: string | null // data-demo id the cursor is on
  pressing: boolean
}

export interface DemoTools {
  /** Caption for a numbered step; without a number the step stays the same. */
  say: (caption: string, step?: number) => void
  pause: (ms: number) => Promise<void>
  /** Waits for the page to reach a state; rejects after `ms`. */
  until: (ready: () => boolean, ms?: number) => Promise<void>
  /** Moves to the element marked data-demo={id}, rings it, then clicks it for real. Waits for it to be enabled. */
  click: (id: string) => Promise<void>
  /** Same, for a press-and-hold button. */
  hold: (id: string) => Promise<void>
  /** Ends the demo quietly, for errors the page already shows. */
  stop: () => never
}

const find = (id: string) => document.querySelector<HTMLElement>(`[data-demo="${id}"]`)
const usable = (id: string) => !!find(id)?.getClientRects().length && !find(id)!.matches(':disabled')

export function useDemo(onError: (message: string) => void) {
  const [view, setView] = useState<DemoView | null>(null)
  const run = useRef(0) // id of the current run; 0 means none

  const stop = useCallback(() => {
    run.current = 0
    setView(null)
  }, [])

  const running = view !== null
  useEffect(() => {
    if (!running) return
    // The script's own presses are synthetic, so only a person's input stops it.
    const onPointer = (e: PointerEvent) => { if (e.isTrusted) stop() }
    const onKey = (e: KeyboardEvent) => { if (e.isTrusted && !e.repeat) stop() }
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [running, stop])
  useEffect(() => () => { run.current = 0 }, [])

  async function start(total: number, script: (d: DemoTools) => Promise<void>) {
    if (run.current) return
    const id = (run.current = Date.now())
    const check = () => { if (run.current !== id) throw new Stopped() }
    const patch = (p: Partial<DemoView>) => { check(); setView((v) => v && { ...v, ...p }) }
    const pause = async (ms: number) => {
      await new Promise((r) => setTimeout(r, ms))
      check()
    }
    const until = async (ready: () => boolean, ms = 20_000) => {
      const end = Date.now() + ms
      await pause(60) // let the last state change render first
      while (!ready()) {
        if (Date.now() > end) throw new Error('The page took too long to respond.')
        await pause(60)
      }
    }
    const act = async (target: string, press: (el: HTMLElement) => Promise<void>) => {
      await until(() => usable(target))
      // On narrow pages everything scrolls together, so centre it to keep its result in view.
      find(target)!.scrollIntoView({ block: window.innerWidth < 1024 ? 'center' : 'nearest' })
      patch({ target, pressing: false })
      await pause(MOVE_MS + DWELL_MS)
      await until(() => usable(target))
      patch({ pressing: true })
      await press(find(target)!)
      patch({ target: null, pressing: false })
    }
    setView({ caption: 'Starting…', step: 0, total, target: null, pressing: false })
    try {
      await script({
        say: (caption, step) => patch(step === undefined ? { caption } : { caption, step }),
        pause,
        until,
        click: (t) => act(t, async (el) => { el.click(); await pause(PRESS_MS) }),
        hold: (t) => act(t, async (el) => {
          const fire = (type: string) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: 'mouse' }))
          fire('pointerdown')
          try { await pause(HOLD_MS) } finally { fire('pointerup') }
        }),
        stop: () => { throw new Stopped() },
      })
    } catch (e) {
      if (!(e instanceof Stopped)) onError((e as Error).message)
    } finally {
      if (run.current === id) stop()
    }
  }

  return { view, running, start }
}

/** The cursor, the ring and the caption bar. Never takes clicks. */
export function DemoStage({ view, captionAbove }: { view: DemoView | null; captionAbove: string }) {
  return view && <Stage view={view} captionAbove={captionAbove} />
}

/** The caption floats just above the element marked data-demo={captionAbove}, centred on it; at the top if that is off screen. */
function Stage({ view: { caption, step, total, target, pressing }, captionAbove }: { view: DemoView; captionAbove: string }) {
  const cursor = useRef<HTMLDivElement>(null)
  const ring = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  // Follow the element itself: the page can reflow while the cursor is on it.
  useEffect(() => {
    let frame = 0
    const follow = () => {
      const a = find(captionAbove)?.getBoundingClientRect()
      if (a && bar.current) {
        const top = a.top - bar.current.offsetHeight - 10
        const seen = top > 0 && a.top <= window.innerHeight
        Object.assign(bar.current.style, { left: `${a.left}px`, width: `${a.width}px`, top: `${seen ? top : 8}px` })
      }
      const r = target && find(target)?.getBoundingClientRect()
      if (r && cursor.current && ring.current) {
        cursor.current.style.transform = `translate(${r.left + r.width * 0.6}px, ${r.top + r.height * 0.6}px)`
        Object.assign(ring.current.style, { left: `${r.left - 5}px`, top: `${r.top - 5}px`, width: `${r.width + 10}px`, height: `${r.height + 10}px` })
      }
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [target, captionAbove])

  return (
    <div className="pointer-events-none fixed inset-0 z-[100]">
      <div ref={ring} aria-hidden="true" className={cn('absolute rounded-lg border-2 border-[#ef8f49] bg-[#ef8f49]/10 transition-opacity delay-300 duration-300', !target && 'opacity-0 delay-0')}>
        {pressing && <span className="absolute -inset-0.5 animate-ping rounded-lg border-2 border-[#ef8f49] motion-reduce:animate-none" />}
      </div>
      <div ref={cursor} aria-hidden="true" className="absolute top-0 left-0 transition-transform ease-in-out motion-reduce:transition-none"
           style={{ transform: 'translate(50vw, 50vh)', transitionDuration: `${MOVE_MS}ms` }}>
        <svg viewBox="0 0 24 24" className={cn('size-8 drop-shadow-[0_2px_4px_#000] transition-transform duration-150', pressing && 'scale-80')}>
          <path d="M3 2l7.5 19 2.6-7.4L20.5 11z" fill="#fff" stroke="#18191e" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      </div>
      <div ref={bar} role="status" className="absolute flex justify-center px-4">
        <p className="rounded-md border border-[#ef8f49] bg-background px-4 py-1.5 text-center text-base shadow-[0_4px_20px_#000]">
          {step > 0 && <><span className="font-semibold text-[#ef8f49]">Step {step}/{total}</span> <span className="text-muted-foreground">·</span> </>}
          <span className="font-medium"><Prose>{caption}</Prose></span>
          <span className="ml-3 text-xs whitespace-nowrap text-muted-foreground">Click or press any key to stop</span>
        </p>
      </div>
    </div>
  )
}

export interface DemoLaunch { start: () => void; disabled: boolean }

export function DemoButton({ demo, className }: { demo: DemoLaunch; className?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className={className} disabled={demo.disabled} onClick={demo.start}>
      <Play aria-hidden="true" className="fill-current text-brand" /> Run the demo
    </Button>
  )
}
