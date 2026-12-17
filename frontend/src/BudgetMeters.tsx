// What is used, what the order being typed would add, and what is left, on both budgets.
import { cn } from '@/lib/utils'
import { coin, inr } from './api'
import type { OrderRisk } from './preview'
import type { Approved, CheckResult } from './types'
import { Prose } from './ui'

const OVERFLOW_VIEW = 1.6 // the bar shows at most this many caps, so the cap tick stays readable
const CENT = 0.5 // rupee changes below this are rounding

interface MeterProps {
  label: string
  used: number
  /** Total once the order being typed is added, or null when nothing is being typed. */
  next: number | null
  cap: number
  usedText: string
  capText: string
  note: string
  alert?: boolean
}

function Meter({ label, used, next, cap, usedText, capText, note, alert }: MeterProps) {
  const total = Math.max(used, next ?? 0)
  const scale = Math.max(cap, Math.min(total, (cap || 1) * OVERFLOW_VIEW)) || 1
  const pct = (x: number) => `${Math.min(100, Math.max(0, (x / scale) * 100))}%`
  const solid = Math.min(used, total, cap || used)
  const over = total > cap * (1 + 1e-9)
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className="num text-xs">{usedText} <span className="text-muted-foreground">/ {capText}</span></span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={cap} aria-valuenow={Math.min(used, cap)} aria-valuetext={`${usedText} of ${capText}. ${note}`}
           className="relative h-2.5 rounded-sm bg-muted">
        <div className="absolute inset-y-0 left-0 rounded-l-sm bg-brand" style={{ width: pct(solid) }} />
        {total > solid && <div className="hatch absolute inset-y-0 bg-brand/15 text-brand" style={{ left: pct(solid), width: `calc(${pct(Math.min(total, cap))} - ${pct(solid)})` }} />}
        {over && <div className="hatch absolute inset-y-0 right-0 rounded-r-sm bg-block/20 text-block" style={{ left: pct(cap) }} />}
        <div className="absolute -inset-y-0.75 w-0.5 -translate-x-full bg-foreground" style={{ left: pct(cap) }} title={`Limit: ${capText}`} />
      </div>
      <p className={cn('mt-1.5 text-xs', alert ? 'text-block' : 'text-muted-foreground')}><Prose>{note}</Prose></p>
    </div>
  )
}

function Reduced({ label, amount, note }: { label: string; amount: number; note: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 font-medium">{label}</p>
      <p className="text-sm leading-none font-semibold text-pass">risk reduced <span className="num">{inr(amount)}</span></p>
      <p className="mt-1.5 text-xs text-muted-foreground"><Prose>{note}</Prose></p>
    </div>
  )
}

export function BudgetMeters({ approved: { card }, usedCoin, last, pending, compact }: {
  approved: Approved; usedCoin: number; last: CheckResult | null; pending: OrderRisk | null; compact?: boolean
}) {
  const und = card.allowed_underlyings[0]
  return (
    <div className={cn('grid gap-4', compact ? 'grid-cols-1 gap-2.5' : 'sm:grid-cols-2')}>
      <LossMeter und={und} cap={card.max_added_loss_inr} last={last} pending={pending} />
      <SizeMeter cap={card.max_order_coin} used={usedCoin} asked={pending?.askedCoin ?? null} und={und} />
    </div>
  )
}

function LossMeter({ und, cap, last, pending }: { und: string; cap: number; last: CheckResult | null; pending: OrderRisk | null }) {
  const label = 'Loss budget used'
  const capText = inr(cap)
  if (pending) {
    const { addedNow, addedAsked, addedFinal, uncovered } = pending
    const used = Math.max(0, addedNow)
    const common = { label, cap, capText, used, usedText: inr(used) }
    if (uncovered) return <Meter {...common} next={Math.max(addedAsked, cap * OVERFLOW_VIEW)} alert note={`As asked: ${coin(uncovered)} ${und} of short calls uncovered, no loss ceiling`} />
    const gain = addedFinal !== null && addedFinal < -CENT ? -addedFinal : 0
    if (gain && addedAsked <= CENT) return <Reduced label={label} amount={gain} note="If this order fills, compared with signing" />
    const over = addedAsked - cap
    return <Meter {...common} next={Math.max(0, addedAsked)} alert={over > CENT}
                  note={over > CENT ? `As asked: ${inr(addedAsked)}, ${inr(over)} over the budget`
                    : addedAsked > CENT ? `${inr(cap - addedAsked)} left after this order` : 'This order adds no loss'} />
  }
  const added = last?.added_loss_inr ?? 0
  const blocked = last?.decision === 'BLOCK' // nothing was sent, so any change here is only the price moving
  if (last && !blocked && added < -CENT) return <Reduced label={label} amount={-added} note={`Last order, at ±${last.scenario.shock_pct}%, compared with signing`} />
  const used = Math.max(0, added)
  return <Meter label={label} cap={cap} capText={capText} used={used} usedText={inr(used)} next={null}
                note={blocked ? (used > CENT ? 'Last order was blocked; this is only the price moving' : 'Last order was blocked, so it used nothing') : `${inr(Math.max(0, cap - used))} left`} />
}

function SizeMeter({ cap, used, asked, und }: { cap: number; used: number; asked: number | null; und: string }) {
  const next = asked ? used + asked : null
  const left = Number((cap - (next ?? used)).toFixed(6))
  return <Meter label="Size cap used" cap={cap} capText={`${coin(cap)} ${und}`} used={used} usedText={coin(used)} next={next} alert={left < 0}
                note={left < 0 ? `As asked: ${coin(-left)} ${und} over the cap`
                  : next !== null ? `${coin(left)} ${und} left after this order` : `${coin(left)} ${und} left, across every order`} />
}
