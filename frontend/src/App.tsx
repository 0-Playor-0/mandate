import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import LogPanel from './LogPanel'
import OrderPanel from './OrderPanel'
import TraderPanel from './TraderPanel'
import type { Approved, Chain, CheckResponse, Health, LogEntry, PositionRow, Scenario, Snapshot } from './types'

const DEFAULT_ROWS: PositionRow[] = [{ symbol: 'ETHUSD', side: 'long', size_coin: '0.7', entry: '' }]

function Header({ health, onReset }: { health: Health | null; onReset: () => void }) {
  const g = health?.gemini
  return (
    <header>
      <div className="brand">
        <h1>Mandate</h1>
        <span className="tagline">Agents can be fooled by text. Delta's risk engine can't.</span>
      </div>
      <div className="badges">
        {!health ? (
          <span className="badge">checking…</span>
        ) : (
          <>
            <span className={`badge ${health.delta.reachable ? 'ok' : 'bad'}`} title={health.delta.base_url}>
              {health.delta.reachable ? `Delta live · ${health.delta.detail}` : 'Delta unreachable'}
            </span>
            <span className={`badge ${health.key.connected ? 'ok' : 'warn'}`} title={health.key.reason ?? ''}>
              {health.key.label}
            </span>
            <span className={`badge ${!g?.configured ? 'warn' : g.cooling_down ? 'warn' : 'ok'}`} title={g?.last_error ?? g?.model}>
              {!g?.configured ? 'AI off: templates' : g.cooling_down ? 'AI busy: templates' : `AI · ${g.model}`}
            </span>
          </>
        )}
        <button className="ghost" onClick={onReset}>Reset</button>
      </div>
    </header>
  )
}

export default function App() {
  const [health, setHealth] = useState<Health | null>(null)
  const [rows, setRows] = useState<PositionRow[]>(DEFAULT_ROWS)
  const [positionStatus, setPositionStatus] = useState('')
  const [specs, setSpecs] = useState<Record<string, Snapshot>>({})
  const [chain, setChain] = useState<Chain | null>(null)
  const [approved, setApproved] = useState<Approved | null>(null)
  const [scenario, setScenario] = useState<Scenario>({ shock_pct: 10, usd_inr: 85 })
  const [usedCoin, setUsedCoin] = useState(0)
  const [log, setLog] = useState<{ entries: LogEntry[]; chain_ok: boolean }>({ entries: [], chain_ok: true })
  const [logVersion, setLogVersion] = useState(0)
  const [ready, setReady] = useState(false)
  const [epoch, setEpoch] = useState(0) // bumps on reset to clear panel-local state
  const pending = useRef(new Set<string>())

  const ensureSpec = useCallback((symbol: string) => {
    if (pending.current.has(symbol)) return
    pending.current.add(symbol)
    api<Snapshot>(`/api/market/${encodeURIComponent(symbol)}`)
      .then((s) => setSpecs((m) => ({ ...m, [symbol]: s })))
      .catch(() => pending.current.delete(symbol))
  }, [])

  // Start every page load from a clean server session so UI and server agree.
  useEffect(() => {
    api('/api/reset', 'POST').finally(() => setReady(true))
    ensureSpec('ETHUSD')
    api<Chain>('/api/options?underlying=ETH&expiries=2&strikes=8').then(setChain).catch(() => setChain(null))
    const loadHealth = () => api<Health>('/api/health').then(setHealth).catch(() => setHealth(null))
    loadHealth()
    const t = setInterval(loadHealth, 30_000)
    return () => clearInterval(t)
  }, [ensureSpec])

  // Save the position (debounced). Server validates symbols against live Delta products.
  useEffect(() => {
    if (!ready) return
    const legs = rows.map((r) => ({
      symbol: r.symbol, side: r.side, size_coin: Number(r.size_coin), entry: r.entry ? Number(r.entry) : null,
    }))
    if (legs.some((l) => !(l.size_coin > 0) || (l.entry !== null && !(l.entry > 0)))) {
      setPositionStatus('sizes and entries must be positive numbers')
      return
    }
    setPositionStatus('saving…')
    const t = setTimeout(() => {
      api('/api/position', 'PUT', { legs })
        .then(() => setPositionStatus(approved ? 'saved · card risk baseline stays as approved' : 'saved'))
        .catch((e) => setPositionStatus(`not saved: ${(e as Error).message}`))
    }, 400)
    return () => clearTimeout(t)
  }, [rows, ready]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => rows.forEach((r) => ensureSpec(r.symbol)), [rows, ensureSpec])

  const refreshLog = () =>
    api<{ entries: LogEntry[]; chain_ok: boolean }>('/api/log')
      .then((l) => { setLog(l); setLogVersion((n) => n + 1) })
      .catch(() => undefined)

  async function markFilled(seq: number): Promise<void> {
    const s = await api<{ legs: { symbol: string; qty_coin: number; entry: number | null }[] }>('/api/order/fill', 'POST', { seq })
    setRows(s.legs.map((l) => ({
      symbol: l.symbol, side: l.qty_coin >= 0 ? 'long' : 'short', size_coin: String(Number(Math.abs(l.qty_coin).toFixed(6))),
      entry: l.entry ? String(l.entry) : rows.find((r) => r.symbol === l.symbol)?.entry ?? '',
    })))
    await refreshLog()
  }

  function reset() {
    api('/api/reset', 'POST').then(() => {
      setApproved(null)
      setUsedCoin(0)
      setLog({ entries: [], chain_ok: true })
      setLogVersion((n) => n + 1)
      setRows([...DEFAULT_ROWS])
      setEpoch((n) => n + 1)
    })
  }

  const onApproved = (a: Approved | null) => {
    setApproved(a)
    setUsedCoin(0)
  }
  const onChecked = (r: CheckResponse) => {
    setUsedCoin(r.used_coin)
    refreshLog()
  }

  return (
    <>
      <Header health={health} onReset={reset} />
      <main className="grid">
        <TraderPanel key={`t${epoch}`} rows={rows} setRows={setRows} positionStatus={positionStatus} specs={specs} ensureSpec={ensureSpec}
                     chain={chain} approved={approved} setApproved={onApproved} scenario={scenario} setScenario={setScenario} />
        <OrderPanel key={`o${epoch}`} chain={chain} specs={specs} ensureSpec={ensureSpec} rows={rows} approved={approved}
                    scenario={scenario} onChecked={onChecked} onFill={markFilled} />
        <LogPanel approved={approved} usedCoin={usedCoin} entries={log.entries} chainOk={log.chain_ok} version={logVersion} />
      </main>
    </>
  )
}
