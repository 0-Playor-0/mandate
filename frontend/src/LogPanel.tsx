import { useEffect, useState } from 'react'
import { api, coin, inr } from './api'
import { Tag } from './TraderPanel'
import type { Approved, LogEntry, Projection, Source, Value } from './types'

interface Props {
  approved: Approved | null
  usedCoin: number
  entries: LogEntry[]
  chainOk: boolean
  version: number // bumps whenever the log changes
}

const usd = (x: number) => `$${Math.round(x).toLocaleString('en-US')}`
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })

function NumInput({ label, value, onChange, note }: { label: string; value: number; onChange: (n: number) => void; note: string }) {
  const [text, setText] = useState(String(value))
  const valid = text.trim() !== '' && Number.isFinite(Number(text)) && Number(text) >= 0
  return (
    <label className="assume">
      <span>{label}</span>
      <input inputMode="decimal" className={valid ? '' : 'invalid'} title={valid ? '' : `not a number: using ${value}`} value={text} onChange={(e) => {
        setText(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 0) onChange(n)
      }} />
      <em>{valid ? note : `using ${value}`}</em>
    </label>
  )
}

export default function LogPanel({ approved, usedCoin, entries, chainOk, version }: Props) {
  const [proj, setProj] = useState<Projection>({ agent_traders: 1000, orders_per_trader_day: 20, fee_pct: 0.05 })
  const [value, setValue] = useState<Value | null>(null)
  const [valueErr, setValueErr] = useState<string | null>(null)
  const [brief, setBrief] = useState<{ text: string; source: Source } | null>(null)
  const [briefBusy, setBriefBusy] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => {
      const q = new URLSearchParams({
        agent_traders: String(Math.round(proj.agent_traders)),
        orders_per_trader_day: String(proj.orders_per_trader_day),
        fee_pct: String(proj.fee_pct),
      })
      api<Value>(`/api/value?${q}`).then((v) => { setValue(v); setValueErr(null) }).catch((e) => setValueErr((e as Error).message))
    }, 250)
    return () => clearTimeout(t)
  }, [proj, version])

  useEffect(() => setBrief(null), [version])

  async function runBrief() {
    setBriefBusy(true)
    try {
      setBrief(await api<{ text: string; source: Source }>('/api/brief', 'POST'))
    } catch (e) {
      setBrief({ text: `Could not build the brief: ${(e as Error).message}`, source: 'template' })
    } finally {
      setBriefBusy(false)
    }
  }

  const cap = approved?.card.max_order_coin ?? 0
  const checks = value?.orders_checked ?? 0
  const pr = value?.projection

  return (
    <section className="panel">
      <h2>3 · Log &amp; value</h2>

      <div className="block">
        <span className="label">Card size used (cumulative, R4)</span>
        {approved ? (
          <>
            <div className="meter"><div style={{ width: `${Math.min(100, (usedCoin / cap) * 100)}%` }} /></div>
            <span className="mono">{coin(usedCoin)} / {coin(cap)} {approved.card.allowed_underlyings[0]}</span>
          </>
        ) : (
          <span className="muted">No card approved yet.</span>
        )}
      </div>

      <div className="block">
        <span className="label">Value for Delta (this session)</span>
        {valueErr && <p className="error">{valueErr}</p>}
        {!checks ? (
          <span className="muted">Check an agent order to see the numbers.</span>
        ) : (
          <div className="stats">
            <div><b>{checks}</b><span>orders checked</span></div>
            <div><b>{value!.reached_delta_pct}%</b><span>reached Delta safely</span></div>
            <div className="counts">
              <span className="d-ALLOW">{value!.counts.ALLOW} allow</span>
              <span className="d-RESIZE">{value!.counts.RESIZE} resize</span>
              <span className="d-BLOCK">{value!.counts.BLOCK} block</span>
            </div>
            <div><b>{usd(value!.volume_kept_usd)}</b><span>volume kept by RESIZE (a plain reject sends $0)</span></div>
            <div><b>{inr(value!.loss_prevented_inr)}</b><span>worst-case loss prevented (stress as asked − as sent, per order, never below 0)</span></div>
          </div>
        )}
      </div>

      <div className="block">
        <span className="label">Projection: assumptions × this session's rates</span>
        <div className="assumptions">
          <NumInput label="Agent traders" value={proj.agent_traders} onChange={(n) => setProj({ ...proj, agent_traders: n })} note="assumption" />
          <NumInput label="Orders / trader / day" value={proj.orders_per_trader_day} onChange={(n) => setProj({ ...proj, orders_per_trader_day: n })} note="assumption" />
          <NumInput label="Delta fee %" value={proj.fee_pct} onChange={(n) => setProj({ ...proj, fee_pct: n })} note="assumed" />
        </div>
        {pr ? (
          <>
            <div className="kv small">
              <span>Measured resize rate</span><span>{pr.measured_resize_rate_pct}%</span>
              <span>Measured kept / resize</span><span>{usd(pr.measured_kept_usd_per_resize)}</span>
            </div>
            <div className="stats">
              <div><b>{usd(pr.daily_volume_kept_usd)}</b><span>daily volume kept</span></div>
              <div><b>{usd(pr.daily_fee_revenue_kept_usd)}</b><span>daily fee revenue kept</span></div>
            </div>
          </>
        ) : (
          <span className="muted small">Needs at least one checked order.</span>
        )}
      </div>

      <div className="block">
        <div className="label-row">
          <span className="label">Morning brief</span>
          {brief && <Tag source={brief.source} />}
        </div>
        <button disabled={!checks || briefBusy} onClick={runBrief}>{briefBusy ? 'Writing…' : 'Morning brief'}</button>
        {brief && <p className="brief">{brief.text}</p>}
      </div>

      <div className="block">
        <div className="label-row">
          <span className="label">Decision log</span>
          {entries.length > 0 && (
            <span className={`small ${chainOk ? 'good' : 'bad'}`}>{chainOk ? 'hash chain verified ✓' : 'hash chain broken ✗'}</span>
          )}
        </div>
        {!entries.length ? (
          <span className="muted">No orders checked yet.</span>
        ) : (
          <ol className="log">
            {[...entries].reverse().map((e) => (
              <li key={e.seq}>
                <div className="log-top">
                  <span className="muted mono">#{e.seq} {time(e.time)}</span>
                  {e.kind === 'check' ? <span className={`mini d-${e.decision}`}>{e.decision}</span> : <span className="mini fill">FILLED</span>}
                  <span className="mono muted small" title={`hash ${e.hash}\nprev ${e.prev_hash}`}>{e.hash.slice(0, 8)}</span>
                </div>
                {e.kind === 'check' ? (
                  <div className="small">
                    asked {e.side} {coin(e.asked_coin!)} {e.underlying} <span className="muted">({e.symbol}{e.reduce_only ? ', reduce-only' : ''})</span>
                    {' · '}sent {coin(e.sent_coin!)} · added {inr(e.added_loss_inr!)} <Tag source={e.explanation_source!} />
                  </div>
                ) : (
                  <div className="small">fill of #{e.fill_of}: {e.side} {coin(e.coin!)} {e.symbol} → position updated</div>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  )
}
