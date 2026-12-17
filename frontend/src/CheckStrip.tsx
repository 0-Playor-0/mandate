// The verdict on one order: a live preview while editing, then the engine's answer.
import { animate } from 'motion/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { reducedMotion } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import { hedgeReason, type Preview } from './preview'
import type { CheckResult, Rule } from './types'
import { DecisionBadge, ErrorNote, Prose } from './ui'
import type { OrderState } from './useOrder'

const BASE = 'rounded-lg border px-3 py-2'
const TONE = {
  PASS: 'border-pass/40 bg-pass/10',
  RESIZE: 'border-resize/40 bg-resize/10',
  BLOCK: 'border-block/40 border-l-4 border-l-block bg-block/10',
}

/** The engine's rule detail, with a failed R3 put in plain English using the engine's own numbers. */
export function ruleDetail(x: Rule, und: string): string {
  return x.id === 'R3' && x.pass === false ? hedgeReason(Number(x.numbers.net_before), Number(x.numbers.net_after), und) : x.detail
}

/** The failed rule that matters most: an unlimited loss first, otherwise the first one the engine lists. */
function blockReason(r: CheckResult): string {
  const failed = r.rules.filter((x) => x.pass === false)
  const rule = failed.find((x) => x.numbers.unbounded === true) ?? failed[0]
  return rule ? `${rule.id} · ${ruleDetail(rule, r.underlying)}` : 'Blocked'
}

const RULE_NAME: Record<string, string> = { R0: 'reduce-only exit', R1: 'expiry', R2: 'coin', R3: 'hedge only', R4: 'size cap', R5: 'loss budget' }

/** The rule that set the outcome. A resize can fail several rules as asked; the one that counts stops one more contract. */
export function decidingRule(r: CheckResult, sizeCap: number): string {
  const failed = (id: string) => r.rules.find((x) => x.id === id && x.pass === false)
  const name = (id: string) => `${id} ${RULE_NAME[id] ?? ''}`.trim()
  if (r.decision === 'ALLOW') return r.rules.some((x) => x.id === 'R0' && x.pass) ? name('R0') : 'all rules pass'
  if (r.decision === 'BLOCK') {
    if (failed('R5')?.numbers.unbounded === true) return 'R5 no loss ceiling'
    const first = r.rules.find((x) => x.pass === false)
    return first ? name(first.id) : 'blocked'
  }
  const next = r.final_size_contracts + 1, contract = r.original_size_coin / r.original_size_contracts
  if (failed('R4') && r.used_coin_after + contract > sizeCap * (1 + 1e-9)) return name('R4')
  const r3 = failed('R3')
  if (r3) {
    const before = Number(r3.numbers.net_before), after = Number(r3.numbers.net_after)
    const net = before + ((after - before) * next) / r.original_size_contracts
    if (!failed('R5') || before * net < -1e-9 || Math.abs(net) > Math.abs(before) + 1e-9) return name('R3')
  }
  return failed('R5') ? name('R5') : name('R0') // only an oversized exit is resized without a failed rule
}

/** What sits under a submit button: an error, or the check strip. */
export function OrderCheck({ order: o }: { order: OrderState }) {
  if (o.error) return <ErrorNote onRetry={o.submit}>{o.error}</ErrorNote>
  if (o.priceError) return <ErrorNote onRetry={o.priceError.retry}>No live price for {o.priceError.symbol}: {o.priceError.message}</ErrorNote>
  if (o.decided) {
    const r = o.decided
    return <Verdict status={r.decision === 'ALLOW' ? 'PASS' : r.decision} asked={r.original_size_contracts} final={r.final_size_contracts}
                    reason={r.decision === 'BLOCK' ? blockReason(r) : undefined}
                    passText={`${r.final_size_contracts} contracts ready to send`} note="Engine decision, recorded in the Mandate log" key={`engine-${r.decision}`} />
  }
  const v: Preview = o.preview
  if (v.status === 'idle' || v.status === 'loading' || v.status === 'invalid') {
    return <div role="status" className={cn(BASE, 'flex min-h-15 items-center border-dashed border-input text-muted-foreground')}><span><Prose>{v.message}</Prose></span></div>
  }
  return (
    <Verdict status={v.status} asked={v.asked} final={v.final} reason={v.status === 'PASS' ? undefined : v.reason}
             passText={`All ${v.asked} contracts fit your mandate`} note="Live preview. The engine decides when you submit." key={`preview-${v.status}`}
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
  reason?: string
  passText: string
  note: string
  action?: ReactNode
}

/** Keyed by verdict, so it mounts (and a block shakes) once per change, not on every keystroke. */
function Verdict({ status, asked, final, reason, passText, note, action }: VerdictProps) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (status !== 'BLOCK' || !ref.current || reducedMotion()) return
    const a = animate(ref.current, { x: [0, -6, 6, -4, 4, 0] }, { duration: 0.25 })
    return () => a.complete()
  }, [status])
  return (
    <div ref={ref} role="status" className={cn(BASE, 'flex min-h-15 flex-col justify-center gap-2', TONE[status])}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <DecisionBadge decision={status === 'PASS' ? 'ALLOW' : status} />
        {status === 'PASS' && <span className="font-medium"><Prose>{passText}</Prose></span>}
        {status === 'RESIZE' && (
          <span className="num text-2xl leading-none font-semibold">
            <s className="text-muted-foreground decoration-block decoration-2"><span className="sr-only">asked </span>{asked}</s>
            <span className="mx-2 text-muted-foreground" aria-hidden="true">→</span>
            <span className="text-resize"><span className="sr-only">allowed </span>{final}</span>
            <span className="ml-2 font-sans text-xs font-normal tracking-normal text-muted-foreground">contracts</span>
          </span>
        )}
        {status === 'BLOCK' && <span className="font-semibold text-block"><span className="num">0</span> contracts reach Delta</span>}
        {action && <span className="flex grow basis-48">{action}</span>}
      </div>
      {status === 'RESIZE' && <SizeBar asked={asked} final={final} />}
      <div>
        {reason && <p><Prose>{reason}</Prose></p>}
        <p className="text-xs text-muted-foreground">{note}</p>
      </div>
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
