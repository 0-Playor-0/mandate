export type Source = 'ai' | 'template'

export interface Health {
  delta: { reachable: boolean; detail: string; base_url: string }
  key: { connected: boolean; label: string; reason: string | null }
  gemini: { configured: boolean; cooling_down: boolean; last_error: string | null; model: string }
}

export interface Card {
  allowed_underlyings: string[]
  mode: 'hedge_only' | 'any'
  max_order_coin: number
  max_added_loss_inr: number
  expires_at: string
  approved_hash?: string | null
}

export interface Draft {
  source: Source | null // null: the trader is editing a signed card, so nobody drafted it
  clarifying_question: { question: string; options: { label: string; size_coin: number }[] } | null
  card: Card | null
  defaults_used?: string[]
  holdings: Record<string, number>
}

export interface Approved {
  card: Card
  hash: string
  baseline_stress_inr: number
  used_coin: number
  // client-side: what the baseline above was computed from, so the live preview can restate it
  approval_scenario: Scenario
  approval_legs: { symbol: string; qty: number }[]
  approval_market: Record<string, Snapshot>
}

export interface PositionRow {
  symbol: string
  side: 'long' | 'short'
  size_coin: string // kept as typed text so the input stays editable
  entry: string
}

export interface Snapshot {
  product_id: number
  symbol: string
  contract_type: string
  underlying: string
  contract_value: number
  mark_price: number
  spot_price: number | null
  funding_note: string | null
  funding_rate: number | null
  tick_size: number | null
  quotes: { best_bid: number | null; best_ask: number | null }
  oi: number | null
  price_band: { lower: number | null; upper: number | null }
  greeks: { delta: number | null; gamma: number | null } | null
}

export interface OptionRow {
  symbol: string
  kind: 'call' | 'put'
  strike: number
  expiry: string
  contract_value: number
  mark_price: number
}

export interface Chain {
  underlying: string
  spot_price: number
  expiries: { expiry: string; strikes: number[]; options: OptionRow[] }[]
}

export interface OrderForm {
  symbol: string
  side: 'buy' | 'sell'
  size: string
  order_type: 'market_order' | 'limit_order'
  limit_price: string
  reduce_only: boolean
}

export interface Rule {
  id: string
  name: string
  pass: boolean | null
  detail: string
  numbers: Record<string, number | boolean>
}

export interface RiskState {
  net_coin: number
  stress_loss_inr: number
  uncovered_short_call_coin: number
}

export interface CheckResult {
  decision: 'ALLOW' | 'RESIZE' | 'BLOCK'
  symbol: string
  side: string
  underlying: string
  original_size_contracts: number
  original_size_coin: number
  final_size_contracts: number
  final_size_coin: number
  rules: Rule[]
  before: RiskState
  after: RiskState
  requested_after: RiskState
  baseline_stress_inr: number
  added_loss_inr: number
  used_coin_after: number
  scenario: { shock_pct: number; usd_inr: number }
  order_payload: Record<string, unknown> | null
}

export interface CheckResponse {
  result: CheckResult
  explanation: { text: string; source: Source }
  used_coin: number
  log_entry: LogEntry
}

export interface Scenario {
  shock_pct: number
  usd_inr: number
}

export interface LogEntry {
  seq: number
  kind: 'check' | 'fill' | 'revoke'
  time: string
  symbol: string
  side: string
  underlying?: string
  reduce_only?: boolean
  asked_contracts?: number
  asked_coin?: number
  decision?: 'ALLOW' | 'RESIZE' | 'BLOCK'
  sent_contracts?: number
  sent_coin?: number
  added_loss_inr?: number
  explanation_source?: Source
  fill_of?: number
  coin?: number
  prev_hash: string
  hash: string
}

/** One order the AI trading agent wants to send. Only the check decides whether it goes through. */
export interface AgentProposal {
  symbol: string
  side: 'buy' | 'sell'
  size_contracts: number
  order_type: 'market_order'
  reduce_only: boolean
  rationale: string
  source: 'ai'
}

export interface Projection {
  agent_traders: number
  orders_per_trader_day: number
  fee_pct: number
}

export interface Value {
  orders_checked: number
  counts: { ALLOW: number; RESIZE: number; BLOCK: number }
  reached_delta_pct: number | null
  volume_kept_usd: number
  loss_prevented_inr: number
  fills: number
  chain_ok: boolean
  projection: null | {
    inputs: Projection
    measured_resize_rate_pct: number
    measured_kept_usd_per_resize: number
    daily_agent_orders: number
    daily_volume_kept_usd: number
    daily_fee_revenue_kept_usd: number
  }
}
