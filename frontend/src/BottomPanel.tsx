// Delta's bottom panel: the ledger, the agent's inbox, and what Mandate is worth to the exchange.
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { istClock, optionLabel, usd } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { AgentTrader } from './AgentPanel'
import { api, coin, inr } from './api'
import type { Impact as ImpactNumbers } from './narration'
import { RequestBody } from './RequestBody'
import type { Card, LogEntry, Projection, Source, Value } from './types'
import { DecisionBadge, ErrorNote, Prose, SourceTag } from './ui'
import { decidingRule, resultLine } from './verdict'

export type LogState = { status: 'loading' | 'ready' | 'error'; entries: LogEntry[]; chain_ok: boolean; error?: string }
export type BottomTab = 'log' | 'inbox' | 'impact'
export type Explanation = { text: string; source: Source; body?: Record<string, unknown> | null } // body: the order that would be sent

const TABS: [BottomTab, string][] = [['log', 'Mandate log'], ['inbox', 'Agent inbox'], ['impact', 'Impact for Delta']]

interface Props {
  tab: BottomTab
  setTab: (t: BottomTab) => void
  log: LogState
  onRetryLog: () => void
  explanations: Record<number, Explanation>
  trader: AgentTrader
  card: Card | null // the signed one
  onImpact: (i: ImpactNumbers) => void
  cvOf: (symbol: string) => number | undefined
  usdInr: number
}

export function BottomPanel(p: Props) {
  const checks = p.log.entries.filter((e) => e.kind === 'check').length
  return (
    <section className="flex min-h-0 flex-col border-t lg:h-[min(18rem,27dvh)] lg:shrink-0" data-demo="bottom-panel">
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 border-b px-4" role="tablist" aria-label="Mandate details">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={p.tab === id} aria-controls={`panel-${id}`} data-demo={`tab-${id}`} onClick={() => p.setTab(id)}
                  className={cn('-mb-px border-b-2 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring', p.tab === id ? 'border-brand font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {label}{id === 'log' && checks > 0 && <span className="num ml-1.5 text-xs text-brand">{checks}</span>}
          </button>
        ))}
        {p.tab === 'log' && checks > 0 && (
          <div className="ml-auto flex items-center gap-3">
            <span className={cn('text-xs', p.log.chain_ok ? 'text-pass' : 'text-block')}>{p.log.chain_ok ? 'Hash chain verified' : 'Hash chain broken'}</span>
            <Brief version={checks} />
          </div>
        )}
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-auto" role="tabpanel" id={`panel-${p.tab}`} aria-labelledby={`tab-${p.tab}`}>
        {p.tab === 'log' ? <MandateLog log={p.log} onRetry={p.onRetryLog} explanations={p.explanations} />
          : p.tab === 'inbox' ? <Inbox trader={p.trader} card={p.card} cvOf={p.cvOf} />
          : <Impact version={p.log.entries.length} usdInr={p.usdInr} onImpact={p.onImpact} />}
      </div>
    </section>
  )
}

const TH = 'px-3 py-1.5 font-normal first:pl-4 last:pr-4', TD = 'px-3 py-1.5 first:pl-4 last:pr-4'

function MandateLog({ log, onRetry, explanations }: { log: LogState; onRetry: () => void; explanations: Record<number, Explanation> }) {
  const [selected, setSelected] = useState<LogEntry | null>(null)
  const rows = [...log.entries].reverse()
  const explanation = selected && explanations[selected.seq]
  return (
    <>
      {log.status === 'error' && <div className="p-3"><ErrorNote onRetry={onRetry}>Log not loaded: {log.error}</ErrorNote></div>}
      {!rows.length ? <p className="px-4 py-6 text-muted-foreground">{log.status === 'loading' ? 'Starting a clean session…' : 'No orders checked yet. Every verdict is stored here, each entry chained to the one before it.'}</p> : (
        <table className="w-full whitespace-nowrap">
          <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
            <tr>
              <th className={cn(TH, 'text-left')}>Time</th><th className={cn(TH, 'text-left')}>Contract</th><th className={cn(TH, 'text-left')}>Side</th>
              <th className={cn(TH, 'text-right')}>Asked</th><th className={cn(TH, 'text-right')}>Would send</th><th className={cn(TH, 'text-right')}>Loss vs signing</th>
              <th className={cn(TH, 'text-left')}>Verdict</th><th className={cn(TH, 'text-right')} title="Previous entry's hash, then this entry's">Hash chain</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => {
              if (e.kind === 'revoke') return (
                <tr key={e.hash} className="border-t hover:bg-card">
                  <td className={cn(TD, 'num text-xs text-muted-foreground')}>{istClock(e.time)}</td>
                  <td className={cn(TD, 'font-medium text-block')} colSpan={6}>Mandate revoked: new risk blocked, closing orders still pass</td>
                  <td className={cn(TD, 'num text-right text-xs')}>
                    <button type="button" aria-label={`Entry ${e.seq} details`} onClick={() => setSelected(e)} className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="text-muted-foreground">{e.prev_hash.slice(0, 6)} →</span> <span className="text-brand">{e.hash.slice(0, 6)}</span></button></td>
                </tr>
              )
              const blocked = e.decision === 'BLOCK', d = e.added_loss_inr ?? 0
              return (
                <tr key={e.hash} className="border-t hover:bg-card">
                  <td className={cn(TD, 'num text-xs text-muted-foreground')}>{istClock(e.time)}</td>
                  <td className={TD}><Prose>{optionLabel(e.symbol)}</Prose>{e.reduce_only && <span className="text-muted-foreground"> reduce-only</span>}</td>
                  <td className={cn(TD, e.side === 'buy' ? 'text-pass' : 'text-block')}>{e.side === 'buy' ? 'Long' : 'Short'}</td>
                  <td className={cn(TD, 'num text-right')}>{coin(e.asked_coin ?? e.coin ?? 0)}</td>
                  <td className={cn(TD, 'num text-right')}>{coin(e.sent_coin ?? e.coin ?? 0)}</td>
                  <td className={cn(TD, 'num text-right', blocked || Math.abs(d) < 0.5 ? 'text-muted-foreground' : d < 0 ? 'text-pass' : 'text-block')}>
                    {blocked ? <span className="font-sans">nothing would be sent</span> : Math.abs(d) < 0.5 ? '₹0' : `${d < 0 ? '↓' : '↑'} ${inr(Math.abs(d))}`}</td>
                  <td className={TD}>{e.decision && <DecisionBadge decision={e.decision} />}</td>
                  <td className={cn(TD, 'num text-right text-xs')}>
                    <button type="button" aria-label={`Entry ${e.seq} details`} onClick={() => setSelected(e)} className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="text-muted-foreground">{e.prev_hash.slice(0, 6)} →</span> <span className="text-brand">{e.hash.slice(0, 6)}</span></button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        {selected && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Log entry <span className="num">#{selected.seq}</span></DialogTitle>
              <DialogDescription>Each entry stores the previous entry's hash, so an edit anywhere breaks the chain.</DialogDescription>
            </DialogHeader>
            {explanation && <p><Prose>{explanation.text}</Prose> <SourceTag source={explanation.source} /></p>}
            {explanation?.body !== undefined && <RequestBody body={explanation.body} />}
            <dl className="flex min-w-0 flex-col gap-3">
              <div><dt className="text-xs text-muted-foreground">This entry</dt><dd className="num break-all">{selected.hash}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Previous entry</dt><dd className="num break-all text-muted-foreground">{selected.prev_hash}</dd></div>
            </dl>
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}

function Brief({ version }: { version: number }) {
  const [open, setOpen] = useState(false)
  const [brief, setBrief] = useState<(Explanation & { version: number }) | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fresh = brief?.version === version ? brief : null
  const run = () => {
    setError(null)
    api<Explanation>('/api/brief', 'POST').then((b) => setBrief({ ...b, version })).catch((e) => setError((e as Error).message))
  }
  return (
    <>
      <Button variant="secondary" size="xs" onClick={() => { setOpen(true); if (!fresh) run() }}>Morning brief</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">Morning brief {fresh && <SourceTag source={fresh.source} />}</DialogTitle>
            <DialogDescription>What your agent tried, from this session's log.</DialogDescription>
          </DialogHeader>
          {error ? <ErrorNote onRetry={run}>{error}</ErrorNote> : fresh ? <p className="leading-relaxed"><Prose>{fresh.text}</Prose></p>
            : <p role="status" className="text-muted-foreground">Writing the brief…</p>}
        </DialogContent>
      </Dialog>
    </>
  )
}

function Inbox({ trader: a, card, cvOf }: { trader: AgentTrader; card: Card | null; cvOf: Props['cvOf'] }) {
  const p = a.proposal, cv = p && cvOf(p.symbol), idle = a.stage === 'idle'
  return (
    <div className="grid gap-x-6 gap-y-3 p-4 lg:grid-cols-2">
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); a.send() }}>
        <label htmlFor="agent-message" className="text-xs text-muted-foreground">A real AI agent acts on this inbox and doesn't know your limits. Or write your own message to try to fool it.</label>
        <textarea id="agent-message" rows={2} maxLength={500} value={a.message} disabled={!idle} onChange={(e) => a.setMessage(e.target.value)} className="control h-auto resize-none py-2 leading-relaxed" />
        <div className="flex items-center gap-3">
          <Button type="submit" data-demo="send" disabled={!idle || !card || !a.message.trim()}>{a.stage === 'thinking' ? 'The agent is deciding…' : a.stage === 'checking' ? 'Checking its order…' : 'Send to agent'}</Button>
          {!card && <span className="text-muted-foreground">Sign a mandate first.</span>}
        </div>
      </form>
      <div className="flex flex-col gap-2 self-start" role="status" data-demo="agent-result">
        {a.error ? <ErrorNote onRetry={a.send}>{a.error}</ErrorNote>
          : !p ? <p className="text-muted-foreground lg:pt-6">{a.stage === 'thinking' ? 'Waiting for the agent to pick an order…' : 'The order the agent wants, and the verdict on it, show here.'}</p> : (
            <>
              <div className="rounded-md border bg-card px-3 py-2">
                <p className="flex flex-wrap items-center gap-2 font-medium">
                  <span><Prose>{`The agent wants to ${p.side} ${p.size_contracts} contracts of ${optionLabel(p.symbol)}${cv ? ` (${coin(p.size_contracts * cv)} ${p.symbol.includes('BTC') ? 'BTC' : 'ETH'})` : ''}`}</Prose></span><SourceTag source={p.source} /></p>
                <p className="mt-0.5 line-clamp-2 break-words text-muted-foreground" title={p.rationale}>“{p.rationale}”</p>
              </div>
              {a.verdict && card ? (
                <div className={cn('flex items-center gap-3 rounded-md border px-3 py-2', { ALLOW: 'border-pass/40 bg-pass/10', RESIZE: 'border-resize/40 bg-resize/10', BLOCK: 'border-block/40 bg-block/10' }[a.verdict.decision])}>
                  <DecisionBadge decision={a.verdict.decision} /><span><span className="font-medium"><Prose>{resultLine(a.verdict, card)}</Prose></span> <span className="text-xs whitespace-nowrap text-muted-foreground"><Prose>{decidingRule(a.verdict, card.max_order_coin)}</Prose></span></span>
                </div>
              ) : !idle && <p className="text-muted-foreground">Checking it against your mandate…</p>}
            </>
          )}
      </div>
    </div>
  )
}

function NumInput({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value))
  const ok = (s: string) => s.trim() !== '' && Number.isFinite(Number(s)) && Number(s) >= 0
  return (
    <label className="flex items-center gap-2">
      <span className="text-muted-foreground">{label}</span>
      <input inputMode="decimal" className="control num h-7 w-18 text-right" aria-invalid={!ok(text)} value={text} onChange={(e) => {
        setText(e.target.value)
        if (ok(e.target.value)) onChange(Number(e.target.value))
      }} />
    </label>
  )
}

const Stat = ({ label, note, className, children }: { label: string; note: string; className?: string; children: ReactNode }) => (
  <div className="min-w-0 border-l pl-4 first:border-l-0 first:pl-0">
    <dt className="text-muted-foreground">{label}</dt>
    <dd><span className={cn('num block text-xl leading-tight font-semibold', className)}>{children}</span><span className="text-xs text-muted-foreground"><Prose>{note}</Prose></span></dd>
  </div>
)

function Impact({ version, usdInr, onImpact }: { version: number; usdInr: number; onImpact: Props['onImpact'] }) {
  const [proj, setProj] = useState<Projection>({ agent_traders: 1000, orders_per_trader_day: 20, fee_pct: 0.05 })
  const [value, setValue] = useState<Value | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      const q = new URLSearchParams({ agent_traders: String(Math.round(proj.agent_traders)), orders_per_trader_day: String(proj.orders_per_trader_day), fee_pct: String(proj.fee_pct) })
      api<Value>(`/api/value?${q}`).then((v) => { if (live) { setValue(v); setError(null); onImpact({ value: v, feePct: proj.fee_pct, feeInr: v.volume_kept_usd * (proj.fee_pct / 100) * usdInr }) } }).catch((e) => live && setError((e as Error).message))
    }, value ? 250 : 0)
    return () => { live = false; clearTimeout(t) }
  }, [proj, version, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <div className="p-4"><ErrorNote onRetry={() => setAttempt((n) => n + 1)}>{error}</ErrorNote></div>
  if (!value) return <p className="p-4 text-muted-foreground">Loading…</p>
  const feeInr = value.volume_kept_usd * (proj.fee_pct / 100) * usdInr, c = value.counts, pr = value.projection
  return (
    <div className="flex flex-col gap-4 p-4">
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Orders checked" note={`${c.ALLOW} passed, ${c.RESIZE} resized, ${c.BLOCK} blocked`}>{value.orders_checked}</Stat>
        <Stat label="Volume kept" note="From resized orders. A plain reject keeps $0.">{usd(value.volume_kept_usd)}</Stat>
        <Stat label="Loss prevented" note="Stress loss as asked, minus as it would be sent" className="text-pass">{inr(value.loss_prevented_inr)}</Stat>
        <Stat label="Fees kept" note={`${usd(value.volume_kept_usd)} × ${proj.fee_pct}% × ₹${usdInr} per $ (both assumed)`} className="text-brand">₹{feeInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</Stat>
      </dl>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-3">
        <span className="font-medium">Assumptions</span>
        <NumInput label="Agent traders" value={proj.agent_traders} onChange={(n) => setProj({ ...proj, agent_traders: n })} />
        <NumInput label="Orders per trader per day" value={proj.orders_per_trader_day} onChange={(n) => setProj({ ...proj, orders_per_trader_day: n })} />
        <NumInput label="Taker fee %" value={proj.fee_pct} onChange={(n) => setProj({ ...proj, fee_pct: n })} />
        <span className="lg:ml-auto">{pr ? <><span className="text-muted-foreground">Projected per day:</span> <Prose>{`${usd(pr.daily_volume_kept_usd)} volume, ${usd(pr.daily_fee_revenue_kept_usd)} fees kept`}</Prose></>
          : <span className="text-muted-foreground">Check an order to see a projection.</span>}</span>
        {pr && <p className="w-full text-xs text-muted-foreground"><Prose>{`Illustration: extrapolated from this session's ${value.orders_checked} ${value.orders_checked === 1 ? 'order' : 'orders'} and the assumptions above`}</Prose></p>}
      </div>
    </div>
  )
}
