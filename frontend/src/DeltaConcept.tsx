// "Inside Delta (concept)": how Mandate could look built into Delta's API Keys page and order ticket.
// The look is a mock-up; the mandate, prices, checks and ledger are this session's real ones.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { countdown, istClock, usd } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import { coin, inr } from './api'
import type { LogState } from './Ledger'
import { OrderCheck } from './CheckStrip'
import { BudgetMeters } from './BudgetMeters'
import { RuleChips } from './PlanSteps'
import { toLegs } from './preview'
import type { Approved, CheckResponse, Snapshot } from './types'
import { DecisionBadge, Prose } from './ui'
import { useOrder, type OrderContext } from './useOrder'

type Screen = 'keys' | 'ticket'

interface Props {
  order: OrderContext
  last: CheckResponse | null
  log: LogState
  onEditMandate: () => void
  onTyping: (typing: boolean) => void
}

export default function DeltaConcept({ order, last, log, onEditMandate, onTyping }: Props) {
  const [screen, setScreen] = useState<Screen>('keys')
  return (
    <div className="delta-concept flex h-full flex-col bg-background text-foreground">
      <div className="sticky top-0 z-10 shrink-0 bg-brand px-4 py-1.5 text-center font-medium text-[#18191e]" role="note">
        Concept: how Mandate would look inside Delta
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-8 gap-y-2 border-b px-5 py-2.5">
        <span className="text-base font-medium">Delta Exchange</span>
        <nav aria-label="Concept screens" className="flex gap-6">
          {([['keys', 'API Keys'], ['ticket', 'Order ticket']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-current={screen === id ? 'page' : undefined} onClick={() => setScreen(id)}
                    className={cn('border-b-2 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      screen === id ? 'border-brand font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>
              {label}
            </button>
          ))}
        </nav>
      </div>
      {/* Both stay mounted so switching screens keeps the chosen permission and a half-typed order. */}
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto" hidden={screen !== 'keys'}>
        <ApiKeys approved={order.approved} onEdit={onEditMandate} />
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto" hidden={screen !== 'ticket'}>
        <Ticket order={order} last={last} log={log} onEdit={onEditMandate} onTyping={onTyping} />
      </div>
    </div>
  )
}

const LINK = 'rounded-sm text-brand-2 underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'
const INPUT = 'h-10 w-full min-w-0 rounded-md border bg-card px-3 outline-none placeholder:text-muted-foreground focus-visible:border-brand'

/* ---- screen 1: API Keys ---- */

type Trading = 'none' | 'full' | 'mandate'

function Permission({ title, note, checked, disabled, onChange, children }: {
  title: string; note: string; checked: boolean; disabled?: boolean; onChange?: (on: boolean) => void; children?: ReactNode
}) {
  return (
    <div className="px-4 py-3.5 not-first:border-t">
      <label className="flex items-start gap-3.5">
        <input type="checkbox" className="mt-0.5 size-4.5 shrink-0 accent-brand" checked={checked} disabled={disabled}
               onChange={(e) => onChange?.(e.target.checked)} />
        <span>
          <span className="block font-medium">{title}</span>
          <span className="block text-xs text-muted-foreground">{note}</span>
        </span>
      </label>
      {children}
    </div>
  )
}

const SIDE_NAV = ['Positions', 'Sub Accounts', 'PNL Analytics', 'Trading Bot', 'Preferences', 'Security', 'API Keys', 'Trxn. Logs']

function ApiKeys({ approved, onEdit }: { approved: Approved | null; onEdit: () => void }) {
  const [trading, setTrading] = useState<Trading>('none')
  const summary = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (trading === 'mandate') summary.current?.scrollIntoView({ block: 'nearest' })
  }, [trading])
  const toggle = (t: Trading) => (on: boolean) => setTrading(on ? t : 'none')

  return (
    <div className="flex min-h-full">
      {/* Scenery: Delta's account menu, not links. */}
      <ul aria-hidden="true" className="hidden w-52 shrink-0 flex-col gap-1 border-r p-2 text-muted-foreground lg:flex">
        {SIDE_NAV.map((s) => (
          <li key={s} className={cn('border-l-2 border-transparent px-4 py-2', s === 'API Keys' && 'border-brand bg-card text-foreground')}>{s}</li>
        ))}
      </ul>
      <div className="flex w-full max-w-3xl flex-col gap-5 p-5 lg:px-8">
        <h1 className="text-base font-medium">Create a new API key</h1>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">API Key Name</span>
            <input className={INPUT} placeholder="ExampleApiKey123" autoComplete="off" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">Trusted IPs to Whitelist</span>
            <input className={INPUT} placeholder="Enter comma separated IP addresses" autoComplete="off" />
          </label>
        </div>
        <fieldset>
          <legend className="mb-2.5 font-medium">Permissions</legend>
          <div className="rounded-md border">
            <Permission title="Read Data" note="All API keys have read permissions" checked disabled />
            <Permission title="Trading" note="Select this to give trading permissions" checked={trading === 'full'} onChange={toggle('full')} />
            <Permission title="Trading under a mandate" note="Every order from this key is checked against your signed limits first"
                        checked={trading === 'mandate'} onChange={toggle('mandate')}>
              {trading === 'mandate' && <div ref={summary} className="mt-3.5 scroll-mb-5 sm:ml-8"><MandateSummary approved={approved} onEdit={onEdit} /></div>}
            </Permission>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" className="text-white" disabled>Create API key</Button>
          <span className="text-xs text-muted-foreground">Off in this concept: no key is created.</span>
        </div>
      </div>
    </div>
  )
}

function MandateSummary({ approved, onEdit }: { approved: Approved | null; onEdit: () => void }) {
  const now = useNow()
  if (!approved) {
    return (
      <div className="rounded-md border border-dashed border-input px-4 py-4">
        <p className="font-medium">No mandate signed yet</p>
        <p className="mt-0.5 text-muted-foreground">Sign one in Mandate and its limits appear here.</p>
        <button type="button" className={cn(LINK, 'mt-2')} onClick={onEdit}>Create mandate</button>
      </div>
    )
  }
  const left = countdown(approved.card.expires_at, now)
  return (
    <div className="flex flex-col gap-3.5 rounded-md border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {left ? <><span className="text-pass">Active</span>, expires in <span className="num">{left}</span></> : <span className="text-block">Expired: only exits pass</span>}
        </span>
        <button type="button" className={LINK} onClick={onEdit}>Edit mandate</button>
      </div>
      <RuleChips card={approved.card} />
      <p className="text-xs text-muted-foreground">Card hash (sha256) <span className="num break-all text-foreground">{approved.hash}</span></p>
    </div>
  )
}

/* ---- screen 2: order ticket ---- */

const SYMBOL = 'ETHUSD'
const PCTS = [10, 25, 50, 75, 100]
const price = (x: number | null | undefined) => (x == null ? 'n/a' : `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

function MarketBar({ spec, error }: { spec?: Snapshot; error?: string }) {
  // Colour the price by its last move, like the exchange does.
  const mark = spec?.mark_price
  const [seen, setSeen] = useState<{ mark?: number; up: boolean }>({ mark, up: true })
  if (mark !== undefined && mark !== seen.mark) setSeen({ mark, up: seen.mark === undefined || mark > seen.mark })

  const stats: [string, string][] = spec ? [
    ['Index price', price(spec.spot_price)],
    ['Best bid', price(spec.quotes.best_bid)],
    ['Best ask', price(spec.quotes.best_ask)],
    ['Funding', spec.funding_rate == null ? 'n/a' : `${spec.funding_rate.toFixed(4)}%`],
  ] : []
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b px-5 py-3">
      <h1 className="text-base font-semibold">{SYMBOL}</h1>
      {spec ? (
        <span className={cn('num text-lg font-semibold', seen.up ? 'text-pass' : 'text-block')} title="Mark price, refreshed every 15 seconds while a mandate is signed or an order is typed">{price(spec.mark_price)}</span>
      ) : <span className="text-muted-foreground">{error ? 'Price unavailable, retrying' : 'Loading price…'}</span>}
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {stats.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="num text-xs">{v}</dd></div>)}
      </dl>
      {spec && error && <span className="text-xs text-resize">Price delayed, retrying</span>}
    </div>
  )
}

function Ticket({ order: ctx, last, log, onEdit, onTyping }: Omit<Props, 'onEditMandate'> & { onEdit: () => void }) {
  const order = useOrder(ctx)
  const { form, set } = order
  const typing = form.size.trim() !== ''
  useEffect(() => {
    onTyping(typing)
    return () => onTyping(false)
  }, [typing, onTyping])
  const spec = ctx.specs[SYMBOL]
  const cv = spec?.contract_value
  const held = toLegs(ctx.rows).filter((l) => l.symbol === SYMBOL && Number.isFinite(l.qty)).reduce((t, l) => t + l.qty, 0)
  const lots = (pct: number) => (cv ? Math.floor((Math.abs(held) / cv) * (pct / 100) + 1e-9) : 0)
  const size = Number(form.size)
  const limit = form.order_type === 'limit_order'
  const unit = limit && Number(form.limit_price) > 0 ? Number(form.limit_price) : spec?.mark_price

  return (
    <div className="flex min-h-full flex-col">
      <MarketBar spec={spec} error={ctx.specErrors[SYMBOL]} />
      <div className="grid flex-1 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="order-2 flex min-w-0 flex-col gap-6 p-5 lg:order-1">
          <Positions ctx={ctx} />
          <Checks log={log} />
        </div>

        <form className="order-1 flex flex-col gap-3 border-l p-4 lg:order-2" onSubmit={(e) => { e.preventDefault(); order.submit() }}>
          <div className="grid grid-cols-2 rounded-md border p-0.5" role="group" aria-label="Side">
            {([['buy', 'Long', 'border-pass bg-pass/20 text-pass'], ['sell', 'Short', 'border-block bg-block/20 text-block']] as const).map(([side, label, on]) => (
              <button key={side} type="button" aria-pressed={form.side === side} onClick={() => set({ side })}
                      className={cn('h-8 rounded-sm border border-transparent font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring', form.side === side ? on : 'text-muted-foreground')}>
                {label}
              </button>
            ))}
          </div>

          <div className="flex gap-5" role="group" aria-label="Order type">
            {([['limit_order', 'Limit'], ['market_order', 'Market']] as const).map(([t, label]) => (
              <button key={t} type="button" aria-pressed={form.order_type === t} onClick={() => set({ order_type: t })}
                      className={cn('border-b-2 pb-1 outline-none focus-visible:ring-2 focus-visible:ring-ring', form.order_type === t ? 'border-brand font-medium' : 'border-transparent text-muted-foreground')}>
                {label}
              </button>
            ))}
          </div>

          {limit && (
            <label className="flex items-center rounded-md border bg-card focus-within:border-brand">
              <span className="pl-3 text-muted-foreground">Limit price</span>
              <input className="num h-10 min-w-0 flex-1 bg-transparent px-3 text-right outline-none" inputMode="decimal" value={form.limit_price}
                     placeholder={spec?.mark_price?.toFixed(2)} onChange={(e) => set({ limit_price: e.target.value })} />
              <span className="pr-3">USD</span>
            </label>
          )}

          <div>
            <div className="rounded-md border bg-card focus-within:border-brand">
              <label className="flex items-center">
                <span className="sr-only">Quantity in lots</span>
                <input className="num h-10 min-w-0 flex-1 bg-transparent px-3 outline-none placeholder:font-sans placeholder:text-muted-foreground" inputMode="numeric"
                       placeholder="Enter Quantity" value={form.size} aria-invalid={order.preview.status === 'invalid'} onChange={(e) => set({ size: e.target.value })} />
                <span className="pr-3">Lot</span>
              </label>
              <div className="grid grid-cols-5 border-t" role="group" aria-label="Percent of your position">
                {PCTS.map((pct) => (
                  <button key={pct} type="button" disabled={lots(pct) < 1} aria-pressed={lots(pct) >= 1 && size === lots(pct)} onClick={() => set({ size: String(lots(pct)) })}
                          className={cn('num h-7 text-xs outline-none hover:text-brand-2 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40', lots(pct) >= 1 && size === lots(pct) && 'text-brand-2')}>
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-1 flex justify-between gap-3 text-xs text-muted-foreground">
              <span><Prose>{held ? `% of your ${coin(Math.abs(held))} ETH position` : 'No ETHUSD position for % sizes'}</Prose></span>
              <span><Prose>{!cv ? '' : size > 0 && unit ? `${coin(size * cv)} ETH, about ${usd(size * cv * unit)}` : `1 Lot = ${cv} ETH`}</Prose></span>
            </div>
          </div>

          <label className="flex items-center gap-2 self-start">
            <input type="checkbox" className="size-4 accent-brand" checked={form.reduce_only} onChange={(e) => set({ reduce_only: e.target.checked })} /> Reduce Only
          </label>

          <Button type="submit" size="lg" className="bg-brand-2 font-semibold text-[#18191e] hover:bg-brand-2/90" disabled={!order.canSubmit}>
            {order.busy ? 'Checking…' : `${form.side === 'buy' ? 'Long' : 'Short'} ${SYMBOL}`}
          </Button>
          <OrderCheck order={order} />
          {ctx.approved
            ? <BudgetMeters approved={ctx.approved} usedCoin={ctx.usedCoin} last={last?.result ?? null} pending={order.pending} compact />
            : <button type="button" className={cn(LINK, 'self-start')} onClick={onEdit}>Create mandate</button>}
        </form>
      </div>
    </div>
  )
}

const TH = 'pb-2 font-normal'

function Positions({ ctx }: { ctx: OrderContext }) {
  return (
    <section>
      <h2 className="mb-2.5 font-medium">Positions <span className="font-normal text-muted-foreground">(simulated)</span></h2>
      {!ctx.rows.length ? <p className="border-t py-4 text-muted-foreground">No open positions.</p> : (
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full">
            <thead className="text-xs text-muted-foreground">
              <tr><th className={cn(TH, 'text-left')}>Symbol</th><th className={cn(TH, 'text-right')}>Size</th><th className={cn(TH, 'text-right')}>Mark price</th><th className={cn(TH, 'text-right')}>Value</th></tr>
            </thead>
            <tbody>
              {ctx.rows.map((r, i) => {
                const s = ctx.specs[r.symbol], qty = Number(r.size_coin)
                return (
                  <tr key={i} className="border-t">
                    <td className="py-2">{r.symbol}</td>
                    <td className={cn('num py-2 text-right', r.side === 'long' ? 'text-pass' : 'text-block')}>{r.side === 'long' ? '+' : '−'}{r.size_coin}</td>
                    <td className="num py-2 text-right">{s ? price(s.mark_price) : '…'}</td>
                    <td className="num py-2 text-right">{s && Number.isFinite(qty) ? usd(qty * s.mark_price) : '…'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Checks({ log }: { log: LogState }) {
  const checks = log.entries.filter((e) => e.kind === 'check').reverse()
  return (
    <section>
      <h2 className="mb-2.5 font-medium">Agent orders checked by Mandate</h2>
      {log.status === 'error' && <p role="alert" className="pb-2 text-block">Could not load the latest orders: {log.error}</p>}
      {!checks.length ? (
        <p className="border-t py-4 text-muted-foreground">{log.status === 'loading' ? 'Loading…' : 'None yet. Orders from this ticket and the trading desk both show here.'}</p>
      ) : (
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full">
            <thead className="text-xs text-muted-foreground">
              <tr><th className={cn(TH, 'text-left')}>Time</th><th className={cn(TH, 'text-left')}>Order</th><th className={cn(TH, 'text-right')}>Asked</th><th className={cn(TH, 'text-right')}>Allowed</th><th className={cn(TH, 'text-right')}>Added loss</th><th className={cn(TH, 'text-right')}>Result</th></tr>
            </thead>
            <tbody>
              {checks.map((e) => (
                <tr key={e.hash} className="border-t whitespace-nowrap">
                  <td className="num py-2 pr-3 text-xs text-muted-foreground">{istClock(e.time)}</td>
                  <td className="py-2 pr-3">{e.side} {e.symbol}</td>
                  <td className="num py-2 pl-3 text-right">{coin(e.asked_coin!)}</td>
                  <td className="num py-2 pl-3 text-right">{coin(e.sent_coin!)}</td>
                  <td className="num py-2 pl-3 text-right">{inr(e.added_loss_inr!)}</td>
                  <td className="py-2 pl-3 text-right"><DecisionBadge decision={e.decision!} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
