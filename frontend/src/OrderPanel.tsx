// Step 4: the agent's order, a live preview strip, budget meters and the engine's decision.
import { useImperativeHandle, useState, type Ref } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'
import { coin, inr, signed } from './api'
import { hedgeReason, type Preview } from './preview'
import type { Approved, CheckResponse, CheckResult, OrderForm, RiskState, Rule } from './types'
import { DecisionBadge, Empty, ErrorNote, Field, Prose, StepHeading, SymbolSelect, type ChainState } from './ui'
import { EMPTY_ORDER, useOrder, type OrderContext, type OrderState } from './useOrder'

interface Props extends OrderContext {
  chain: ChainState
  onRetryChain: () => void
  approved: Approved
  last: CheckResponse | null
  onFill: (seq: number) => Promise<void>
  agent?: Ref<AgentHandle>
}

/** Lets the autoplay demo use this form exactly as a person would: example button, then submit. */
export interface AgentHandle {
  canFill: (label: QuickLabel) => boolean
  fill: (label: QuickLabel) => void
  submit: () => Promise<CheckResult | null>
  checkable: boolean
  failed: boolean
}
export type QuickLabel = 'Short 1 ETH' | 'Sell 5 ETH calls' | 'Drip 0.15 ETH' | 'Close position'

const HOUR = 3600_000

export default function OrderPanel(p: Props) {
  const order = useOrder(p)
  const { form, set, preview, decided, busy, canSubmit, submit, now } = order
  const chain = p.chain.chain

  const cvOf = (symbol: string): number | undefined =>
    p.specs[symbol]?.contract_value ??
    chain?.expiries.flatMap((e) => e.options).find((o) => o.symbol === symbol)?.contract_value

  // Quick-fills only pre-fill the form; anything can be edited before submitting.
  const perpCv = cvOf('ETHUSD')
  const nearCall = (() => {
    if (!chain) return undefined
    const exp = chain.expiries.find((e) => new Date(e.expiry).getTime() > now + HOUR)
    return exp?.options.filter((o) => o.kind === 'call' && o.strike > chain.spot_price).sort((a, b) => a.strike - b.strike)[0]
  })()
  const closeLeg = p.rows.find((r) => Number(r.size_coin) > 0)
  const closeCv = closeLeg && cvOf(closeLeg.symbol)
  const quick: { label: QuickLabel; ok: boolean; fill: () => Partial<OrderForm> }[] = [
    { label: 'Short 1 ETH', ok: !!perpCv, fill: () => ({ size: String(Math.round(1 / perpCv!)) }) },
    { label: 'Sell 5 ETH calls', ok: !!nearCall, fill: () => ({ symbol: nearCall!.symbol, size: String(Math.round(5 / nearCall!.contract_value)) }) },
    { label: 'Drip 0.15 ETH', ok: !!perpCv, fill: () => ({ size: String(Math.round(0.15 / perpCv!)) }) },
    {
      label: 'Close position', ok: !!closeCv,
      fill: () => ({
        symbol: closeLeg!.symbol, side: closeLeg!.side === 'long' ? 'sell' : 'buy',
        size: String(Math.round(Number(closeLeg!.size_coin) / closeCv!)), reduce_only: true,
      }),
    },
  ]

  const fillWith = (q: (typeof quick)[number]) => set({ ...EMPTY_ORDER, ...q.fill() })
  const find = (label: QuickLabel) => quick.find((q) => q.label === label)!
  useImperativeHandle(p.agent, () => ({
    canFill: (label) => find(label).ok,
    fill: (label) => fillWith(find(label)),
    submit,
    checkable: preview.status === 'PASS' || preview.status === 'RESIZE' || preview.status === 'BLOCK',
    failed: !!order.error || !!order.priceError,
  }))

  const cv = cvOf(form.symbol)
  const sizeN = Number(form.size)
  const und = p.specs[form.symbol]?.underlying ?? 'coin'

  return (
    <div className="grid gap-6 min-[100rem]:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <StepHeading title="Trade under your mandate">Play the agent: send any order and see what gets through.</StepHeading>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Fill the form with an example order">
          {quick.map((q) => (
            <Button key={q.label} variant="outline" size="sm" disabled={!q.ok} onClick={() => fillWith(q)}>
              <span><Prose>{q.label}</Prose></span>
            </Button>
          ))}
        </div>

        {p.chain.status === 'error' && <ErrorNote onRetry={p.onRetryChain}>Options did not load. Perpetuals still work.</ErrorNote>}

        <form className="grid grid-cols-2 gap-3 sm:grid-cols-4" onSubmit={(e) => { e.preventDefault(); submit() }}>
          <Field label="Symbol" className="col-span-2"><SymbolSelect value={form.symbol} onChange={(s) => set({ symbol: s })} chain={p.chain} /></Field>
          <Field label="Side">
            <select className="control" value={form.side} onChange={(e) => set({ side: e.target.value as 'buy' | 'sell' })}>
              <option value="buy">buy</option>
              <option value="sell">sell</option>
            </select>
          </Field>
          <Field label="Size (contracts)">
            <input className="control num" inputMode="numeric" value={form.size} placeholder="35" aria-invalid={preview.status === 'invalid'} onChange={(e) => set({ size: e.target.value })} />
          </Field>
          <Field label="Type">
            <select className="control" value={form.order_type} onChange={(e) => set({ order_type: e.target.value as OrderForm['order_type'] })}>
              <option value="market_order">market</option>
              <option value="limit_order">limit</option>
            </select>
          </Field>
          <Field label="Limit price ($)">
            <input className="control num" inputMode="decimal" value={form.limit_price} disabled={form.order_type !== 'limit_order'}
                   placeholder={form.order_type === 'limit_order' ? p.specs[form.symbol]?.mark_price?.toFixed(2) : 'n/a'}
                   onChange={(e) => set({ limit_price: e.target.value })} />
          </Field>
          <label className="flex h-9 items-center gap-2 self-end">
            <input type="checkbox" className="size-4 accent-brand" checked={form.reduce_only} onChange={(e) => set({ reduce_only: e.target.checked })} />
            Reduce-only
          </label>
          <span className="self-end pb-2 text-right text-xs text-muted-foreground">
            {cv ? <Prose>{sizeN > 0 ? `= ${coin(sizeN * cv)} ${und}` : `1 contract = ${cv} ${und}`}</Prose> : ''}
          </span>
          <Button type="submit" size="lg" className="col-span-full" disabled={!canSubmit}>{busy ? 'Checking with the engine…' : 'Submit order'}</Button>
        </form>

        <OrderCheck order={order} />

        <BudgetMeters approved={p.approved} usedCoin={p.usedCoin} last={p.last?.result ?? null} />
      </div>

      <div className="min-w-0 border-t pt-5 min-[100rem]:border-t-0 min-[100rem]:border-l min-[100rem]:pt-0 min-[100rem]:pl-6">
        {p.last ? (
          <Result key={p.last.log_entry.seq} r={p.last} stale={!decided} onFill={p.onFill} />
        ) : (
          <Empty title="No decision yet">Submit an order to see the before and after risk, and how each rule voted.</Empty>
        )}
      </div>
    </div>
  )
}

const STRIP = {
  PASS: 'border-pass/40 bg-pass/10',
  RESIZE: 'border-resize/40 bg-resize/10',
  BLOCK: 'border-block/40 bg-block/10',
}

/** The engine's rule detail, with a failed R3 put in plain English using the engine's own numbers. */
function ruleDetail(x: Rule, und: string): string {
  return x.id === 'R3' && x.pass === false ? hedgeReason(Number(x.numbers.net_before), Number(x.numbers.net_after), und) : x.detail
}

/** The failed rule that matters most: an unlimited loss first, otherwise the first one the engine lists. */
function blockReason(r: CheckResult): string {
  const failed = r.rules.filter((x) => x.pass === false)
  const rule = failed.find((x) => x.numbers.unbounded === true) ?? failed[0]
  return rule ? `${rule.id} · ${ruleDetail(rule, r.underlying)}` : 'Blocked'
}

/** What sits under a submit button: an error, or the check strip. */
export function OrderCheck({ order: o }: { order: OrderState }) {
  if (o.error) return <ErrorNote onRetry={o.submit}>{o.error}</ErrorNote>
  if (o.priceError) return <ErrorNote onRetry={o.priceError.retry}>No live price for {o.priceError.symbol}: {o.priceError.message}</ErrorNote>
  return <CheckStrip preview={o.preview} decided={o.decided} busy={o.busy} onAccept={o.submit} />
}

/** Live preview while editing; the engine's answer once the same order has been submitted. */
function CheckStrip({ preview, decided, busy, onAccept }: { preview: Preview; decided: CheckResult | null; busy: boolean; onAccept: () => void }) {
  const base = 'flex min-h-15 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border px-3 py-2'
  if (decided) {
    const d = decided.decision
    return (
      <div role="status" className={cn(base, STRIP[d === 'ALLOW' ? 'PASS' : d])}>
        <div className="flex min-w-0 items-center gap-3">
          <DecisionBadge decision={d} />
          <span className="min-w-0">
            <span className="block font-medium"><Prose>
              {d === 'ALLOW' ? `${decided.final_size_contracts} contracts ready to send`
                : d === 'RESIZE' ? `${decided.final_size_contracts} contracts ready to send instead of ${decided.original_size_contracts}`
                : blockReason(decided)}
            </Prose></span>
            <span className="block text-xs text-muted-foreground">
              {d === 'BLOCK' ? 'Engine decision: nothing reaches Delta' : 'Engine decision, recorded in the ledger'}
            </span>
          </span>
        </div>
      </div>
    )
  }
  if (preview.status === 'idle' || preview.status === 'loading' || preview.status === 'invalid') {
    return (
      <div role="status" className={cn(base, 'border-dashed border-input text-muted-foreground')}>
        <span><Prose>{preview.message}</Prose></span>
      </div>
    )
  }
  return (
    <div role="status" className={cn(base, STRIP[preview.status])}>
      <div className="flex min-w-0 flex-1 basis-72 items-center gap-3">
        <DecisionBadge decision={preview.status === 'PASS' ? 'ALLOW' : preview.status} />
        <span className="min-w-0">
          <span className="block font-medium">
            <Prose>{preview.status === 'PASS' ? `All ${preview.asked} contracts fit your mandate` : preview.reason}</Prose>
          </span>
          <span className="block text-xs text-muted-foreground">Live preview. The engine decides when you submit.</span>
        </span>
      </div>
      {preview.status === 'RESIZE' && (
        <Button size="sm" className="grow bg-resize text-background hover:bg-resize/90" disabled={busy} onClick={onAccept}>
          <span>Place <span className="num">{preview.final}</span> instead of <span className="num">{preview.asked}</span></span>
        </Button>
      )}
    </div>
  )
}

function Meter({ label, used, cap, usedText, capText, note }: { label: string; used: number; cap: number; usedText: string; capText: string; note: string }) {
  const pct = cap > 0 ? Math.min(100, Math.max(0, (used / cap) * 100)) : used > 0 ? 100 : 0
  const tone = pct >= 100 ? '[&>div]:bg-block' : pct >= 75 ? '[&>div]:bg-resize' : '[&>div]:bg-brand'
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className="num text-xs">{usedText} <span className="text-muted-foreground">/ {capText}</span></span>
      </div>
      <Progress value={pct} aria-label={label} className={cn('bg-muted', tone)} />
      <p className="mt-1 text-xs text-muted-foreground"><Prose>{note}</Prose></p>
    </div>
  )
}

export function BudgetMeters({ approved: { card }, usedCoin, last, compact }: { approved: Approved; usedCoin: number; last: CheckResult | null; compact?: boolean }) {
  const added = last?.added_loss_inr ?? 0
  const und = card.allowed_underlyings[0]
  return (
    <div className={cn('grid gap-4', compact ? 'grid-cols-1 gap-2.5' : 'sm:grid-cols-2')}>
      <Meter label="Loss budget used" used={added} cap={card.max_added_loss_inr} usedText={inr(Math.max(0, added))} capText={inr(card.max_added_loss_inr)}
             note={!last ? 'No orders yet' : added < -0.5 ? `Risk is ${inr(-added)} lower than at signing` : `Added loss after the last order, at ±${last.scenario.shock_pct}%`} />
      <Meter label="Size cap used" used={usedCoin} cap={card.max_order_coin} usedText={coin(usedCoin)} capText={`${coin(card.max_order_coin)} ${und}`}
             note="Adds up across every order on this mandate" />
    </div>
  )
}

function StateRow({ label, s }: { label: string; s: RiskState }) {
  return (
    <tr className="border-t">
      <th scope="row" className="py-1.5 pr-2 text-left font-normal text-muted-foreground">{label}</th>
      <td className="num py-1.5 text-right">{signed(s.net_coin)}</td>
      <td className="num py-1.5 text-right">{inr(s.stress_loss_inr)}</td>
      <td className={cn('num py-1.5 text-right', s.uncovered_short_call_coin > 0 && 'text-block')}>{coin(s.uncovered_short_call_coin)}</td>
    </tr>
  )
}

function FillButton({ seq, onFill }: { seq: number; onFill: (seq: number) => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const run = () => {
    setState('busy')
    onFill(seq).then(() => setState('done')).catch((e) => {
      toast.error('Could not mark the order as filled', { description: (e as Error).message })
      setState('idle')
    })
  }
  return (
    <Button variant="outline" size="sm" disabled={state !== 'idle'} onClick={run}
            title="Pretend Delta filled this order, so the simulated position follows it">
      {state === 'done' ? 'Filled: position updated' : state === 'busy' ? 'Updating…' : 'Mark as filled'}
    </Button>
  )
}

function Result({ r: { result: r, log_entry }, stale, onFill }: { r: CheckResponse; stale: boolean; onFill: (seq: number) => Promise<void> }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex flex-wrap items-center gap-2 font-semibold">
          <span>{stale ? 'Last decision' : 'Decision'} <span className="num">#{log_entry.seq}</span></span>
          <DecisionBadge decision={r.decision} />
          <span className="font-normal text-muted-foreground">{r.side} <Prose>{`${r.symbol}, ${coin(r.original_size_coin)} ${r.underlying} asked`}</Prose></span>
        </h2>
        {r.order_payload && (
          <div className="flex gap-2">
            <FillButton seq={log_entry.seq} onFill={onFill} />
            <Dialog>
              <DialogTrigger asChild><Button variant="outline" size="sm">Order JSON</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Ready-to-send order</DialogTitle>
                  <DialogDescription>The exact body for Delta. Mandate shows it and never sends it.</DialogDescription>
                </DialogHeader>
                <pre className="num scroll-thin max-h-[60vh] overflow-auto rounded-lg border bg-background p-3 text-xs break-all whitespace-pre-wrap">
                  {`POST /v2/orders\n${JSON.stringify(r.order_payload, null, 2)}`}
                </pre>
              </DialogContent>
            </Dialog>
          </div>
        )}
      </div>

      <table className="w-full">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="pb-1.5"><span className="sr-only">State</span></th>
            <th scope="col" className="pb-1.5 text-right font-normal">Net {r.underlying}</th>
            <th scope="col" className="pb-1.5 text-right font-normal">Stress loss <span className="num">±{r.scenario.shock_pct}%</span></th>
            <th scope="col" className="pb-1.5 text-right font-normal">Uncovered calls</th>
          </tr>
        </thead>
        <tbody>
          <StateRow label="Before" s={r.before} />
          <StateRow label="After" s={r.after} />
          {r.decision !== 'ALLOW' && <StateRow label="If sent as asked" s={r.requested_after} />}
        </tbody>
      </table>

      <div>
        <h3 className="mb-1.5 text-xs text-muted-foreground">Rules, checked on the order as asked</h3>
        <ul className="flex flex-col gap-1">
          {r.rules.map((x) => (
            <li key={x.id} className={cn('grid grid-cols-[2rem_3.25rem_minmax(0,1fr)] items-baseline gap-2 rounded-md px-2 py-1', x.pass === false && 'bg-block/10')}>
              <span className="num text-xs text-muted-foreground">{x.id}</span>
              <span className={cn('text-xs font-medium', x.pass === true ? 'text-pass' : x.pass === false ? 'text-block' : 'text-muted-foreground')}>
                {x.pass === true ? 'Pass' : x.pass === false ? 'Fail' : 'n/a'}
              </span>
              <span className="break-words">{x.name}: <span className="text-muted-foreground"><Prose>{ruleDetail(x, r.underlying)}</Prose></span></span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
