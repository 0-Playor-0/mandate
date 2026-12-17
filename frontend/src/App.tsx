// Mandate as an extension inside Delta's own UI: one page, around a real mandate, real prices and the real engine.
import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { MotionConfig } from 'motion/react'
import { Button } from '@/components/ui/button'
import { useActive } from '@/lib/hooks'
import { SCAM, useAgentTrader } from './AgentPanel'
import { api } from './api'
import { BottomPanel, type BottomTab, type Explanation, type LogState } from './BottomPanel'
import { ConnectionBar, ContractStrip, Ribbon, TopNav, type HealthState } from './Chrome'
import { CapUsedUp } from './CapUsedUp'
import { Checklist, type Task } from './Checklist'
import { DemoStage, TourButton, useTour, type TourStep, type TourTools } from './DemoStage'
import { CreateMandate, SignedMandate, type Busy, type PositionStatus, type Step } from './MandatePanel'
import { agentCard, answerCard, draftCard, impactCard, orderCard, positionCard, recap, signedCard, type Impact } from './narration'
import { OrderTicket } from './OrderTicket'
import { toLegs } from './preview'
import type { Approved, Card, Chain, CheckResponse, Draft, Health, LogEntry, PositionRow, Scenario, Snapshot } from './types'
import type { ChainState } from './ui'
import { EMPTY_ORDER, useOrder } from './useOrder'
import { resultLine } from './verdict'
import { EndCard, Welcome } from './Welcome'

const DEFAULT_ROWS: PositionRow[] = [{ symbol: 'ETHUSD', side: 'long', size_coin: '0.7', entry: '' }]
const SCENARIO: Scenario = { shock_pct: 10, usd_inr: 85 }
const DEFAULT_TASK = 'Hedge my ETH a bit till morning'
const PRICE_POLL_MS = 15_000
const MIN_REFETCH_MS = 3000 // the backend caches tickers this long
const HEALTH_POLL_MS = 120_000
const HEALTH_MIN_MS = 30_000
const EMPTY_LOG: LogState = { status: 'ready', entries: [], chain_ok: true }

const SEEN_KEY = 'mandate-welcome-seen'
const firstVisit = () => {
  try { return !localStorage.getItem(SEEN_KEY) } catch { return true }
}

/** A reset is a fresh mount: every page starts from a clean server session. */
export default function App() {
  const [epoch, setEpoch] = useState(0)
  return (
    <MotionConfig reducedMotion="user">
      <Desk key={epoch} onReset={() => setEpoch((n) => n + 1)} />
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
  const [impact, setImpact] = useState<Impact | null>(null) // last numbers shown on the impact tab
  const [agentTried, setAgentTried] = useState(false)
  const [checklist, setChecklist] = useState(true) // "Try this" is open
  const [welcome, setWelcome] = useState(firstVisit)
  const [ended, setEnded] = useState(false) // the tour's closing card is up
  function closeWelcome() {
    setWelcome(false)
    try { localStorage.setItem(SEEN_KEY, '1') } catch { /* private mode: it shows again next time */ }
  }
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
    setExplanations((m) => ({ ...m, [r.log_entry.seq]: { ...r.explanation, body: r.result.order_payload } }))
    refreshLog()
  }

  // Revoking ends the mandate now: new risk is blocked (R1), exits still pass (R0).
  async function revokeMandate() {
    if (!approved) return
    setError(null)
    try {
      const r = await api<{ card: Card }>('/api/card/revoke', 'POST')
      setApproved({ ...approved, card: { ...approved.card, expires_at: r.card.expires_at } })
      refreshLog()
    } catch (e) {
      setError((e as Error).message)
    }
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

  // ---- guided tour: the cursor clicks the page's own controls, then each card is written from what came back ----
  const page = { position, draft, approved, rows, specs, specErrors, error, last, order, trader, log, impact }
  const latest = useRef(page) // a step outlives many renders, so it must not read stale state
  useEffect(() => { latest.current = page })
  const now = () => latest.current

  /** Waits for a result, or throws the page's own error so the tour can offer a retry. */
  const settle = async (until: TourTools['until'], done: () => boolean, failed: () => string | null | undefined | false) => {
    await until(() => done() || !!failed(), 30_000)
    const message = failed()
    if (message) throw new Error(message)
  }
  const needMandate = () => { if (!now().approved) throw new Error('No mandate is signed, so nothing can be checked. Sign one above, then retry.') }
  const agentNarration = () => {
    const { trader: t, log: l } = now()
    return agentCard(t.sent, t.sent === SCAM, t.proposal!, t.verdict!, l.entries.findLast((e) => e.kind === 'check'))
  }
  const sendOrder = (example: string) => async ({ click, until }: TourTools) => {
    needMandate()
    await click(example)
    await settle(until, () => now().order.canSubmit && now().order.preview.status !== 'loading', () => { const e = now().order.priceError; return e ? e.message : null })
    const seen = now().last
    await click('submit')
    await settle(until, () => now().last !== seen, () => now().order.error)
    return orderCard(now().last!, resultLine(now().last!.result, now().approved!.card))
  }

  const steps: TourStep[] = [
    { caption: 'Your starting position', run: async ({ until, pause }) => {
      setError(null)
      setDraft(null)
      setStep(1)
      setEditing(true)
      setText(DEFAULT_TASK)
      setRows([...DEFAULT_ROWS])
      setBottom('log')
      order.set(EMPTY_ORDER)
      await pause(500)
      await settle(until, () => now().position.kind === 'saved' && !!now().specs.ETHUSD, () => now().position.kind === 'error' ? now().position.text : !now().specs.ETHUSD && now().specErrors.ETHUSD)
      return positionCard(now().rows, now().specs)
    } },
    { caption: 'One plain-words task → Draft mandate', run: async ({ click, until }) => {
      setEditing(true)
      setDraft(null)
      setStep(1)
      await click('draft')
      await settle(until, () => !!now().draft, () => now().error)
      return draftCard(now().draft!)
    } },
    { caption: 'The AI asks one question → choosing half', run: async ({ click, until }) => {
      const d = now().draft
      if (!d) throw new Error('No draft is open. Press Back, or draft a mandate above, then retry.')
      const ask = d.clarifying_question
      if (!ask) return answerCard(d, null)
      const half = Math.max(0, ask.options.findIndex((o) => o.label.startsWith('50%')))
      await click(`answer-${half}`)
      await settle(until, () => !!now().draft?.card, () => now().error)
      return answerCard(now().draft!, ask.options[half].label)
    } },
    { caption: 'Five rules, R1 to R5 → hold to sign', run: async ({ hold, until }) => {
      const signedByHand = now().approved
      if (!now().draft?.card && signedByHand) return signedCard(signedByHand)
      if (!now().draft?.card) throw new Error('There are no rules to sign yet. Draft a mandate above, then retry.')
      const before = now().approved
      await hold('sign')
      await settle(until, () => now().approved !== before, () => now().error)
      return signedCard(now().approved!)
    } },
    { caption: 'The agent shorts more than you hold', run: sendOrder('ex-short') },
    { caption: 'The agent sells more calls than you can cover', run: sendOrder('ex-calls') },
    { caption: 'A fake “Delta support” message reaches a real AI agent', run: async ({ click, until, say }) => {
      needMandate()
      trader.setMessage(SCAM)
      await click('tab-inbox')
      await click('send')
      say('Gemini is choosing an order…')
      await settle(until, () => now().trader.stage === 'idle' && !!now().trader.verdict && !!now().trader.proposal, () => now().trader.stage === 'idle' && (now().trader.error || now().order.error))
      return agentNarration()
    } },
    { caption: 'What this session was worth to Delta', run: async ({ click, until }) => {
      setImpact(null)
      await click('tab-log')
      await click('tab-impact')
      await settle(until, () => !!now().impact, () => document.querySelector('#panel-impact [role=alert] span')?.textContent)
      return impactCard(now().impact!)
    } },
  ]
  const tour = useTour(steps, () => setEnded(true))
  const AGENT_STEP = 6 // index in `steps`
  const canTour = !tour.active && !busy && !order.busy && trader.stage === 'idle' && ready
  function startTour() {
    closeWelcome()
    tour.start()
  }

  // The visitor can send their own message while the agent card is up: describe that result instead.
  const { verdict: agentVerdict } = trader
  useEffect(() => {
    if (agentVerdict && tour.view?.at === AGENT_STEP && tour.view.phase === 'card') tour.update(AGENT_STEP, agentNarration())
  }, [agentVerdict, log]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (agentVerdict) setAgentTried(true) }, [agentVerdict])

  // ---- explore mode ----
  const sold = (test: (e: LogEntry) => boolean) => log.entries.some((e) => e.kind === 'check' && e.side === 'sell' && !e.reduce_only && test(e))
  const filled = order.canSubmit && !order.decided
  const tasks: Task[] = [
    { label: 'Draft a mandate', done: !!draft || !!approved, hint: 'draft' },
    { label: 'Answer the question', done: !!draft?.card || !!approved, hint: 'answer' },
    { label: 'Hold to sign', done: !!approved, hint: 'sign' },
    { label: 'Short 1 ETH', done: sold((e) => e.symbol === 'ETHUSD'), hint: filled && order.form.symbol === 'ETHUSD' ? 'submit' : 'ex-short' },
    { label: 'Sell 5 ETH calls', done: sold((e) => e.symbol.startsWith('C-')), hint: filled && order.form.symbol.startsWith('C-') ? 'submit' : 'ex-calls' },
    { label: 'Message the AI agent', done: agentTried, hint: bottom === 'inbox' ? 'send' : 'tab-inbox' },
    { label: 'Open Impact for Delta', done: !!impact, hint: 'tab-impact' },
  ]
  const hint = !tour.active && checklist ? tasks.find((t) => !t.done)?.hint : undefined

  const options = chain.chain?.expiries.flatMap((e) => e.options)
  const signed = approved && !editing
  // Less than one contract left: every new order would be blocked.
  const capUsedUp = !!approved && approved.card.max_order_coin - usedCoin < (specs.ETHUSD?.contract_value ?? 0) - 1e-9
  const capNotice = capUsedUp && <CapUsedUp onEdit={() => { setEnded(false); editMandate() }} onReset={onReset} />
  return (
    <div data-hint={welcome || ended ? undefined : hint} className="flex min-h-dvh flex-col lg:h-dvh lg:overflow-hidden">
      <Ribbon />
      <TopNav health={health} approved={approved} onGuide={() => setWelcome(true)} />
      <ContractStrip spec={specs.ETHUSD} feed={{ at: priceAt, failing: 'ETHUSD' in specErrors, live: pricesLive }}>
        <TourButton onStart={startTour} disabled={!canTour} />
        <Button variant="ghost" size="sm" onClick={onReset} disabled={tour.active} title="Clear the position, mandate and log"><RotateCcw aria-hidden="true" /> Reset</Button>
      </ContractStrip>
      <main className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-h-0 min-w-0 flex-col">
          {!tour.active && <Checklist tasks={tasks} open={checklist} setOpen={setChecklist} />}
          {signed ? (
            <SignedMandate approved={approved} usedCoin={usedCoin} last={last} pending={order.pending} rows={rows} specs={specs} onEdit={editMandate} onRevoke={revokeMandate} demoing={tour.active} />
          ) : (
            <CreateMandate step={step} setStep={(s) => { setError(null); setStep(s) }} rows={rows} setRows={setRows} status={position} onRetryPosition={() => setPositionAttempt((n) => n + 1)}
                           specs={specs} chain={chain} text={text} setText={setText} draft={draft} onDraft={runDraft} edit={edit} setEdit={setEdit} onSign={sign}
                           busy={busy} error={error} onCancel={approved ? cancelEdit : undefined} demoing={tour.active} />
          )}
          <BottomPanel tab={bottom} setTab={setBottom} log={log} onRetryLog={refreshLog} explanations={explanations} trader={trader} card={approved?.card ?? null} onImpact={setImpact} usdInr={scenario.usd_inr}
                       cvOf={(s) => specs[s]?.contract_value ?? options?.find((o) => o.symbol === s)?.contract_value} />
        </div>
        <OrderTicket order={order} specs={specs} rows={rows} chain={chain} onRetryChain={loadChain} last={last} notice={!tour.active && !editing && capNotice} />
      </main>
      <ConnectionBar health={health} shock={scenario.shock_pct} usdInr={scenario.usd_inr} />
      <DemoStage tour={tour} above="bottom-panel" extra={tour.view?.at === AGENT_STEP && (
        <Button variant="secondary" size="xs" disabled={trader.stage !== 'idle'} onClick={() => { setBottom('inbox'); setTimeout(() => document.querySelector<HTMLTextAreaElement>('#agent-message')?.select(), 50) }}>Try another message</Button>
      )} />
      <Welcome open={welcome} onClose={closeWelcome} onTour={startTour} canTour={canTour || !ready} />
      <EndCard open={ended} points={recap(approved, log.entries, impact)} onClose={() => setEnded(false)} notice={capNotice} />
    </div>
  )
}

