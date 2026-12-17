// Second tab: what Mandate is worth to Delta, from this session's ledger.
import { useEffect, useState, type ReactNode } from 'react'
import CountUp from '@/components/react-bits/CountUp'
import { usd } from '@/lib/format'
import { api } from './api'
import type { Projection, Value } from './types'
import { Empty, ErrorNote, Loading, Panel, Prose } from './ui'

function NumInput({ label, value, onChange, note }: { label: string; value: number; onChange: (n: number) => void; note: string }) {
  const [text, setText] = useState(String(value))
  const valid = text.trim() !== '' && Number.isFinite(Number(text)) && Number(text) >= 0
  return (
    <label className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3">
      <span>{label} <span className="block text-xs text-muted-foreground">{valid ? note : <>Not a number: using <span className="num">{value}</span></>}</span></span>
      <input inputMode="decimal" className="control num text-right" aria-invalid={!valid} value={text} onChange={(e) => {
        setText(e.target.value)
        const n = Number(e.target.value)
        if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 0) onChange(n)
      }} />
    </label>
  )
}

function Stat({ label, note, className, children }: { label: string; note?: string; className?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-muted-foreground">{label}</span>
      <span className={`num text-2xl font-semibold xl:text-3xl ${className ?? ''}`}>{children}</span>
      {note && <span className="max-w-[40ch] text-xs text-muted-foreground">{note}</span>}
    </div>
  )
}

export const Count = ({ to, decimals, prefix, suffix, indian }: { to: number; decimals?: number; prefix?: string; suffix?: string; indian?: boolean }) => (
  <CountUp to={to} decimals={decimals} duration={0.8} separator="," prefix={prefix} suffix={suffix} grouping={indian ? 'indian' : 'thousands'} />
)
const Usd = ({ x }: { x: number }) => <Count to={Math.round(x)} prefix="$" />

export default function OpsView({ version, ready, usdInr, onValue }: { version: number; ready: boolean; usdInr: number; onValue: (v: Value) => void }) {
  const [proj, setProj] = useState<Projection>({ agent_traders: 1000, orders_per_trader_day: 20, fee_pct: 0.05 })
  const [value, setValue] = useState<Value | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!ready) return
    const t = setTimeout(() => {
      const q = new URLSearchParams({
        agent_traders: String(Math.round(proj.agent_traders)),
        orders_per_trader_day: String(proj.orders_per_trader_day),
        fee_pct: String(proj.fee_pct),
      })
      api<Value>(`/api/value?${q}`).then((v) => { setValue(v); onValue(v); setError(null) }).catch((e) => setError((e as Error).message))
    }, 250)
    return () => clearTimeout(t)
  }, [proj, version, ready, attempt, onValue])

  const pr = value?.projection
  const empty = value && !value.orders_checked

  return (
    <div className="mx-auto grid w-full max-w-[1400px] gap-3 p-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">What Mandate is worth to Delta</h1>
        <p className="mt-1 text-muted-foreground">Measured from the orders checked in this session, then scaled with assumptions you can edit.</p>
      </div>
      {error && <ErrorNote onRetry={() => setAttempt((n) => n + 1)}>{error}</ErrorNote>}

      <Panel title="This session">
        {!value ? (error ? <Empty title="Numbers unavailable" /> : <Loading label="Loading session numbers…" rows={2} />)
          : empty ? <Empty title="No orders checked yet">Submit an agent order on the trading desk and the numbers appear here.</Empty>
          : (
            <div className="grid gap-x-8 gap-y-6 p-3.75 sm:grid-cols-2 xl:grid-cols-4">
              <Stat label="Orders checked"><Count to={value.orders_checked} /></Stat>
              <Stat label="Reached Delta safely" note="Passed or resized"><Count to={value.reached_delta_pct ?? 0} suffix="%" /></Stat>
              <Stat label="Volume kept by resizing" note="A plain reject would have sent $0"><Usd x={value.volume_kept_usd} /></Stat>
              <Stat label="Worst-case loss prevented" note="Stress loss as asked minus as sent, per order, never below 0">
                <Count to={Math.round(value.loss_prevented_inr)} prefix="₹" indian />
              </Stat>
              <Stat label="Passed" className="text-pass"><Count to={value.counts.ALLOW} /></Stat>
              <Stat label="Resized" className="text-resize"><Count to={value.counts.RESIZE} /></Stat>
              <Stat label="Blocked" className="text-block"><Count to={value.counts.BLOCK} /></Stat>
              <Stat label="Marked as filled"><Count to={value.fills} /></Stat>
            </div>
          )}
        {value && !empty && (
          <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t px-3.75 py-3">
            <span className="font-medium">Fees Delta keeps from resized orders:</span>
            <span className="num text-2xl font-semibold text-brand-2"><Count to={value.volume_kept_usd * (proj.fee_pct / 100) * usdInr} decimals={2} prefix="₹" indian /></span>
            <span className="text-xs text-muted-foreground">
              <Prose>{`= ${usd(value.volume_kept_usd)} volume kept × ${proj.fee_pct}% taker fee (assumed) × ₹${usdInr} per $ (assumed)`}</Prose>
            </span>
          </p>
        )}
      </Panel>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel title="Assumptions">
          <div className="flex flex-col gap-4 p-3.75">
            <NumInput label="Agent traders" value={proj.agent_traders} onChange={(n) => setProj({ ...proj, agent_traders: n })} note="Assumption" />
            <NumInput label="Orders per trader per day" value={proj.orders_per_trader_day} onChange={(n) => setProj({ ...proj, orders_per_trader_day: n })} note="Assumption" />
            <NumInput label="Delta fee %" value={proj.fee_pct} onChange={(n) => setProj({ ...proj, fee_pct: n })} note="Assumed, not Delta's published rate" />
          </div>
        </Panel>
        <Panel title="Projected per day">
          {pr ? (
            <div className="grid gap-x-8 gap-y-6 p-3.75 sm:grid-cols-2">
              <Stat label="Volume kept"><Usd x={pr.daily_volume_kept_usd} /></Stat>
              <Stat label="Fee revenue kept" className="text-brand-2"><Usd x={pr.daily_fee_revenue_kept_usd} /></Stat>
              <Stat label="Measured resize rate"><Count to={pr.measured_resize_rate_pct} suffix="%" /></Stat>
              <Stat label="Measured volume kept per resize"><Usd x={pr.measured_kept_usd_per_resize} /></Stat>
            </div>
          ) : !value && !error ? <Loading label="Loading projection…" rows={2} />
            : !value ? <Empty title="Numbers unavailable" />
            : <Empty title="Nothing to project yet">The projection needs at least one checked order.</Empty>}
        </Panel>
      </div>
    </div>
  )
}
