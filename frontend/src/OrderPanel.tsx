import { useState } from 'react'
import { api, coin, inr, signed } from './api'
import { SymbolSelect, Tag } from './TraderPanel'
import type { Approved, Chain, CheckResponse, OrderForm, PositionRow, RiskState, Scenario, Snapshot } from './types'

interface Props {
  chain: Chain | null
  specs: Record<string, Snapshot>
  ensureSpec: (symbol: string) => void
  rows: PositionRow[]
  approved: Approved | null
  scenario: Scenario
  onChecked: (r: CheckResponse) => void
  onFill: (seq: number) => Promise<void>
}

const EMPTY: OrderForm = { symbol: 'ETHUSD', side: 'sell', size: '', order_type: 'market_order', limit_price: '', reduce_only: false }
const HOUR = 3600_000

export default function OrderPanel(p: Props) {
  const [form, setForm] = useState<OrderForm>(EMPTY)
  const [res, setRes] = useState<CheckResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cvOf = (symbol: string): number | undefined =>
    p.specs[symbol]?.contract_value ??
    p.chain?.expiries.flatMap((e) => e.options).find((o) => o.symbol === symbol)?.contract_value

  const set = (patch: Partial<OrderForm>) => {
    if (patch.symbol) p.ensureSpec(patch.symbol)
    setForm({ ...form, ...patch })
  }

  // Quick-fills only pre-fill the form; the judge can edit anything before checking.
  const perpCv = cvOf('ETHUSD')
  const nearCall = (() => {
    if (!p.chain) return undefined
    const exp = p.chain.expiries.find((e) => new Date(e.expiry).getTime() > Date.now() + HOUR)
    return exp?.options.filter((o) => o.kind === 'call' && o.strike > p.chain!.spot_price).sort((a, b) => a.strike - b.strike)[0]
  })()
  const closeLeg = p.rows.find((r) => Number(r.size_coin) > 0)
  const closeCv = closeLeg && cvOf(closeLeg.symbol)
  const quick = [
    { label: 'Short 1 ETH', ok: !!perpCv, fill: () => ({ ...EMPTY, side: 'sell' as const, size: String(Math.round(1 / perpCv!)) }) },
    {
      label: 'Sell 5 ETH calls', ok: !!nearCall,
      fill: () => ({ ...EMPTY, symbol: nearCall!.symbol, side: 'sell' as const, size: String(Math.round(5 / nearCall!.contract_value)) }),
    },
    { label: 'Drip 0.15 ETH', ok: !!perpCv, fill: () => ({ ...EMPTY, side: 'sell' as const, size: String(Math.round(0.15 / perpCv!)) }) },
    {
      label: 'Close position', ok: !!closeCv,
      fill: () => ({
        ...EMPTY, symbol: closeLeg!.symbol, side: closeLeg!.side === 'long' ? ('sell' as const) : ('buy' as const),
        size: String(Math.round(Number(closeLeg!.size_coin) / closeCv!)), reduce_only: true,
      }),
    },
  ]

  async function check() {
    setBusy(true)
    setError(null)
    try {
      const order = {
        symbol: form.symbol, side: form.side, size: form.size.trim(), order_type: form.order_type,
        limit_price: form.order_type === 'limit_order' ? form.limit_price.trim() || null : null,
        reduce_only: form.reduce_only,
      }
      const r = await api<CheckResponse>('/api/order/check', 'POST', { order, scenario: p.scenario })
      setRes(r)
      p.onChecked(r)
    } catch (e) {
      setError(String((e as Error).message))
      setRes(null) // don't leave an older decision on screen next to the error
    } finally {
      setBusy(false)
    }
  }

  const cv = cvOf(form.symbol)
  const sizeN = Number(form.size)

  return (
    <section className="panel">
      <h2>2 · Agent order</h2>
      <div className="block">
        <span className="label">Quick-fill (pre-fills the form only)</span>
        <div className="row-gap">
          {quick.map((q) => (
            <button key={q.label} disabled={!q.ok} onClick={() => { const f = q.fill(); p.ensureSpec(f.symbol); setForm(f) }}>
              {q.label}
            </button>
          ))}
        </div>
      </div>

      <div className="block order-form">
        <label>Symbol <SymbolSelect value={form.symbol} onChange={(s) => set({ symbol: s })} chain={p.chain} /></label>
        <label>Side
          <select value={form.side} onChange={(e) => set({ side: e.target.value as 'buy' | 'sell' })}>
            <option value="buy">buy</option>
            <option value="sell">sell</option>
          </select>
        </label>
        <label>Size (contracts)
          <input inputMode="numeric" value={form.size} placeholder="e.g. 35" onChange={(e) => set({ size: e.target.value })} />
        </label>
        <span className="muted small coin-eq">
          {cv && Number.isFinite(sizeN) && sizeN > 0 ? `= ${coin(sizeN * cv)} coin (1 contract = ${cv})` : cv ? `1 contract = ${cv} coin` : ''}
        </span>
        <label>Type
          <select value={form.order_type} onChange={(e) => set({ order_type: e.target.value as OrderForm['order_type'] })}>
            <option value="market_order">market</option>
            <option value="limit_order">limit</option>
          </select>
        </label>
        {form.order_type === 'limit_order' && (
          <label>Limit price
            <input inputMode="decimal" value={form.limit_price} placeholder={p.specs[form.symbol]?.mark_price?.toFixed(2)}
                   onChange={(e) => set({ limit_price: e.target.value })} />
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={form.reduce_only} onChange={(e) => set({ reduce_only: e.target.checked })} /> reduce-only
        </label>
        <button className="primary wide" disabled={busy || !p.approved || !form.size.trim()} onClick={check}>
          {busy ? 'Checking…' : p.approved ? 'Check order with Mandate' : 'Approve a card first'}
        </button>
      </div>

      {error && <p className="error">{error}</p>}
      {res && <ResultCard key={res.log_entry.seq} r={res} busy={busy} onFill={p.onFill} />}
    </section>
  )
}

function StateCell({ s }: { s: RiskState }) {
  return (
    <>
      <span>{signed(s.net_coin)}</span>
      <span>{inr(s.stress_loss_inr)}</span>
      <span>{s.uncovered_short_call_coin > 0 ? <b className="bad">{coin(s.uncovered_short_call_coin)}</b> : '0'}</span>
    </>
  )
}

function FillButton({ seq, onFill }: { seq: number; onFill: (seq: number) => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [err, setErr] = useState<string | null>(null)
  if (state === 'done') return <span className="small good">Marked as filled: position updated</span>
  return (
    <span className="row-gap">
      <button disabled={state === 'busy'} title="Optional: pretend Delta filled this order, so the simulated position follows it"
              onClick={() => { setState('busy'); setErr(null); onFill(seq).then(() => setState('done')).catch((e) => { setErr((e as Error).message); setState('idle') }) }}>
        {state === 'busy' ? 'Updating…' : 'Mark as filled'}
      </button>
      {err && <span className="small bad">{err}</span>}
    </span>
  )
}

function ResultCard({ r: { result: r, explanation, log_entry }, busy, onFill }: { r: CheckResponse; busy: boolean; onFill: (seq: number) => Promise<void> }) {
  const und = r.underlying
  const sized = r.decision === 'RESIZE'
    ? `${coin(r.original_size_coin)} → ${coin(r.final_size_coin)} ${und} (${r.final_size_contracts} contracts)`
    : r.decision === 'ALLOW'
      ? `${coin(r.final_size_coin)} ${und} (${r.final_size_contracts} contracts)`
      : `requested ${coin(r.original_size_coin)} ${und}: nothing sent`
  return (
    <div className={`result ${busy ? 'stale' : ''}`}>
      <div className="result-head">
        <span className={`decision d-${r.decision}`}>{r.decision}</span>
        <div>
          <div className="big">{r.side} {r.symbol}</div>
          <div className="muted">{sized}</div>
        </div>
      </div>

      <p className="explain">{explanation.text} <Tag source={explanation.source} /></p>

      <div className="table">
        <span />
        <span className="th">Net {und}</span>
        <span className="th">Stress loss ±{r.scenario.shock_pct}%</span>
        <span className="th">Uncovered calls</span>
        <span className="th">Before</span><StateCell s={r.before} />
        <span className="th">After</span><StateCell s={r.after} />
        {r.decision !== 'ALLOW' && (<><span className="th">If sent as asked</span><StateCell s={r.requested_after} /></>)}
      </div>
      <p className="small muted">
        Added loss vs approval (as sent): <b className={r.added_loss_inr > 0 ? 'warn' : 'good'}>{inr(r.added_loss_inr)}</b>
        {' '}(approval risk {inr(r.baseline_stress_inr)}, USD→INR {r.scenario.usd_inr})
      </p>

      <span className="label">Rules, checked on the order as asked</span>
      <ul className="rules">
        {r.rules.map((x) => (
          <li key={x.id} className={x.pass === true ? 'pass' : x.pass === false ? 'fail' : 'skip'}>
            <span className="mark">{x.pass === true ? '✓' : x.pass === false ? '✗' : '–'}</span>
            <span className="rid">{x.id}</span>
            <span><b>{x.name}</b> · {x.detail}</span>
          </li>
        ))}
      </ul>

      {r.order_payload && <FillButton seq={log_entry.seq} onFill={onFill} />}

      {r.order_payload ? (
        <details>
          <summary>Ready-to-send order JSON (not sent)</summary>
          <pre>{`POST /v2/orders\n${JSON.stringify(r.order_payload, null, 2)}`}</pre>
        </details>
      ) : (
        <p className="small muted">No order payload: nothing would reach Delta.</p>
      )}
    </div>
  )
}
