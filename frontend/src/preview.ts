// Live order preview, computed in the browser from data the app already fetches (prices are polled in App.tsx).
//
// POST /api/order/check is not a dry run: it uses up the card's size cap, appends to the ledger and
// asks the AI for an explanation. So the strip that updates on every keystroke cannot call it.
// This file mirrors backend/mandate/engine.py (rules R0-R5 and the resize search) for display only.
// The backend engine still makes the decision when the order is submitted.
import type { Approved, Card, OrderForm, PositionRow, Scenario, Snapshot } from './types'

export const MAX_CONTRACTS = 100_000
const EPS = 1e-9

export interface PreviewLeg { symbol: string; qty: number }
export type Market = Record<string, Snapshot>

/** What the order would do to each budget, for the meters. */
export interface OrderRisk {
  askedCoin: number // counts against the size cap; 0 for reduce-only exits
  addedNow: number // ₹ added loss of the position as it stands
  addedAsked: number // ₹ added loss if the whole order filled
  addedFinal: number | null // ₹ added loss at the allowed size, or null when blocked
  uncovered: number // newly uncovered short calls, in coins
}

export type Preview =
  | { status: 'idle'; message: string }
  | { status: 'loading'; message: string }
  | { status: 'invalid'; message: string }
  | { status: 'PASS'; asked: number; final: number; coin: number; underlying: string; risk: OrderRisk }
  | { status: 'RESIZE'; asked: number; final: number; coin: number; underlying: string; reason: string; risk: OrderRisk }
  | { status: 'BLOCK'; asked: number; final: 0; coin: number; underlying: string; reason: string; risk: OrderRisk | null }

const isPerp = (q: Snapshot) => q.contract_type === 'perpetual_futures'
const isCall = (q: Snapshot) => q.contract_type === 'call_options'
const delta = (q: Snapshot) => (isPerp(q) ? 1 : q.greeks?.delta || 0)
const gamma = (q: Snapshot) => (isPerp(q) ? 0 : q.greeks?.gamma || 0)
const spot = (q: Snapshot) => q.spot_price || q.mark_price
const round = (x: number, dp: number) => Number(x.toFixed(dp))

export const toLegs = (rows: PositionRow[]): PreviewLeg[] =>
  rows.map((r) => ({ symbol: r.symbol, qty: (r.side === 'long' ? 1 : -1) * Number(r.size_coin) }))

function netExposure(legs: PreviewLeg[], m: Market, und: string): number {
  return legs.reduce((t, l) => (m[l.symbol].underlying === und ? t + l.qty * delta(m[l.symbol]) : t), 0)
}

function uncoveredCalls(legs: PreviewLeg[], m: Market, und: string): number {
  let short = 0, cover = 0
  for (const l of legs) {
    const q = m[l.symbol]
    if (q.underlying !== und) continue
    if (isCall(q) && l.qty < 0) short -= l.qty
    else if ((isPerp(q) || isCall(q)) && l.qty > 0) cover += l.qty
  }
  return Math.max(0, short - cover)
}

/** USD change of one coin when the underlying moves by d. Options are bounded as in engine.option_move: a call can't
 * gain more than the underlying rises or lose more than it falls, and a put mirrors that. */
function moveUsd(q: Snapshot, d: number): number {
  if (isPerp(q)) return d
  const limit = isCall(q) ? d : -d
  return Math.min(Math.max(delta(q) * d + 0.5 * gamma(q) * d * d, Math.min(0, limit)), Math.max(0, limit))
}

/** Worst-case loss in INR for a ±shock move, summed over underlyings. */
export function stressInr(legs: PreviewLeg[], m: Market, sc: Scenario): number {
  const by: Record<string, { down: number; up: number }> = {}
  for (const l of legs) {
    const q = m[l.symbol]
    const u = (by[q.underlying] ??= { down: 0, up: 0 })
    const ds = (spot(q) * sc.shock_pct) / 100
    u.down += l.qty * moveUsd(q, -ds)
    u.up += l.qty * moveUsd(q, ds)
  }
  return Object.values(by).reduce((t, u) => t + Math.max(0, -u.down, -u.up) * sc.usd_inr, 0)
}

function applyOrder(legs: PreviewLeg[], symbol: string, qty: number): PreviewLeg[] {
  const i = legs.findIndex((l) => l.symbol === symbol)
  if (i < 0) return Math.abs(qty) > EPS ? [...legs, { symbol, qty }] : legs
  const next = legs[i].qty + qty
  return Math.abs(next) > EPS ? legs.map((l, j) => (j === i ? { symbol, qty: next } : l)) : legs.filter((_, j) => j !== i)
}

function largestPrefix(lo: number, hi: number, ok: (n: number) => boolean): number {
  if (!ok(lo)) return -1
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2)
    if (ok(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
}

function largestFeasible(size: number, okPrefix: (n: number) => boolean, loss: (n: number) => number, budget: number): number {
  const cap = largestPrefix(0, size, okPrefix)
  if (cap <= 0) return 0
  if (loss(cap) <= budget + EPS) return cap
  let lo = 0, hi = cap
  while (hi - lo > 2) {
    const third = Math.floor((hi - lo) / 3)
    const m1 = lo + third, m2 = hi - third
    if (loss(m1) <= loss(m2)) hi = m2
    else lo = m1
  }
  let best = lo
  for (let n = lo + 1; n <= hi; n++) if (loss(n) < loss(best)) best = n
  if (loss(best) > budget + EPS) return 0
  return Math.max(0, largestPrefix(best, cap, (n) => loss(n) <= budget + EPS))
}

/** Plain-English R3 failure, from the net exposure before the order and after it as asked. */
export function hedgeReason(before: number, after: number, und: string): string {
  const pos = (x: number) => `${x > 0 ? 'long' : 'short'} ${fmt(Math.abs(x))} ${und}`
  const what = Math.abs(before) <= EPS
    ? `Would open a ${pos(after)} position when you have no ${und} exposure to hedge.`
    : before * after < 0
      ? `Would flip you from ${pos(before)} to ${pos(after)}.`
      : `Would increase your exposure from ${pos(before)} to ${pos(after)}.`
  return `${what} Your mandate only allows reducing exposure.`
}

/** The server's baseline at approval, restated for the scenario now on screen. */
export function baselineAt(a: Approved, sc: Scenario): number {
  const s0 = a.approval_scenario
  if (s0.shock_pct === sc.shock_pct && s0.usd_inr === sc.usd_inr) return a.baseline_stress_inr
  if (a.approval_legs.some((l) => !a.approval_market[l.symbol])) return a.baseline_stress_inr
  return stressInr(a.approval_legs, a.approval_market, sc)
}

export interface CheckInput {
  legs: PreviewLeg[]
  card: Card
  baseline: number
  usedCoin: number
  symbol: string
  side: 'buy' | 'sell'
  size: number
  reduceOnly: boolean
  market: Market
  scenario: Scenario
  now: number
}

const fmt = (x: number) => String(Number(x.toFixed(4)))
const rupees = (x: number) => `₹${Math.round(x).toLocaleString('en-IN')}`

export function previewCheck(i: CheckInput): Preview {
  const { legs, card, market, scenario, symbol } = i
  const q = market[symbol]
  const cv = q.contract_value, und = q.underlying, n = i.size
  const sign = i.side === 'buy' ? 1 : -1
  const held = legs.find((l) => l.symbol === symbol)?.qty ?? 0

  const after = (k: number) => applyOrder(legs, symbol, round(sign * k * cv, 12))
  const added = (k: number) => stressInr(after(k), market, scenario) - i.baseline
  const uncoveredBefore = round(uncoveredCalls(legs, market, und), 6)
  const uncovered = uncoveredCalls(after(n), market, und)
  const unbounded = !i.reduceOnly && uncovered > uncoveredBefore + EPS
  const risk = (final: number): OrderRisk => ({
    askedCoin: i.reduceOnly ? 0 : n * cv, addedNow: added(0), addedAsked: added(i.reduceOnly ? final : n),
    addedFinal: final > 0 ? added(final) : null, uncovered: unbounded ? uncovered : 0,
  })

  const pass = (): Preview => ({ status: 'PASS', asked: n, final: n, coin: n * cv, underlying: und, risk: risk(n) })
  // `measured` is false when the order can't count against this mandate at all (expired, other coin, nothing to reduce).
  const block = (reason: string, measured = false): Preview => ({ status: 'BLOCK', asked: n, final: 0, coin: 0, underlying: und, reason, risk: measured ? risk(0) : null })
  const resize = (final: number, reason: string): Preview => ({ status: 'RESIZE', asked: n, final, coin: final * cv, underlying: und, reason, risk: risk(final) })

  // R0
  if (i.reduceOnly) {
    if (held * sign >= 0) return block(`R0 · reduce-only, but there is nothing to reduce on ${symbol}`)
    const heldContracts = Math.floor(Math.abs(held) / cv + EPS)
    if (n <= heldContracts) return pass()
    return heldContracts > 0 ? resize(heldContracts, 'R0 · you only hold this many') : block('R0 · position is smaller than one contract')
  }

  // R1, R2
  if (i.now >= new Date(card.expires_at).getTime()) return block('R1 · mandate expired: only reduce-only exits pass')
  if (!card.allowed_underlyings.includes(und)) return block(`R2 · ${und} is not on this mandate (${card.allowed_underlyings.join(', ')} only)`)

  // R3-R5
  const before = round(netExposure(legs, market, und), 6)
  const r3 = (k: number) => {
    if (card.mode !== 'hedge_only') return true
    const na = netExposure(after(k), market, und)
    const flips = before * na < -EPS || (Math.abs(before) <= EPS && Math.abs(na) > EPS)
    return Math.abs(na) <= Math.abs(before) + EPS && !flips
  }
  const r4 = (k: number) => i.usedCoin + k * cv <= card.max_order_coin + EPS
  const r5 = (k: number) => added(k) <= card.max_added_loss_inr + EPS

  if (unbounded) return block(`R5 · ${fmt(uncovered)} ${und} of short calls uncovered: no loss ceiling`, true)
  if (r3(n) && r4(n) && r5(n)) return pass()

  const r3Reason = `R3 · ${hedgeReason(before, netExposure(after(n), market, und), und)}`
  const why = (k: number) =>
    !r4(k)
      ? `R4 · size cap: ${fmt(Math.max(0, card.max_order_coin - i.usedCoin))} of ${fmt(card.max_order_coin)} ${und} left`
      : !r3(k)
        ? r3Reason
        : `R5 · added loss ${rupees(added(k))} is over the ${rupees(card.max_added_loss_inr)} budget`

  const final = largestFeasible(n, (k) => r3(k) && r4(k), added, card.max_added_loss_inr)
  // Explain with the rule that stops one more contract, not just any rule the full order breaks.
  return final > 0 ? resize(final, why(final + 1)) : block(r3(n) ? why(1) : r3Reason, true) // R3 first, as in the engine's rule order
}

/** Form text → what the strip should show. */
export function previewForm(
  form: OrderForm, rows: PositionRow[], approved: Approved, usedCoin: number,
  market: Market, scenario: Scenario, now: number,
): Preview {
  const text = form.size.trim()
  if (!text) return { status: 'idle', message: 'Enter a size to see the check before you submit.' }
  const size = Number(text)
  if (!Number.isInteger(size) || size <= 0) return { status: 'invalid', message: 'Size must be a whole number of contracts, 1 or more.' }
  if (size > MAX_CONTRACTS) return { status: 'invalid', message: `Size is limited to ${MAX_CONTRACTS.toLocaleString('en-IN')} contracts.` }
  if (form.order_type === 'limit_order' && !(Number(form.limit_price) > 0)) return { status: 'invalid', message: 'A limit order needs a limit price above 0.' }
  if (!(scenario.usd_inr > 0)) return { status: 'invalid', message: 'USD→INR must be above 0.' }
  const legs = toLegs(rows)
  if (legs.some((l) => !Number.isFinite(l.qty) || l.qty === 0)) return { status: 'invalid', message: 'Fix the position sizes in step 1 first.' }
  const missing = [form.symbol, ...legs.map((l) => l.symbol)].find((s) => !market[s])
  if (missing) return { status: 'loading', message: `Loading the live price for ${missing}…` }
  return previewCheck({
    legs, card: approved.card, baseline: baselineAt(approved, scenario), usedCoin, symbol: form.symbol, side: form.side,
    size, reduceOnly: form.reduce_only, market, scenario, now,
  })
}
