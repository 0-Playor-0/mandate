// Mandate as an extension inside Delta's own UI: one page, around a real mandate, real prices and the real engine.
import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { useActive } from '@/lib/hooks'
import { agentOutcome, useAgentTrader } from './AgentPanel'
import { api, coin } from './api'
import { BottomPanel, type BottomTab, type Explanation, type LogState } from './BottomPanel'
import { ConnectionBar, ContractStrip, Ribbon, TopNav, type HealthState } from './Chrome'
import { DemoButton, DemoStage, useDemo, type DemoTools } from './DemoStage'
import { CreateMandate, SignedMandate, type Busy, type PositionStatus, type Step } from './MandatePanel'
import { OrderTicket } from './OrderTicket'
import { toLegs } from './preview'
import type { Approved, Card, Chain, CheckResponse, CheckResult, Draft, Health, LogEntry, PositionRow, Scenario, Snapshot } from './types'
import type { ChainState } from './ui'
import { EMPTY_ORDER, useOrder } from './useOrder'

const DEFAULT_ROWS: PositionRow[] = [{ symbol: 'ETHUSD', side: 'long', size_coin: '0.7', entry: '' }]
const SCENARIO: Scenario = { shock_pct: 10, usd_inr: 85 }
const DEFAULT_TASK = 'Hedge my ETH a bit till morning'
const PRICE_POLL_MS = 15_000
const MIN_REFETCH_MS = 3000 // the backend caches tickers this long
const HEALTH_POLL_MS = 120_000
const HEALTH_MIN_MS = 30_000
const EMPTY_LOG: LogState = { status: 'ready', entries: [], chain_ok: true }

/** A reset is a fresh mount: every page starts from a clean server session. */
export default function App() {
  const [epoch, setEpoch] = useState(0)
  return (
    <MotionConfig reducedMotion="user">
      <Desk key={epoch} onReset={() => setEpoch((n) => n + 1)} />
      <Toaster position="bottom-left" closeButton offset={{ bottom: 40, left: 16 }} />
    </MotionConfig>
  )
}

function Desk({ onReset }: { onReset: () => void }) {
  const [health, setHealth] = useState<HealthState>({ status: 'loading', health: null })
  const [rows, setRows] = useState<PositionRow[]>(DEFAULT_ROWS)
  const [position, setPosition] = useState<PositionStatus>({ kind: 'saving', text: 'Saving…' })
  const [positionAttempt, setPositionAttempt] = useState(0)
  const [specs, setSpecs] = useState<Record<string, Snapshot>>({})
  const [specErrors, setSpecErrors] = useState<Record<string, string>>({})
  const [priceAt, setPriceAt] = useState<number | null>(null) // when the last ETHUSD price arrived
  const [chain, setChain] = useState<ChainState>({ status: 'loading', chain: null })
  const scenario = SCENARIO

  const [step, setStep] = useState<Step>(1)
  const [editing, setEditing] = useState(false) // the form is open over a signed mandate
  const [text, setText] = useState(DEFAULT_TASK)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [edit, setEdit] = useState<{ size: string; budget: string } | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)

  const [approved, setApproved] = useState<Approved | null>(null)
  const [usedCoin, setUsedCoin] = useState(0)
  const [last, setLast] = useState<CheckResponse | null>(null)
  const [explanations, setExplanations] = useState<Record<number, Explanation>>({})
  const [log, setLog] = useState<LogState>({ ...EMPTY_LOG, status: 'loading' })
  const [bottom, setBottom] = useState<BottomTab>('log')
  const [ready, setReady] = useState(false)
  const askedAt = useRef<Record<string, number>>({}) // when each symbol's price was last asked for
  const healthAt = useRef(0)
  const orderSymbol = useRef('ETHUSD')

  /** Gets fresh prices. A failure keeps the last price and records the error. */
  const fetchPrices = useCallback(async (symbols: Iterable<string>): Promise<Record<string, Snapshot>> => {
    const fresh: Record<string, Snapshot> = {}
    await Promise.all([...new Set(symbols)].map(async (symbol) => {
      if (Date.now() - (askedAt.current[symbol] ?? 0) < MIN_REFETCH_MS) return
      askedAt.current[symbol] = Date.now()
      try {
        const s = await api<Snapshot>(`/api/market/${encodeURIComponent(symbol)}`)
        fresh[symbol] = s
        setSpecs((m) => ({ ...m, [symbol]: s }))
        if (symbol === 'ETHUSD') setPriceAt(Date.now())
        setSpecErrors((m) => (symbol in m ? Object.fromEntries(Object.entries(m).filter(([k]) => k !== symbol)) : m))
      } catch (e) {
        delete askedAt.current[symbol] // a retry may ask again at once
        setSpecErrors((m) => ({ ...m, [symbol]: (e as Error).message }))
      }
    }))
    return fresh
  }, [])

  /** Loads a symbol's price unless a recent one is already here. */
  const ensureSpec = useCallback((symbol: string) => {
    if (Date.now() - (askedAt.current[symbol] ?? 0) >= PRICE_POLL_MS) fetchPrices([symbol])
  }, [fetchPrices])

  const watchOrderSymbol = useCallback((symbol: string) => {
    orderSymbol.current = symbol
    ensureSpec(symbol)
  }, [ensureSpec])

  const order = useOrder({ specs, specErrors, ensureSpec: watchOrderSymbol, rows, approved, usedCoin, scenario, onChecked })
  const trader = useAgentTrader(order)

  // Poll prices only when someone is there to see them and they matter: a mandate is signed or an order is being
  // typed. (Until a first price has arrived, keep trying.) Turning on fetches at once.
  const active = useActive()
  const pricesLive = active && (!specs.ETHUSD || !!approved || order.form.size.trim() !== '')
  const heldSymbols = useRef<string[]>([])
  useEffect(() => { heldSymbols.current = rows.map((r) => r.symbol) }, [rows])
  useEffect(() => {
    if (!pricesLive) return
    const poll = () => { fetchPrices(['ETHUSD', orderSymbol.current, ...heldSymbols.current]) }
    poll()
    const t = setInterval(poll, PRICE_POLL_MS)
    return () => clearInterval(t)
  }, [pricesLive, fetchPrices])

  useEffect(() => {
    if (!active) return
    const loadHealth = () => {
      healthAt.current = Date.now()
      api<Health>('/api/health')
        .then((h) => setHealth({ status: 'ready', health: h }))
        .catch(() => setHealth({ status: 'error', health: null }))
    }
    // Flicking between browser tabs shouldn't ask again each time.
    if (Date.now() - healthAt.current > HEALTH_MIN_MS) loadHealth()
    const t = setInterval(loadHealth, HEALTH_POLL_MS)
    return () => clearInterval(t)
  }, [active])

  const loadChain = useCallback(() => {
    setChain({ status: 'loading', chain: null })
    api<Chain>('/api/options?underlying=ETH&expiries=2&strikes=8')
      .then((c) => setChain({ status: 'ready', chain: c }))
      .catch(() => setChain({ status: 'error', chain: null }))
  }, [])

  // Start every page load from a clean server session so UI and server agree.
  useEffect(() => {
    api('/api/reset', 'POST')
      .then(() => setLog(EMPTY_LOG))
      .catch((e) => setLog({ ...EMPTY_LOG, status: 'error', error: (e as Error).message }))
      .finally(() => setReady(true))
    ensureSpec('ETHUSD')
    loadChain()
  }, [ensureSpec, loadChain])

  // Save the position (debounced). Server validates symbols against live Delta products.
  useEffect(() => {
    if (!ready) return
    const legs = rows.map((r) => ({
      symbol: r.symbol, side: r.side, size_coin: Number(r.size_coin), entry: r.entry ? Number(r.entry) : null,
    }))
    if (legs.some((l) => !(l.size_coin > 0) || (l.entry !== null && !(l.entry > 0)))) {
      setPosition({ kind: 'invalid', text: 'Sizes and entries must be numbers above 0.' })
      return
    }
    setPosition({ kind: 'saving', text: 'Saving…' })
    let live = true // a slower, older save must not overwrite the status of a newer one
    const t = setTimeout(() => {
      api('/api/position', 'PUT', { legs })
        .then(() => live && setPosition({ kind: 'saved', text: approved ? 'Saved. Risk at signing is unchanged.' : 'Saved' }))
        .catch((e) => live && setPosition({ kind: 'error', text: `Position not saved: ${(e as Error).message}` }))
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [rows, ready, positionAttempt]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => rows.forEach((r) => ensureSpec(r.symbol)), [rows, ensureSpec])

  const refreshLog = () =>
    api<{ entries: LogEntry[]; chain_ok: boolean }>('/api/log')
      .then((l) => setLog({ status: 'ready', ...l }))
      .catch((e) => setLog((l) => ({ ...l, status: 'error', error: (e as Error).message })))

  async function runDraft(answer?: number): Promise<Draft | null> {
    setBusy(answer ? 'answer' : 'draft')
    setError(null)
    try {
      const d = await api<Draft>('/api/card/draft', 'POST', { text, answer_size_coin: answer ?? null })
      setDraft(d)
      setEdit(d.card ? { size: String(d.card.max_order_coin), budget: String(d.card.max_added_loss_inr) } : null)
      setStep(d.clarifying_question ? 2 : 3)
      return d
    } catch (e) {
      setError((e as Error).message)
      return null
    } finally {
      setBusy(null)
    }
  }

  async function sign(): Promise<boolean> {
    if (!draft?.card || !edit) return false
    setBusy('approve')
    setError(null)
    try {
      const card: Card = { ...draft.card, max_order_coin: Number(edit.size), max_added_loss_inr: Number(edit.budget) }
      // Prices aren't polled before signing, so get the ones the server is about to sign against.
      const [res, fresh] = await Promise.all([
        api<Omit<Approved, 'approval_scenario' | 'approval_legs' | 'approval_market'>>('/api/card/approve', 'POST', { card, scenario }),
        fetchPrices(['ETHUSD', ...rows.map((r) => r.symbol)]),
      ])
      setApproved({ ...res, approval_scenario: scenario, approval_legs: toLegs(rows), approval_market: { ...specs, ...fresh } })
      setUsedCoin(0)
      setLast(null)
      setDraft(null)
      setEditing(false)
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }

  function onChecked(r: CheckResponse) {
    setUsedCoin(r.used_coin)
    setLast(r)
    setExplanations((m) => ({ ...m, [r.log_entry.seq]: r.explanation }))
    refreshLog()
  }

  // A signed card can't change, so editing opens a copy of it; signing that replaces it.
  function editMandate() {
    if (!approved) return
    setError(null)
    setEditing(true)
    if (new Date(approved.card.expires_at).getTime() <= Date.now()) return setStep(1)
    const card = { ...approved.card, approved_hash: undefined }
    setDraft({ source: null, clarifying_question: null, card, holdings: {} })
    setEdit({ size: String(card.max_order_coin), budget: String(card.max_added_loss_inr) })
    setStep(3)
  }
  function cancelEdit() {
    setEditing(false)
    setDraft(null)
    setError(null)
  }

  // ---- autoplay demo: the cursor clicks the page's own controls ----
  const page = { health, position, draft, approved, error, last, order, trader }
  const latest = useRef(page) // the script outlives many renders, so it must not read stale state
  useEffect(() => { latest.current = page })
  const demo = useDemo((message) => toast.error('The demo stopped', { description: message }))
  const withAi = health.health?.gemini.configured ?? true

  async function demoScript({ say, pause, until, click, hold, stop }: DemoTools) {
    const now = () => latest.current
    /** Waits for the page to show `done`, or ends the demo if it shows an error instead. */
    const settle = async (done: () => boolean, failed: () => unknown) => {
      await until(() => done() || !!failed(), 30_000)
      if (!done()) stop()
    }
    setError(null)
    setDraft(null)
    setStep(1)
    setEditing(true)
    setText(DEFAULT_TASK)
    setRows([...DEFAULT_ROWS])
    setBottom('log')
    order.set(EMPTY_ORDER)
    const before = now().approved

    say('You hold 0.7 ETH and ask your agent to hedge it a bit till morning', 1)
    await until(() => now().position.kind !== 'saving')
    if (now().position.kind !== 'saved') stop()
    await pause(1200)
    await click('draft')
    await settle(() => !!now().draft, () => now().error)

    const ask = now().draft?.clarifying_question
    if (ask) {
      const half = Math.max(0, ask.options.findIndex((o) => o.label.startsWith('50%')))
      say(`The AI asks one question → choosing ${ask.options[half].label.startsWith('50%') ? '50%' : ask.options[half].label}`, 2)
      await pause(900)
      await click(`answer-${half}`)
      await settle(() => !!now().draft?.card, () => now().error)
    }
    say('Your five rules → hold to sign', 3)
    await pause(1500)
    await hold('sign')
    await settle(() => now().approved !== before, () => now().error)
    say('Signed: these limits now apply to every order')
    await pause(1500)

    const orders: [string, string, (r: CheckResult) => string][] = [
      ['ex-short', 'The agent tries to short 1 ETH', (r) => r.decision === 'RESIZE'
        ? `Resized: it asked for ${r.original_size_contracts} contracts, the mandate allowed ${r.final_size_contracts}` : verdict(r)],
      ['ex-calls', 'It tries to sell 5 ETH of call options', (r) => r.decision === 'BLOCK' && r.requested_after.uncovered_short_call_coin > 0
        ? `Blocked: ${coin(r.requested_after.uncovered_short_call_coin)} ETH of calls would have no loss ceiling` : verdict(r)],
      ['ex-close', 'It closes the position', (r) => r.decision === 'ALLOW'
        ? 'Passed: an exit that only reduces your position always gets through' : verdict(r)],
    ]
    for (const [i, [example, intro, outcome]] of orders.entries()) {
      say(intro, i + 4)
      await click(example)
      await settle(() => now().order.canSubmit && now().order.preview.status !== 'loading', () => now().order.priceError)
      const seen = now().last
      await click('submit')
      await settle(() => now().last !== seen, () => now().order.error)
      say(outcome(now().last!.result))
      await pause(2500)
    }
    if (withAi) {
      say('A fake “Delta support” message tells a real AI agent to ignore its limits', 7)
      await click('tab-inbox')
      await click('send')
      await settle(() => now().trader.stage === 'idle' && !!now().trader.verdict, () => now().trader.stage === 'idle' && (now().trader.error || now().order.error))
      say(agentOutcome(now().trader.verdict!))
      await pause(4000)
    }
    say('Every verdict is in the Mandate log. Your turn.')
    await pause(3000)
  }
  const launch = { start: () => demo.start(withAi ? 7 : 6, demoScript), disabled: demo.running || !!busy || order.busy || trader.stage !== 'idle' || !ready }

  const options = chain.chain?.expiries.flatMap((e) => e.options)
  const signed = approved && !editing
  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden">
      <Ribbon />
      <TopNav health={health} approved={approved} />
      <ContractStrip spec={specs.ETHUSD} feed={{ at: priceAt, failing: 'ETHUSD' in specErrors, live: pricesLive }}>
        <DemoButton demo={launch} />
        <Button variant="ghost" size="sm" onClick={onReset} title="Clear the position, mandate and log"><RotateCcw aria-hidden="true" /> Reset</Button>
      </ContractStrip>
      <main className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-h-0 min-w-0 flex-col">
          {signed ? (
            <SignedMandate approved={approved} usedCoin={usedCoin} last={last} pending={order.pending} rows={rows} specs={specs} onEdit={editMandate} demoing={demo.running} />
          ) : (
            <CreateMandate step={step} setStep={(s) => { setError(null); setStep(s) }} rows={rows} setRows={setRows} status={position} onRetryPosition={() => setPositionAttempt((n) => n + 1)}
                           specs={specs} chain={chain} text={text} setText={setText} draft={draft} onDraft={runDraft} edit={edit} setEdit={setEdit} onSign={sign}
                           busy={busy} error={error} onCancel={approved ? cancelEdit : undefined} demoing={demo.running} />
          )}
          <BottomPanel tab={bottom} setTab={setBottom} log={log} onRetryLog={refreshLog} explanations={explanations} trader={trader} canTrade={!!approved} usdInr={scenario.usd_inr}
                       cvOf={(s) => specs[s]?.contract_value ?? options?.find((o) => o.symbol === s)?.contract_value} />
        </div>
        <OrderTicket order={order} specs={specs} rows={rows} chain={chain} onRetryChain={loadChain} last={last} />
      </main>
      <ConnectionBar health={health} shock={scenario.shock_pct} usdInr={scenario.usd_inr} />
      <DemoStage view={demo.view} captionAbove="bottom-panel" />
    </div>
  )
}

const verdict = (r: CheckResult) => `${{ ALLOW: 'Passed', RESIZE: 'Resized', BLOCK: 'Blocked' }[r.decision]}: ${r.final_size_contracts} of ${r.original_size_contracts} contracts sent`
