// Step 4: the agent's order, a live preview strip, budget meters and the engine's decision.
import { Bot, SquarePen } from 'lucide-react'
import { useImperativeHandle, useState, type Ref } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { coin, inr, signed } from './api'
import { AgentPanel, agentOutcome, useAgentTrader } from './AgentPanel'
import { BudgetMeters } from './BudgetMeters'
import { OrderCheck, ruleDetail } from './CheckStrip'
import type { Approved, CheckResponse, CheckResult, OrderForm, RiskState } from './types'
import { FlowPath } from './FlowPath'
import { DecisionBadge, Empty, ErrorNote, Field, Prose, SymbolSelect, type ChainState } from './ui'
import { EMPTY_ORDER, useOrder, type OrderContext } from './useOrder'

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
  openAgent: () => void
  /** Sends the message on screen to the AI agent and checks its order; null if either step failed. */
  askAgent: () => Promise<CheckResult | null>
  checkable: boolean
  failed: boolean
}
export type QuickLabel = 'Short 1 ETH' | 'Sell 5 ETH calls' | 'Drip 0.15 ETH' | 'Close position'

const HOUR = 3600_000

export default function OrderPanel(p: Props) {
  const order = useOrder(p)
  const { form, set, preview, decided, busy, canSubmit, submit, now } = order
  const chain = p.chain.chain
  const trader = useAgentTrader(order)
  const [mode, setMode] = useState<'manual' | 'agent'>('manual')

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
    fill: (label) => { setMode('manual'); fillWith(find(label)) },
    openAgent: () => setMode('agent'),
    askAgent: trader.send,
    submit,
    checkable: preview.status === 'PASS' || preview.status === 'RESIZE' || preview.status === 'BLOCK',
    failed: !!order.error || !!order.priceError,
  }))

  const cv = cvOf(form.symbol)
  const limit = form.order_type === 'limit_order'
  const sizeN = Number(form.size)
  const und = p.specs[form.symbol]?.underlying ?? 'coin'

  return (
    <div className="grid gap-3.5 min-[100rem]:grid-cols-2 min-[100rem]:gap-5">
      <div className="flex min-w-0 flex-col gap-3">
        <h1 className="text-xl font-semibold tracking-tight">Trade under your mandate</h1>

        <div className="grid grid-cols-2 gap-1 rounded-lg border bg-background p-1" role="group" aria-label="Who sends the order">
          {([['manual', 'Send an order yourself', SquarePen], ['agent', 'Let the AI agent trade', Bot]] as const).map(([id, label, Icon]) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => setMode(id)}
                    className={cn('flex h-8 items-center justify-center gap-2 rounded-md font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      mode === id ? 'bg-brand text-background' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
              <Icon className="size-4" aria-hidden="true" /> {label}
            </button>
          ))}
        </div>

        <FlowPath last={p.last} />

        {mode === 'agent' ? <AgentPanel agent={trader} contractValue={trader.proposal ? cvOf(trader.proposal.symbol) : undefined} underlying={p.approved.card.allowed_underlyings[0]} /> : (
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Fill the form with an example order">
              {quick.map((q) => (
                <Button key={q.label} variant="outline" size="sm" disabled={!q.ok} onClick={() => fillWith(q)}>
                  <span><Prose>{q.label}</Prose></span>
                </Button>
              ))}
            </div>

            {p.chain.status === 'error' && <ErrorNote onRetry={p.onRetryChain}>Options did not load. Perpetuals still work.</ErrorNote>}

            <form className="grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-5" onSubmit={(e) => { e.preventDefault(); submit() }}>
              <Field label="Symbol" className="col-span-2"><SymbolSelect value={form.symbol} onChange={(s) => set({ symbol: s })} chain={p.chain} /></Field>
              <Field label="Side">
                <select className="control" value={form.side} onChange={(e) => set({ side: e.target.value as 'buy' | 'sell' })}>
                  <option value="buy">buy</option>
                  <option value="sell">sell</option>
                </select>
              </Field>
              <Field label="Type">
                <select className="control" value={form.order_type} onChange={(e) => set({ order_type: e.target.value as OrderForm['order_type'] })}>
                  <option value="market_order">market</option>
                  <option value="limit_order">limit</option>
                </select>
              </Field>
              <Field label="Size (contracts)">
                <input className="control num" inputMode="numeric" value={form.size} placeholder="35" aria-invalid={form.size.trim() !== '' && !(Number.isInteger(sizeN) && sizeN > 0)} onChange={(e) => set({ size: e.target.value })} />
              </Field>
              {limit && (
                <Field label="Limit price ($)" className="col-span-2">
                  <input className="control num" inputMode="decimal" value={form.limit_price} placeholder={p.specs[form.symbol]?.mark_price?.toFixed(2)}
                         onChange={(e) => set({ limit_price: e.target.value })} />
                </Field>
              )}
              <label className={cn('flex items-center gap-2 sm:col-span-2', limit && 'self-end pb-2')}>
                <input type="checkbox" className="size-4 accent-brand" checked={form.reduce_only} onChange={(e) => set({ reduce_only: e.target.checked })} />
                Reduce-only
              </label>
              <span className={cn('self-center text-right text-xs text-muted-foreground', limit ? 'self-end pb-2.5' : 'sm:col-span-3')}>
                {cv ? <Prose>{sizeN > 0 ? `= ${coin(sizeN * cv)} ${und}` : `1 contract = ${cv} ${und}`}</Prose> : ''}
              </span>
              <Button type="submit" size="lg" disabled={!canSubmit}
                      className={cn('col-span-full border font-semibold text-foreground', form.side === 'sell' ? 'border-block bg-block/20 hover:bg-block/30' : 'border-pass bg-pass/20 hover:bg-pass/30')}>
                <span className="truncate">{busy ? 'Checking with the engine…' : `${form.side === 'sell' ? 'Sell' : 'Buy'} ${form.symbol} · ${limit ? 'limit' : 'market'}`}</span>
              </Button>
            </form>
          </>
        )}

        {trader.verdict && mode === 'agent' && decided && (
          <p role="status" className={cn('text-base font-semibold', trader.verdict.decision === 'ALLOW' ? 'text-pass' : 'text-brand-2')}><Prose>{agentOutcome(trader.verdict)}</Prose></p>
        )}
        {(mode === 'manual' || trader.proposal) && <OrderCheck order={order} />}

        <BudgetMeters approved={p.approved} usedCoin={p.usedCoin} last={p.last?.result ?? null} pending={order.pending} />
      </div>

      <div className="min-w-0 border-t pt-3 min-[100rem]:border-t-0 min-[100rem]:border-l min-[100rem]:pt-0 min-[100rem]:pl-5">
        {p.last ? (
          <Result key={p.last.log_entry.seq} r={p.last} stale={!decided} onFill={p.onFill} />
        ) : (
          <Empty title="No decision yet">Submit an order to see the before and after risk, and how each rule voted.</Empty>
        )}
      </div>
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
    <div className="flex flex-col gap-3">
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
