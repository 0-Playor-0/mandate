// Guided tour: a visible cursor moves to each real control, an orange ring marks it, and the real control is clicked.
// The tour then waits on a card until the visitor presses Next. Knows nothing about the page: mark elements with
// data-demo="some-id" and pass steps that click and then describe what came back. Only Exit or Esc ends it.
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Play, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { istClock } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Narration } from './narration'
import { Prose, SourceTag } from './ui'

const MOVE_MS = 600
const DWELL_MS = 1000 // the ring sits on the control this long before the click
const PRESS_MS = 350
const HOLD_MS = 1200
const GAP_PX = 44 // how far above the bottom panel's tabs the card's top edge sits
const SKIPPED: Narration = { title: 'Skipped', happened: 'You skipped this step, so there is no result to show.', matters: 'Press Next to carry on.' }

class Stopped extends Error {}

export interface TourTools {
  say: (caption: string) => void
  pause: (ms: number) => Promise<void>
  /** Waits for the page to reach a state; rejects after `ms`. */
  until: (ready: () => boolean, ms?: number) => Promise<void>
  /** Moves to the element marked data-demo={id}, rings it, then clicks it for real. Waits for it to be enabled. */
  click: (id: string) => Promise<void>
  /** Same, for a press-and-hold button. */
  hold: (id: string) => Promise<void>
}

export interface TourStep {
  caption: string // shown while the cursor works
  /** Does the step for real, then describes the actual result. Throwing shows the error with Retry and Skip. */
  run: (t: TourTools) => Promise<Narration>
}

interface View {
  at: number // step on show, from 0
  phase: 'acting' | 'card' | 'error'
  caption: string
  error: string
  target: string | null
  pressing: boolean
}

const find = (id: string) => document.querySelector<HTMLElement>(`[data-demo="${id}"]`)
const usable = (id: string) => !!find(id)?.getClientRects().length && !find(id)!.matches(':disabled')

export function useTour(steps: TourStep[], onFinish: () => void) {
  const [view, setView] = useState<View | null>(null)
  const [cards, setCards] = useState<Narration[]>([])
  const run = useRef(0) // id of the current action; changing it stops the one in flight
  const latest = useRef(steps)
  useEffect(() => { latest.current = steps })

  const exit = useCallback(() => {
    run.current = 0
    setView(null)
    setCards([])
  }, [])
  const active = view !== null
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role=dialog]')) exit() // an open dialog takes Esc first
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, exit])
  useEffect(() => () => { run.current = 0 }, [])

  async function play(at: number) {
    const id = (run.current = Date.now() + Math.random())
    const check = () => { if (run.current !== id) throw new Stopped() }
    const patch = (p: Partial<View>) => { check(); setView((v) => v && { ...v, ...p }) }
    const pause = async (ms: number) => {
      await new Promise((r) => setTimeout(r, ms))
      check()
    }
    const until = async (ready: () => boolean, ms = 15_000) => {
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
    setView({ at, phase: 'acting', caption: latest.current[at].caption, error: '', target: null, pressing: false })
    try {
      await pause(60)
      const card = await latest.current[at].run({
        say: (caption) => patch({ caption }),
        pause,
        until,
        click: (t) => act(t, async (el) => { el.click(); await pause(PRESS_MS) }),
        hold: (t) => act(t, async (el) => {
          const fire = (type: string) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: 'mouse' }))
          fire('pointerdown')
          try { await pause(HOLD_MS) } finally { fire('pointerup') }
        }),
      })
      check()
      setCards((c) => [...c.slice(0, at), card])
      patch({ phase: 'card', target: card.look ?? null })
    } catch (e) {
      if (!(e instanceof Stopped) && run.current === id) patch({ phase: 'error', error: (e as Error).message, target: null, pressing: false })
    }
  }

  /** Back and forth over finished steps only re-shows their cards; nothing is redone or undone. */
  function show(at: number) {
    run.current = 0
    setView((v) => v && { ...v, at, phase: 'card', target: at === cards.length - 1 ? cards[at].look ?? null : null })
  }
  function next() {
    if (!view) return
    const at = view.at + 1
    if (at < cards.length) show(at)
    else if (at < steps.length) play(at)
    else { exit(); onFinish() }
  }

  return {
    view, active, total: steps.length, card: view && cards[view.at], exit, next,
    start: () => { setCards([]); play(0) },
    back: () => { if (view && view.at > 0) show(view.at - 1) },
    retry: () => { if (view) play(view.at) },
    skip: () => {
      if (!view) return
      const done = [...cards.slice(0, view.at), SKIPPED]
      setCards(done)
      if (view.at + 1 < steps.length) play(view.at + 1)
      else { exit(); onFinish() }
    },
    /** Replaces the newest card, for a result the visitor produced while it was on show. */
    update: (at: number, card: Narration) => { if (cards.length === at + 1) setCards([...cards.slice(0, at), card]) },
  }
}

export type Tour = ReturnType<typeof useTour>

/** The cursor, the ring, and the card. The card is one fixed size in one fixed place: centred over the bottom panel on wide screens. */
export function DemoStage({ tour, extra }: { tour: Tour; extra?: ReactNode }) {
  return tour.view && <Stage tour={tour} view={tour.view} extra={extra} />
}

function Stage({ tour, view: { at, phase, caption, error, target, pressing }, extra }: { tour: Tour; view: View; extra?: ReactNode }) {
  const cursor = useRef<HTMLDivElement>(null)
  const ring = useRef<HTMLDivElement>(null)
  const nextButton = useRef<HTMLButtonElement>(null)
  const dockRef = useRef<HTMLElement>(null)
  const [hidden, setHidden] = useState(false)
  // Follow the elements themselves: the page can reflow under the cursor.
  useEffect(() => {
    let frame = 0
    const follow = () => {
      const r = target && find(target)?.getBoundingClientRect()
      if (ring.current) ring.current.style.visibility = r && r.width ? 'visible' : 'hidden'
      if (r && r.width && cursor.current && ring.current) {
        if (phase === 'acting') cursor.current.style.transform = `translate(${r.left + r.width * 0.6}px, ${r.top + r.height * 0.6}px)`
        Object.assign(ring.current.style, { left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px` })
      }
      // One fixed place on wide screens: centred over the bottom panel, its top just above the panel's tabs.
      // Hidden, it fits in the gap above the tabs; shown, it hangs down over the panel.
      const panel = find('bottom-panel')?.getBoundingClientRect()
      const wide = window.innerWidth >= 1024 && panel
      if (dockRef.current) Object.assign(dockRef.current.style, {
        top: wide ? `${Math.max(8, panel.top - GAP_PX)}px` : '',
        left: wide ? `${panel.left + panel.width / 2}px` : '',
      })
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [target, phase])
  useEffect(() => { if (phase === 'card' && !hidden) nextButton.current?.focus({ preventScroll: true }) }, [phase, at, hidden])

  const card = tour.card
  const step = <span className="text-xs font-semibold whitespace-nowrap text-[#ef8f49]">Step {at + 1}/{tour.total}</span>
  const next = (
    <Button ref={nextButton} size="xs" className="px-3" onClick={tour.next}>{at + 1 === tour.total ? 'Finish' : 'Next'} <ArrowRight aria-hidden="true" /></Button>
  )
  // Same box every step: fixed width and height, top right on wide screens, bottom edge on narrow ones.
  const dock = 'pointer-events-auto absolute max-lg:inset-x-3 max-lg:bottom-10 lg:-translate-x-1/2'
  return (
    <div className="pointer-events-none fixed inset-0 z-40">
      <div ref={ring} aria-hidden="true" className={cn('absolute rounded-lg border-2 border-[#ef8f49] transition-opacity duration-300', !target && 'opacity-0', phase === 'acting' && 'bg-[#ef8f49]/10 delay-300')}>
        {pressing && <span className="absolute -inset-0.5 animate-ping rounded-lg border-2 border-[#ef8f49] motion-reduce:animate-none" />}
      </div>
      <div ref={cursor} aria-hidden="true" className={cn('absolute top-0 left-0 transition-[transform,opacity] ease-in-out motion-reduce:transition-none', phase !== 'acting' && 'opacity-0')}
           style={{ transform: 'translate(50vw, 50vh)', transitionDuration: `${MOVE_MS}ms` }}>
        <svg viewBox="0 0 24 24" className={cn('size-8 drop-shadow-[0_2px_4px_#000] transition-transform duration-150', pressing && 'scale-80')}>
          <path d="M3 2l7.5 19 2.6-7.4L20.5 11z" fill="#fff" stroke="#18191e" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      </div>
      {hidden ? (
        <section ref={dockRef} aria-label="Guided tour" className={cn(dock, 'flex items-center gap-2 rounded-md border border-[#ef8f49] bg-background px-2.5 py-1.5 shadow-[0_4px_20px_#000]')}>
          {step}
          <Button variant="ghost" size="xs" onClick={() => setHidden(false)} title="Show the tour card"><ChevronUp aria-hidden="true" /> Show</Button>
          {phase === 'card' && next}
        </section>
      ) : (
        <section ref={dockRef} aria-label="Guided tour" aria-live="polite" className={cn(dock, 'flex h-[14rem] flex-col gap-1 rounded-lg border border-[#ef8f49] bg-background px-3.5 py-3 shadow-[0_4px_20px_#000] lg:w-[21rem]')}>
          <div className="flex items-center gap-1">
            {step}
            <span className="ml-auto" />
            <Button variant="ghost" size="icon-xs" onClick={() => setHidden(true)} title="Hide the card" aria-label="Hide the card"><ChevronDown aria-hidden="true" /></Button>
            <Button variant="ghost" size="icon-xs" onClick={tour.exit} title="End the tour (Esc)" aria-label="End the tour"><X aria-hidden="true" /></Button>
          </div>
          <h2 className="text-[15px] leading-snug font-semibold"><Prose>{phase === 'card' && card ? card.title : phase === 'error' ? 'This step failed' : caption}</Prose></h2>
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
            {phase === 'acting' && <p className="text-sm text-muted-foreground">Watch the cursor: it clicks the real controls.</p>}
            {phase === 'error' && <p role="alert" className="text-block">{error}</p>}
            {phase === 'card' && card && (
              <dl className="flex flex-col gap-1.5 text-[13px] leading-snug">
                <div><dt className="text-[10.5px] text-muted-foreground">What happened</dt><dd><Prose>{card.happened}</Prose></dd></div>
                <div><dt className="text-[10.5px] text-muted-foreground">Why it matters</dt><dd><Prose>{card.matters}</Prose></dd></div>
              </dl>
            )}
          </div>
          {(
            <div className="flex min-h-6 flex-wrap items-center gap-1.5">
              {phase === 'card' && card?.source && <SourceTag source={card.source} />}
              {phase === 'card' && card?.time && <span className="text-xs text-muted-foreground"><Prose>{`${istClock(card.time)} IST`}</Prose></span>}
              <span className="ml-auto" />
              {phase === 'card' && <>
                {extra}
                <Button variant="ghost" size="xs" disabled={at === 0} onClick={tour.back}><ArrowLeft aria-hidden="true" /> Back</Button>
                {next}
              </>}
              {phase === 'error' && <>
                <Button size="xs" onClick={tour.retry}>Retry</Button>
                <Button variant="secondary" size="xs" onClick={tour.skip}>Skip step</Button>
              </>}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export function TourButton({ onStart, disabled }: { onStart: () => void; disabled: boolean }) {
  return (
    <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onStart}>
      <Play aria-hidden="true" className="fill-current text-brand" /> Guided tour
    </Button>
  )
}
