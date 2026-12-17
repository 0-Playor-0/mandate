// One agent order: form state, live preview, and submission to the engine.
// Shared by the trading desk and the "Inside Delta" ticket so both run the same logic.
import { useState } from 'react'
import { toast } from 'sonner'
import { useNow } from '@/lib/hooks'
import { api } from './api'
import { previewForm, type Preview } from './preview'
import type { Approved, CheckResponse, CheckResult, OrderForm, PositionRow, Scenario, Snapshot } from './types'
import { DecisionBadge, Prose, SourceTag } from './ui'

export interface OrderContext {
  specs: Record<string, Snapshot>
  specErrors: Record<string, string>
  ensureSpec: (symbol: string) => void
  rows: PositionRow[]
  approved: Approved | null
  usedCoin: number
  scenario: Scenario
  onChecked: (r: CheckResponse) => void
}

export const EMPTY_ORDER: OrderForm = { symbol: 'ETHUSD', side: 'sell', size: '', order_type: 'market_order', limit_price: '', reduce_only: false }

export function useOrder(p: OrderContext) {
  const now = useNow()
  const [form, setForm] = useState<OrderForm>(EMPTY_ORDER)
  // The last engine answer, with the inputs and mandate it was made on: it only shows while those are unchanged.
  const [answer, setAnswer] = useState<{ key: string; approved: Approved; result: CheckResult } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { approved } = p

  const set = (patch: Partial<OrderForm>) => {
    if (patch.symbol) p.ensureSpec(patch.symbol)
    setError(null)
    setForm((f) => ({ ...f, ...patch }))
  }

  const key = JSON.stringify([form, p.scenario])
  const decided = answer && answer.key === key && answer.approved === approved ? answer.result : null
  const preview: Preview = approved
    ? previewForm(form, p.rows, approved, p.usedCoin, p.specs, p.scenario, now)
    : { status: 'idle', message: 'No mandate signed yet, so there is nothing to check against.' }
  const needed = [form.symbol, ...p.rows.map((r) => r.symbol)]
  const missingPrice = preview.status === 'loading' ? needed.find((s) => !p.specs[s] && p.specErrors[s]) : undefined
  const canSubmit = !busy && preview.status !== 'idle' && preview.status !== 'invalid'

  async function submit(): Promise<CheckResult | null> {
    if (!approved || !canSubmit) return null
    setBusy(true)
    setError(null)
    try {
      const order = {
        symbol: form.symbol, side: form.side, size: form.size.trim(), order_type: form.order_type,
        limit_price: form.order_type === 'limit_order' ? form.limit_price.trim() || null : null,
        reduce_only: form.reduce_only,
      }
      const r = await api<CheckResponse>('/api/order/check', 'POST', { order, scenario: p.scenario })
      setAnswer({ key, approved, result: r.result })
      p.onChecked(r)
      toast(
        <span className="flex items-center gap-2"><DecisionBadge decision={r.result.decision} /> <SourceTag source={r.explanation.source} /></span>,
        { description: <Prose>{r.explanation.text}</Prose>, duration: 12_000 },
      )
      return r.result
    } catch (e) {
      setAnswer(null) // don't leave an older decision next to the error
      setError((e as Error).message)
      return null
    } finally {
      setBusy(false)
    }
  }

  return {
    /** The budgets' view of the order being typed; null once the engine has decided it. */
    pending: !decided && 'risk' in preview ? preview.risk : null,
    form, set, preview, decided, busy, error, canSubmit, submit, now,
    priceError: missingPrice && { symbol: missingPrice, message: p.specErrors[missingPrice], retry: () => p.ensureSpec(missingPrice) },
  }
}

export type OrderState = ReturnType<typeof useOrder>
