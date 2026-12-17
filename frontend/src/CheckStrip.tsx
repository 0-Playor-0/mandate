// The verdict on one order: a live preview while editing, then the engine's answer.
import { animate } from 'motion/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { reducedMotion } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import type { Preview } from './preview'
import { DecisionBadge, ErrorNote, Prose } from './ui'
import { decidingRule, resultLine, verdictLine } from './verdict'
import type { OrderState } from './useOrder'

const BASE = 'rounded-lg border px-3 py-2'
const TONE = {
  PASS: 'border-pass/40 bg-pass/10',
  RESIZE: 'border-resize/40 bg-resize/10',
  BLOCK: 'border-block/40 border-l-4 border-l-block bg-block/10',
}

/** What sits under a submit button: an error, or the check strip. */
export function OrderCheck({ order: o }: { order: OrderState }) {
  if (o.error) return <ErrorNote onRetry={o.submit}>{o.error}</ErrorNote>
  if (o.priceError) return <ErrorNote onRetry={o.priceError.retry}>No live price for {o.priceError.symbol}: {o.priceError.message}</ErrorNote>
  const card = o.approved?.card
  if (o.decided && card) {
    const r = o.decided
    const uncovered = r.rules.find((x) => x.numbers.unbounded === true)
    const id = decidingRule(r, card.max_order_coin)
    return <Verdict status={r.decision === 'ALLOW' ? 'PASS' : r.decision} asked={r.original_size_contracts} final={r.final_size_contracts} line={resultLine(r, card)}
                    detail={r.decision === 'ALLOW' ? undefined : uncovered ? `${uncovered.id} · ${uncovered.detail}` : id.replace(' ', ' · ')}
                    note="Engine decision, recorded in the Mandate log" key={`engine-${r.decision}`} />
  }
  const v: Preview = o.preview
  if (v.status === 'idle' || v.status === 'loading' || v.status === 'invalid' || !card) {
    return <div role="status" className={cn(BASE, 'flex min-h-15 items-center border-dashed border-input text-muted-foreground')}><span><Prose>{v.status === 'idle' || v.status === 'loading' || v.status === 'invalid' ? v.message : ''}</Prose></span></div>
  }
  const reason = v.status === 'PASS' ? undefined : v.reason
  return (
    <Verdict status={v.status} asked={v.asked} final={v.final} detail={reason?.startsWith('R3') ? 'R3 · hedge only' : reason} note="Live preview. The engine decides when you submit." key={`preview-${v.status}`}
             line={verdictLine({ status: v.status, final: v.final, rule: reason?.slice(0, 2) ?? (o.form.reduce_only ? 'R0' : ''), underlying: v.underlying, card, unlimited: !!v.risk?.uncovered })}
             action={v.status === 'RESIZE' && (
               <Button size="sm" className="grow bg-resize text-background hover:bg-resize/90" disabled={o.busy} onClick={o.submit}>
                 <span>Place <span className="num">{v.final}</span> instead of <span className="num">{v.asked}</span></span>
               </Button>
             )} />
  )
}

interface VerdictProps {
  status: 'PASS' | 'RESIZE' | 'BLOCK'
  asked: number
  final: number
  line: string // the verdict in one trader-tone line
  detail?: string // rule id and its numbers
  note: string
  action?: ReactNode
}

/** Keyed by verdict, so it mounts (and a block shakes) once per change, not on every keystroke. */
function Verdict({ status, asked, final, line, detail, note, action }: VerdictProps) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (status !== 'BLOCK' || !ref.current || reducedMotion()) return
    const a = animate(ref.current, { x: [0, -6, 6, -4, 4, 0] }, { duration: 0.25 })
    return () => a.complete()
  }, [status])
  return (
    <div ref={ref} role="status" className={cn(BASE, 'flex min-h-15 flex-col justify-center gap-2', TONE[status])}>
      <p className="flex items-start gap-2.5 leading-snug font-semibold"><DecisionBadge decision={status === 'PASS' ? 'ALLOW' : status} /><span className={cn(status === 'BLOCK' && 'text-block')}><Prose>{line}</Prose></span></p>
      {status === 'RESIZE' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="num text-xl leading-none font-semibold">
            <s className="text-muted-foreground decoration-block decoration-2"><span className="sr-only">asked </span>{asked}</s>
            <span className="mx-2 text-muted-foreground" aria-hidden="true">→</span>
            <span className="text-resize"><span className="sr-only">allowed </span>{final}</span>
          </span>
          {action && <span className="flex grow basis-40">{action}</span>}
        </div>
      )}
      {status === 'RESIZE' && <SizeBar asked={asked} final={final} />}
      <p className="text-xs text-muted-foreground">{detail && <><Prose>{detail}</Prose><br /></>}{note}</p>
    </div>
  )
}

/** The order as asked: the allowed part solid, the part over the limit hatched. */
function SizeBar({ asked, final }: { asked: number; final: number }) {
  const pct = (final / asked) * 100
  return (
    <div className="flex h-2.5 w-full gap-0.5" role="img" aria-label={`${final} of ${asked} contracts allowed`}>
      <div className="min-w-1 rounded-l-sm bg-resize" style={{ width: `${pct}%` }} />
      <div className="hatch min-w-1 flex-1 rounded-r-sm bg-block/15 text-block" />
    </div>
  )
}
