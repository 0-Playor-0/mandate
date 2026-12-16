import { useEffect, useState } from 'react'
import { api, coin, inr } from './api'
import type { Approved, Card, Chain, Draft, PositionRow, Scenario, Snapshot } from './types'

interface Props {
  rows: PositionRow[]
  setRows: (rows: PositionRow[]) => void
  positionStatus: string
  specs: Record<string, Snapshot>
  ensureSpec: (symbol: string) => void
  chain: Chain | null
  approved: Approved | null
  setApproved: (a: Approved | null) => void
  scenario: Scenario
  setScenario: (s: Scenario) => void
}

const PERPS = ['ETHUSD', 'BTCUSD']
const DEFAULT_TASK = 'Hedge my ETH a bit till morning'

export function optionLabel(symbol: string): string {
  // C-ETH-1450-181226 → "ETH 1450 call · 18 Dec"
  const [k, und, strike, d] = symbol.split('-')
  if (!d) return symbol
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${und} ${strike} ${k === 'C' ? 'call' : 'put'} · ${Number(d.slice(0, 2))} ${months[Number(d.slice(2, 4)) - 1]}`
}

export function SymbolSelect({ value, onChange, chain }: { value: string; onChange: (s: string) => void; chain: Chain | null }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <optgroup label="Perpetuals">
        {PERPS.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </optgroup>
      {chain?.expiries.map((e) => (
        <optgroup key={e.expiry} label={`${chain.underlying} options · ${new Date(e.expiry).toUTCString().slice(5, 16)}`}>
          {e.options.map((o) => (
            <option key={o.symbol} value={o.symbol}>{optionLabel(o.symbol)}</option>
          ))}
        </optgroup>
      ))}
      {!PERPS.includes(value) && !chain?.expiries.some((e) => e.options.some((o) => o.symbol === value)) && (
        <option value={value}>{value}</option>
      )}
    </select>
  )
}

function Countdown({ until }: { until: string }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const ms = new Date(until).getTime() - now
  if (ms <= 0) return <span className="bad">expired: only exits pass</span>
  const s = Math.floor(ms / 1000)
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60
  return <span className="mono">{`${hh}h ${String(mm).padStart(2, '0')}m ${String(ss).padStart(2, '0')}s`}</span>
}

const istTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) + ' IST'

export function Tag({ source }: { source: 'ai' | 'template' }) {
  return (
    <span className={`tag tag-${source}`} title={source === 'ai' ? 'Written by Gemini, checked by code' : 'Gemini unavailable or rejected: written by plain code'}>
      {source === 'ai' ? 'AI' : 'template'}
    </span>
  )
}

export default function TraderPanel(p: Props) {
  const [text, setText] = useState(DEFAULT_TASK)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [edit, setEdit] = useState<{ size: string; budget: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const updateRow = (i: number, patch: Partial<PositionRow>) => {
    const rows = p.rows.map((r, j) => (j === i ? { ...r, ...patch } : r))
    if (patch.symbol) {
      rows[i].entry = ''
      p.ensureSpec(patch.symbol)
    }
    p.setRows(rows)
  }

  async function runDraft(answer?: number) {
    setBusy(answer ? 'answer' : 'draft')
    setError(null)
    try {
      const d = await api<Draft>('/api/card/draft', 'POST', { text, answer_size_coin: answer ?? null })
      setDraft(d)
      setEdit(d.card ? { size: String(d.card.max_order_coin), budget: String(d.card.max_added_loss_inr) } : null)
    } catch (e) {
      setError(String((e as Error).message))
    } finally {
      setBusy(null)
    }
  }

  async function approve() {
    if (!draft?.card || !edit) return
    setBusy('approve')
    setError(null)
    try {
      const card: Card = { ...draft.card, max_order_coin: Number(edit.size), max_added_loss_inr: Number(edit.budget) }
      const res = await api<Omit<Approved, 'approval_shock_pct'>>('/api/card/approve', 'POST', { card, scenario: p.scenario })
      p.setApproved({ ...res, approval_shock_pct: p.scenario.shock_pct })
      setDraft(null)
    } catch (e) {
      setError(String((e as Error).message))
    } finally {
      setBusy(null)
    }
  }

  const defaults = new Set(draft?.defaults_used ?? [])
  const card = p.approved?.card

  return (
    <section className="panel">
      <h2>1 · Trader</h2>

      <div className="block">
        <div className="label-row">
          <span className="label">Position (simulated)</span>
          <span className="muted small">{p.positionStatus}</span>
        </div>
        {!p.rows.length && <span className="muted">No position: add a leg, or draft a mandate for new trades.</span>}
        {p.rows.map((r, i) => {
          const mark = p.specs[r.symbol]?.mark_price
          return (
            <div className="pos-row" key={i}>
              <SymbolSelect value={r.symbol} onChange={(s) => updateRow(i, { symbol: s })} chain={p.chain} />
              <select value={r.side} onChange={(e) => updateRow(i, { side: e.target.value as 'long' | 'short' })}>
                <option value="long">long</option>
                <option value="short">short</option>
              </select>
              <input aria-label="size in coin" inputMode="decimal" value={r.size_coin}
                     onChange={(e) => updateRow(i, { size_coin: e.target.value })} />
              <input aria-label="entry price" inputMode="decimal" placeholder={mark ? mark.toFixed(2) : 'entry'}
                     value={r.entry} onChange={(e) => updateRow(i, { entry: e.target.value })} />
              <button className="ghost" title="Remove leg" onClick={() => p.setRows(p.rows.filter((_, j) => j !== i))}>×</button>
            </div>
          )
        })}
        <div className="row-gap">
          <button className="ghost" onClick={() => p.setRows([...p.rows, { symbol: 'ETHUSD', side: 'long', size_coin: '0.1', entry: '' }])}>
            + leg
          </button>
          <span className="muted small">size in coin · entry defaults to live mark (display only)</span>
        </div>
      </div>

      <div className="block">
        <span className="label">Task for the agent</span>
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
        <button className="primary" disabled={!!busy || !text.trim()} onClick={() => runDraft()}>
          {busy === 'draft' ? 'Drafting…' : 'Draft mandate'}
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {draft?.clarifying_question && (
        <div className="block question">
          <div className="label-row">
            <span>{draft.clarifying_question.question}</span>
            <Tag source={draft.source} />
          </div>
          <div className="row-gap">
            {draft.clarifying_question.options.map((o) => (
              <button key={o.label} disabled={!!busy} onClick={() => runDraft(o.size_coin)}>{o.label}</button>
            ))}
          </div>
        </div>
      )}

      {draft?.card && edit && (
        <div className="block card-draft">
          <div className="label-row">
            <span className="label">Draft mandate card</span>
            <Tag source={draft.source} />
          </div>
          <div className="chips">
            <span className="chip">{draft.card.allowed_underlyings.join(', ')} only</span>
            <span className="chip">{draft.card.mode === 'hedge_only' ? 'hedge only' : 'any direction'}</span>
            <label className="chip edit">
              ≤ <input inputMode="decimal" value={edit.size} onChange={(e) => setEdit({ ...edit, size: e.target.value })} />
              {draft.card.allowed_underlyings[0]} total
            </label>
            <label className={`chip edit budget ${defaults.has('max_added_loss_inr') ? 'default' : ''}`}>
              ₹ <input inputMode="decimal" value={edit.budget} onChange={(e) => setEdit({ ...edit, budget: e.target.value })} />
              max added loss{defaults.has('max_added_loss_inr') && <em> (default)</em>}
            </label>
            <span className={`chip ${defaults.has('expires_at') ? 'default' : ''}`}>
              expires {istTime(draft.card.expires_at)}{defaults.has('expires_at') && <em> (default)</em>}
            </span>
          </div>
          <button className="primary" disabled={!!busy} onClick={approve}>
            {busy === 'approve' ? 'Approving…' : 'Approve card'}
          </button>
        </div>
      )}

      {card && p.approved && (
        <div className="block approved">
          <div className="label-row">
            <span className="label">Approved mandate</span>
            <span className="mono small" title={p.approved.hash}>sha256 {p.approved.hash.slice(0, 12)}…</span>
          </div>
          <div className="chips">
            <span className="chip">{card.allowed_underlyings.join(', ')} only</span>
            <span className="chip">{card.mode === 'hedge_only' ? 'hedge only' : 'any direction'}</span>
            <span className="chip">≤ {coin(card.max_order_coin)} {card.allowed_underlyings[0]} total</span>
            <span className="chip budget">{inr(card.max_added_loss_inr)} max added loss</span>
          </div>
          <div className="kv">
            <span>Expires in</span><Countdown until={card.expires_at} />
            <span>Risk at approval</span>
            <span>{inr(p.approved.baseline_stress_inr)} at ±{p.approved.approval_shock_pct}%</span>
          </div>
        </div>
      )}

      <div className="block scenario">
        <span className="label">Scenario</span>
        <label className="slider">
          Shock ±{p.scenario.shock_pct}%
          <input type="range" min={1} max={50} value={p.scenario.shock_pct}
                 onChange={(e) => p.setScenario({ ...p.scenario, shock_pct: Number(e.target.value) })} />
        </label>
        <label className="inline">
          USD→INR
          <input inputMode="decimal" value={p.scenario.usd_inr}
                 onChange={(e) => p.setScenario({ ...p.scenario, usd_inr: Number(e.target.value) || 0 })} />
          <span className="muted small">assumption (editable)</span>
        </label>
      </div>
    </section>
  )
}
