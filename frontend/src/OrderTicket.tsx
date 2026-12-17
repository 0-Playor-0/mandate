// Delta's order ticket, with the mandate's live check right under the submit button.
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { optionLabel, usd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { coin } from './api'
import { OrderCheck } from './CheckStrip'
import { toLegs } from './preview'
import { RequestBody } from './RequestBody'
import type { CheckResponse, OrderForm, PositionRow, Snapshot } from './types'
import { Prose, SourceTag, SymbolSelect, type ChainState } from './ui'
import { EMPTY_ORDER, type OrderState } from './useOrder'

const PCTS = [10, 25, 50, 75, 100]
const HOUR = 3600_000

export function OrderTicket({ order, specs, rows, chain, onRetryChain, last, notice }: {
  order: OrderState; specs: Record<string, Snapshot>; rows: PositionRow[]; chain: ChainState; onRetryChain: () => void; last: CheckResponse | null
  notice?: ReactNode // shown above the ticket
}) {
  const { form, set } = order
  const options = chain.chain?.expiries.flatMap((e) => e.options) ?? []
  const cvOf = (s: string) => specs[s]?.contract_value ?? options.find((o) => o.symbol === s)?.contract_value
  const spec = specs[form.symbol], cv = cvOf(form.symbol), und = spec?.underlying ?? 'coin'
  const held = toLegs(rows).filter((l) => l.symbol === form.symbol && Number.isFinite(l.qty)).reduce((t, l) => t + l.qty, 0)
  const lots = (pct: number) => (cv ? Math.floor((Math.abs(held) / cv) * (pct / 100) + 1e-9) : 0)
  const size = Number(form.size)
  const limit = form.order_type === 'limit_order'
  const unit = limit && Number(form.limit_price) > 0 ? Number(form.limit_price) : spec?.mark_price

  // Examples fill the ticket and nothing more: the order is still the trader's to submit.
  const call = chain.chain?.expiries.find((e) => new Date(e.expiry).getTime() > order.now + HOUR)
    ?.options.filter((o) => o.kind === 'call' && o.strike > chain.chain!.spot_price).sort((a, b) => a.strike - b.strike)[0]
  const leg = rows.find((r) => Number(r.size_coin) > 0)
  const perpCv = cvOf('ETHUSD'), legCv = leg && cvOf(leg.symbol)
  const examples: [string, string, Partial<OrderForm> | undefined][] = [
    ['ex-short', 'Short 1 ETH', perpCv ? { size: String(Math.round(1 / perpCv)) } : undefined],
    ['ex-calls', 'Sell 5 ETH calls', call && { symbol: call.symbol, size: String(Math.round(5 / call.contract_value)) }],
    ['ex-close', 'Close position', leg && legCv ? { symbol: leg.symbol, side: leg.side === 'long' ? 'sell' : 'buy', size: String(Math.round(Number(leg.size_coin) / legCv)), reduce_only: true } : undefined],
  ]
  const buy = form.side === 'buy'

  return (
    <form className="scroll-thin flex min-h-0 flex-col gap-3 border-l p-4 lg:overflow-y-auto" aria-label="Order ticket" onSubmit={(e) => { e.preventDefault(); order.submit() }}>
      {notice}
      <div className="grid grid-cols-2 rounded-sm bg-[#101013] p-1" role="group" aria-label="Side">
        {([['buy', 'Long', 'border-pass bg-pass/20 text-pass'], ['sell', 'Short', 'border-block bg-block/20 text-block']] as const).map(([side, label, on]) => (
          <button key={side} type="button" aria-pressed={form.side === side} onClick={() => set({ side })}
                  className={cn('h-8 rounded-sm border border-transparent font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring', form.side === side && on)}>{label}</button>
        ))}
      </div>

      <label className="flex items-center rounded-sm bg-input pr-2 pl-3">
        <span className="text-muted-foreground">Contract</span>
        <span className="min-w-0 flex-1 [&_select]:border-0 [&_select]:bg-transparent [&_select]:text-right"><SymbolSelect value={form.symbol} onChange={(symbol) => set({ symbol, limit_price: '' })} chain={chain} /></span>
      </label>

      <div className="flex gap-5 border-b" role="group" aria-label="Order type">
        {([['limit_order', 'Limit'], ['market_order', 'Market']] as const).map(([t, label]) => (
          <button key={t} type="button" aria-pressed={form.order_type === t} onClick={() => set({ order_type: t })}
                  className={cn('-mb-px border-b-2 pb-2 outline-none focus-visible:ring-2 focus-visible:ring-ring', form.order_type === t ? 'border-brand font-medium' : 'border-transparent text-muted-foreground')}>{label}</button>
        ))}
      </div>

      {limit && (
        <label className="flex items-center rounded-sm bg-input px-3 focus-within:ring-1 focus-within:ring-ring">
          <span className="text-muted-foreground">Limit Price</span>
          <input className="num h-10 min-w-0 flex-1 bg-transparent px-3 text-right outline-none" inputMode="decimal" value={form.limit_price} placeholder={spec?.mark_price.toFixed(2)} onChange={(e) => set({ limit_price: e.target.value })} />
          <span>USD</span>
        </label>
      )}

      <div>
        <div className="rounded-sm bg-input focus-within:ring-1 focus-within:ring-ring">
          <label className="flex items-center px-3">
            <span className="sr-only">Quantity in lots</span>
            <input className="num h-10 min-w-0 flex-1 bg-transparent outline-none placeholder:font-sans placeholder:text-muted-foreground" inputMode="numeric" placeholder="Enter Quantity"
                   value={form.size} aria-invalid={order.preview.status === 'invalid'} onChange={(e) => set({ size: e.target.value })} />
            <span className="font-medium">Lot</span>
          </label>
          <div className="grid grid-cols-5 border-t" role="group" aria-label="Percent of your position">
            {PCTS.map((pct) => {
              const n = lots(pct), on = n >= 1 && size === n
              return <button key={pct} type="button" disabled={n < 1} aria-pressed={on} onClick={() => set({ size: String(n) })}
                             className={cn('num h-7 text-xs outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40', on && 'text-brand')}>{pct}%</button>
            })}
          </div>
        </div>
        <div className="mt-1 flex justify-between gap-3 text-xs text-muted-foreground">
          <span><Prose>{held ? `% of your ${coin(Math.abs(held))} ${und}` : 'Nothing held for % sizes'}</Prose></span>
          <span><Prose>{!cv ? '' : size > 0 && unit ? `${coin(size * cv)} ${und} ≈ ${usd(size * cv * unit)}` : `1 Lot = ${cv} ${und}`}</Prose></span>
        </div>
      </div>

      <label className="flex items-center gap-2 self-start">
        <input type="checkbox" className="size-4 accent-brand" checked={form.reduce_only} onChange={(e) => set({ reduce_only: e.target.checked })} /> Reduce Only
      </label>

      <Button type="submit" size="lg" data-demo="submit" className={cn('font-semibold text-white', buy ? 'bg-pass hover:bg-pass/90' : 'bg-block hover:bg-block/90')} disabled={!order.canSubmit}>
        {order.busy ? 'Checking…' : `${buy ? 'Long' : 'Short'} ${optionLabel(form.symbol)}`}
      </Button>
      <div data-demo="verdict"><OrderCheck order={order} /></div>
      {order.decided && <RequestBody key={last?.log_entry.seq} body={order.decided.order_payload} />}
      {order.decided && last?.result === order.decided && (
        <p className="text-xs text-muted-foreground"><SourceTag source={last.explanation.source} /> <Prose>{last.explanation.text}</Prose></p>
      )}

      <div className="mt-auto flex flex-col gap-1.5 border-t pt-3">
        <span className="text-xs text-muted-foreground">Try what an agent might send</span>
        <div className="flex flex-wrap gap-1.5">
          {examples.map(([id, label, fill]) => (
            <button key={id} type="button" data-demo={id} disabled={!fill || order.busy} onClick={() => set({ ...EMPTY_ORDER, ...fill })}
                    className="h-7 rounded-sm bg-card px-2.5 text-xs outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"><Prose>{label}</Prose></button>
          ))}
        </div>
        {chain.status === 'error' && <ErrorLine onRetry={onRetryChain} />}
      </div>
    </form>
  )
}

const ErrorLine = ({ onRetry }: { onRetry: () => void }) => (
  <p role="alert" className="text-xs text-block">Options didn't load. <button type="button" className="underline" onClick={onRetry}>Try again</button></p>
)
