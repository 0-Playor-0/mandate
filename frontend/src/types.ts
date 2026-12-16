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
  source: Source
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
  approval_shock_pct: number // client-side: the shock the baseline above was computed at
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
}

export interface Scenario {
  shock_pct: number
  usd_inr: number
}
