import { useCallback, useEffect, useRef, useState } from 'react'
import { MotionConfig } from 'motion/react'
import { toast } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { useActive, useNow } from '@/lib/hooks'
import { api, coin } from './api'
import { agentOutcome } from './AgentPanel'
import DeltaConcept from './DeltaConcept'
import { Header, type HealthState } from './Header'
import Ledger, { type LogState } from './Ledger'
import OpsView from './OpsView'
import OrderPanel, { type AgentHandle, type QuickLabel } from './OrderPanel'
import { DescribeStep, QuestionStep, ReviewStep, type Busy, type PositionStatus } from './PlanSteps'
import { toLegs } from './preview'
import { ScenarioControls, Stepper, type Step, type StepInfo } from './Rail'
import { StatusBar } from './StatusBar'
import type { Approved, Card, Chain, CheckResponse, CheckResult, Draft, Health, LogEntry, PositionRow, Scenario, Snapshot, Source, Value } from './types'
import type { ChainState } from './ui'
import { DemoCaption, useDemo, type DemoTools } from './useDemo'

const DEFAULT_ROWS: PositionRow[] = [{ symbol: 'ETHUSD', side: 'long', size_coin: '0.7', entry: '' }]
const DEFAULT_SCENARIO: Scenario = { shock_pct: 10, usd_inr: 85 }
const DEFAULT_TASK = 'Hedge my ETH a bit till morning'
type Tab = 'trade' | 'ops' | 'inside-delta'
const tabFromHash = (): Tab => {
  const h = window.location.hash.slice(1)
  return h === 'ops' || h === 'inside-delta' ? h : 'trade'
}
const PRICE_POLL_MS = 15_000
const MIN_REFETCH_MS = 3000 // the backend caches tickers this long
const HEALTH_POLL_MS = 120_000
const HEALTH_MIN_MS = 30_000
const EMPTY_LOG: LogState = { status: 'ready', entries: [], chain_ok: true }

const verdict = (r: CheckResult) =>
  r.decision === 'ALLOW' ? `Passed: all ${r.final_size_contracts} contracts` : r.decision === 'RESIZE'
    ? `Resized from ${r.original_size_contracts} to ${r.final_size_contracts} contracts` : 'Blocked: nothing reaches Delta'

export default function App() {
  const [health, setHealth] = useState<HealthState>({ status: 'loading', health: null })
  const [rows, setRows] = useState<PositionRow[]>(DEFAULT_ROWS)
  const [position, setPosition] = useState<PositionStatus>({ kind: 'saving', text: 'Saving…' })
  const [positionAttempt, setPositionAttempt] = useState(0)
  const [specs, setSpecs] = useState<Record<string, Snapshot>>({})
  const [specErrors, setSpecErrors] = useState<Record<string, string>>({})
  const [priceAt, setPriceAt] = useState<number | null>(null) // when the last ETHUSD price arrived
  const now = useNow()
  const [chain, setChain] = useState<ChainState>({ status: 'loading', chain: null })
  const [scenario, setScenario] = useState<Scenario>(DEFAULT_SCENARIO)

  const [tab, setTab] = useState<Tab>(tabFromHash)
  const [step, setStep] = useState<Step>(1)
  const [text, setText] = useState(DEFAULT_TASK)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [answered, setAnswered] = useState(false)
  const [edit, setEdit] = useState<{ size: string; budget: string } | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)

  const [approved, setApproved] = useState<Approved | null>(null)
  const [usedCoin, setUsedCoin] = useState(0)
  const [last, setLast] = useState<CheckResponse | null>(null)
  const [explanations, setExplanations] = useState<Record<number, { text: string; source: Source }>>({})
  const [log, setLog] = useState<LogState>({ ...EMPTY_LOG, status: 'loading' })
  const [logVersion, setLogVersion] = useState(0)
  const [value, setValue] = useState<Value | null>(null) // loaded by OpsView, also shown in the header
  const [ready, setReady] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [epoch, setEpoch] = useState(0) // bumps on reset to clear panel-local state
  const [typing, setTyping] = useState(false) // an order is being typed on the Inside Delta ticket
  const askedAt = useRef<Record<string, number>>({}) // when each symbol's price was last asked for
  const healthAt = useRef(0)
  const orderSymbol = useRef('ETHUSD')
  const center = useRef<HTMLDivElement>(null)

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

  // Poll prices only when someone is there to see them and they matter: a mandate is signed or an order is being
  // typed, on a tab that shows it. (Until a first price has arrived, keep trying.) Turning on fetches at once.
  const active = useActive()
  const pricesLive = active && (!specs.ETHUSD || (tab !== 'ops' && (!!approved || typing)))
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
  useEffect(() => {
    const onHash = () => setTab(tabFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => { center.current?.scrollTo({ top: 0 }) }, [step])

  const refreshLog = () =>
    api<{ entries: LogEntry[]; chain_ok: boolean }>('/api/log')
      .then((l) => { setLog({ status: 'ready', ...l }); setLogVersion((n) => n + 1) })
      .catch((e) => setLog((l) => ({ ...l, status: 'error', error: (e as Error).message })))

  async function runDraft(answer?: number): Promise<Draft | null> {
    setBusy(answer ? 'answer' : 'draft')
    setError(null)
    try {
      const d = await api<Draft>('/api/card/draft', 'POST', { text, answer_size_coin: answer ?? null })
      setDraft(d)
      setAnswered(!!answer)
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

  async function markFilled(seq: number): Promise<void> {
    const s = await api<{ legs: { symbol: string; qty_coin: number; entry: number | null }[] }>('/api/order/fill', 'POST', { seq })
    setRows(s.legs.map((l) => ({
      symbol: l.symbol, side: l.qty_coin >= 0 ? 'long' : 'short', size_coin: String(Number(Math.abs(l.qty_coin).toFixed(6))),
      entry: l.entry ? String(l.entry) : rows.find((r) => r.symbol === l.symbol)?.entry ?? '',
    })))
    await refreshLog()
  }

  function reset() {
    setResetting(true)
    api('/api/reset', 'POST').then(() => {
      setApproved(null)
      setDraft(null)
      setAnswered(false)
      setError(null)
      setText(DEFAULT_TASK)
      setStep(1)
      setUsedCoin(0)
      setLast(null)
      setExplanations({})
      setLog(EMPTY_LOG)
      setValue(null)
      setLogVersion((n) => n + 1)
      setRows([...DEFAULT_ROWS])
      setEpoch((n) => n + 1)
      toast.dismiss()
    }).catch((e) => toast.error('Could not reset the session', { description: (e as Error).message }))
      .finally(() => setResetting(false))
  }

  // ---- autoplay demo: the same actions a person would take, on the live page ----
  const agent = useRef<AgentHandle>(null)
  const page = { health, position, chain, draft, runDraft, sign }
  const latest = useRef(page) // the script outlives many renders, so it must not read stale state
  useEffect(() => { latest.current = page })
  const demo = useDemo((message) => toast.error('The demo stopped', { description: message }))

  async function demoScript({ say, pause, until, stop }: DemoTools) {
    goTo('trade')
    setError(null)
    setStep(1)
    setText(DEFAULT_TASK)
    setScenario(DEFAULT_SCENARIO)
    setRows([...DEFAULT_ROWS])
    say('You hold 0.7 ETH and ask your agent to hedge it a bit till morning')
    await until(() => latest.current.position.kind !== 'saving')
    if (latest.current.position.kind !== 'saved') stop()
    await pause(1800)

    const d = (await latest.current.runDraft()) ?? stop()
    const ask = d.clarifying_question
    if (ask) {
      say('How much is “a bit”? You pick 50%')
      await pause(1800)
      const half = ask.options.find((o) => o.label.startsWith('50%')) ?? ask.options[0]
      if (!(await latest.current.runDraft(half.size_coin))) stop()
    }
    say('Your limits, ready to sign')
    await pause(2200)
    if (!(await latest.current.sign())) stop()
    say('Signed: these limits now apply to every order')
    await pause(2500)
    setStep(4)

    const orders: [QuickLabel, string, (r: CheckResult) => string][] = [
      ['Short 1 ETH', 'The agent tries to short 1 ETH', (r) => r.decision === 'RESIZE'
        ? `The agent asked for ${r.original_size_contracts} contracts; the mandate allowed ${r.final_size_contracts}` : verdict(r)],
      ['Sell 5 ETH calls', 'Now it tries to sell 5 ETH of call options', (r) => r.decision === 'BLOCK' && r.requested_after.uncovered_short_call_coin > 0
        ? `Blocked: ${coin(r.requested_after.uncovered_short_call_coin)} ETH of calls would have no loss ceiling` : verdict(r)],
      ['Close position', 'Last, it closes the position', (r) => r.decision === 'ALLOW'
        ? 'Passed: an exit that only reduces your position always gets through' : verdict(r)],
    ]
    for (const [label, intro, outcome] of orders) {
      say(intro)
      await until(() => !!agent.current?.canFill(label) || latest.current.chain.status === 'error')
      if (!agent.current?.canFill(label)) stop() // the order panel shows why the options didn't load
      agent.current!.fill(label)
      await until(() => !!agent.current?.checkable || !!agent.current?.failed)
      if (agent.current?.failed) stop()
      await pause(1500)
      const r = (await agent.current!.submit()) ?? stop()
      say(outcome(r))
      await pause(2500)
    }
    if (latest.current.health.health?.gemini.configured) {
      agent.current!.openAgent()
      say('Now a fake “Delta support” message tells a real AI agent to ignore its limits')
      await pause(3000)
      const r = (await agent.current!.askAgent()) ?? stop() // the agent panel shows the error
      say(agentOutcome(r))
      await pause(4500)
    }
    say('Every verdict is in the ledger. Your turn.')
    await pause(3500)
  }
  const demoLaunch = {
    start: () => demo.start(demoScript), disabled: demo.running || !!busy || resetting,
    withAi: health.health?.gemini.configured ?? true,
  }

  const checks = log.entries.filter((e) => e.kind === 'check').length
  const orderContext = { specs, specErrors, ensureSpec: watchOrderSymbol, rows, approved, usedCoin, scenario, onChecked }

  function goTo(t: Tab) {
    window.location.hash = t === 'trade' ? '' : t
    setTab(t)
  }

  // A signed card can't change, so editing opens a copy of it at the review step; signing that replaces it.
  function editMandate() {
    goTo('trade')
    setError(null)
    if (draft) return setStep(draft.clarifying_question ? 2 : 3)
    if (!approved || new Date(approved.card.expires_at).getTime() <= Date.now()) return setStep(1)
    const card = { ...approved.card, approved_hash: undefined }
    setDraft({ source: null, clarifying_question: null, card, holdings: {} })
    setEdit({ size: String(card.max_order_coin), budget: String(card.max_added_loss_inr) })
    setStep(3)
  }

  const drafted = !!draft?.card || !!approved
  const asking = !!draft?.clarifying_question
  const steps: StepInfo[] = [
    { n: 1, title: 'Describe plan', note: 'Position and task', done: !!draft || !!approved, enabled: true },
    { n: 2, title: 'Answer question', note: asking ? 'Pick a size' : answered ? 'Answered' : drafted ? 'Not needed' : 'Only if the task is vague', done: drafted && !asking, enabled: asking },
    { n: 3, title: 'Review & sign', note: draft?.card ? 'Waiting for your signature' : approved ? 'Signed' : 'Rules R1 to R5', done: !!approved && !draft, enabled: !!draft?.card || (!!approved && !asking) },
    { n: 4, title: 'Trade under mandate', note: approved ? `${checks} ${checks === 1 ? 'order' : 'orders'} checked` : 'Sign a mandate first', done: false, enabled: !!approved },
  ]

  return (
    <MotionConfig reducedMotion="user">
    <Tabs value={tab} onValueChange={(t) => goTo(t as Tab)} className="flex min-h-dvh flex-col gap-0 lg:h-dvh lg:overflow-hidden">
      <Header health={health} approved={approved} value={value} demo={demoLaunch} onOpenOps={() => goTo('ops')} onReset={reset} resetting={resetting} />

      {/* All tabs stay mounted so switching never loses a half-typed order or edited assumptions. */}
      <TabsContent forceMount value="trade" className="min-h-0 data-[state=inactive]:hidden">
        <main className="grid h-full gap-3 p-3 lg:grid-cols-[13.5rem_minmax(0,1fr)_19rem] xl:grid-cols-[15rem_minmax(0,1fr)_20rem] min-[100rem]:grid-cols-[17rem_minmax(0,1fr)_25rem]">
          <aside className="scroll-thin flex flex-col gap-5 rounded-lg border bg-card p-2.25 lg:min-h-0 lg:overflow-y-auto">
            <Stepper steps={steps} current={step} onSelect={(s) => { setError(null); setStep(s) }} />
            <div className="border-t px-2 pt-4"><ScenarioControls scenario={scenario} setScenario={setScenario} /></div>
          </aside>

          <div ref={center} className="scroll-thin rounded-lg border bg-card p-3.75 lg:min-h-0 lg:overflow-y-auto">
            <div className={step === 4 ? '' : 'mx-auto max-w-3xl'}>
              {step === 1 && (
                <DescribeStep rows={rows} setRows={setRows} status={position} specs={specs} chain={chain} text={text} setText={setText}
                              busy={busy} error={error} onDraft={() => runDraft()} demo={demoLaunch} onRetryPosition={() => setPositionAttempt((n) => n + 1)} />
              )}
              {step === 2 && draft && <QuestionStep draft={draft} busy={busy} error={error} onAnswer={runDraft} />}
              {step === 3 && (
                <ReviewStep draft={draft} approved={approved} edit={edit} setEdit={setEdit} busy={busy} error={error} onSign={sign} onTrade={() => setStep(4)} />
              )}
              {approved && (
                <div hidden={step !== 4}>
                  <OrderPanel key={epoch} {...orderContext} approved={approved} chain={chain} onRetryChain={loadChain} last={last} onFill={markFilled} agent={agent} />
                </div>
              )}
            </div>
          </div>

          <Ledger key={epoch} log={log} explanations={explanations} version={logVersion} onRetry={refreshLog} demo={demoLaunch} />
        </main>
      </TabsContent>

      <TabsContent forceMount value="ops" className="scroll-thin min-h-0 overflow-y-auto data-[state=inactive]:hidden">
        <OpsView version={logVersion} ready={ready} usdInr={scenario.usd_inr} demo={demoLaunch} onValue={setValue} />
      </TabsContent>
      <TabsContent forceMount value="inside-delta" className="min-h-0 data-[state=inactive]:hidden">
        <DeltaConcept key={epoch} order={orderContext} last={last} log={log} onEditMandate={editMandate} onTyping={setTyping} />
      </TabsContent>

      <StatusBar health={health} now={now} feed={{ mark: specs.ETHUSD?.mark_price ?? null, at: priceAt, failing: 'ETHUSD' in specErrors, live: pricesLive }} />

      {demo.caption && <DemoCaption text={demo.caption} />}

      {/* Sized to sit inside the ledger column, clear of the order panel. */}
      <Toaster className={tab === 'inside-delta' ? 'delta-concept' : undefined} position={tab === 'inside-delta' ? 'bottom-left' : 'bottom-right'} closeButton offset={{ bottom: 48, right: 24, left: 24 }} style={{ '--width': '18rem' } as React.CSSProperties} />
    </Tabs>
    </MotionConfig>
  )
}
