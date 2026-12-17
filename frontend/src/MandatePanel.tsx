// The Mandate panel: a three-step form before signing, the signed card after.
import { Check, Plus, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { countdown, istTime } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import { coin, inr } from './api'
import { BudgetMeters } from './BudgetMeters'
import { price } from './Chrome'
import { FlowPath } from './FlowPath'
import { HoldButton } from './HoldButton'
import type { OrderRisk } from './preview'
import type { Approved, Card, CheckResponse, Draft, PositionRow, Snapshot } from './types'
import { ErrorNote, Field, Prose, SourceTag, SymbolSelect, type ChainState } from './ui'
import { decidingRule } from './verdict'

export type PositionStatus = { kind: 'saving' | 'saved' | 'invalid' | 'error'; text: string }
export type Busy = 'draft' | 'answer' | 'approve' | null
export type Step = 1 | 2 | 3
type Edit = { size: string; budget: string }

interface FormProps {
  step: Step
  setStep: (s: Step) => void
  rows: PositionRow[]
  setRows: (rows: PositionRow[]) => void
  status: PositionStatus
  onRetryPosition: () => void
  specs: Record<string, Snapshot>
  chain: ChainState
  text: string
  setText: (t: string) => void
  draft: Draft | null
  onDraft: (answer?: number) => void
  edit: Edit | null
  setEdit: (e: Edit) => void
  onSign: () => void
  busy: Busy
  error: string | null
  /** Set when a mandate is already signed, so there is something to go back to. */
  onCancel?: () => void
  /** Leaves room to scroll clear of the demo caption. */
  demoing: boolean
}

const STEPS: [Step, string][] = [[1, 'Position and task'], [2, 'AI question'], [3, 'Rules and signature']]

function PanelHead({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-3 border-b px-4 py-1.5"><h2 className="text-base font-semibold">{title}</h2>{children}</div>
}

export function CreateMandate(p: FormProps) {
  const can = (s: Step) => s === 1 || (s === 2 ? !!p.draft?.clarifying_question : !!p.draft?.card)
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <PanelHead title={p.onCancel ? 'Edit mandate' : 'Create mandate'}>
        {p.onCancel ? <Button variant="ghost" size="sm" onClick={p.onCancel}>Cancel</Button>
          : <span className="text-muted-foreground">Your trading rules, enforced on every order your agent sends.</span>}
      </PanelHead>
      <div className="scroll-thin min-h-0 flex-1 scroll-pb-32 overflow-y-auto p-4">
        <div className={cn('mx-auto max-w-4xl rounded-md border bg-card', p.demoing && 'mb-28')}>
          <ol className="grid grid-cols-3 border-b">
            {STEPS.map(([n, title]) => {
              const done = n < p.step, on = n === p.step
              return (
                <li key={n}>
                  <button type="button" disabled={!can(n)} aria-current={on ? 'step' : undefined} onClick={() => p.setStep(n)}
                          className={cn('flex h-11 w-full items-center gap-2 border-b-2 px-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            on ? 'border-brand font-medium' : 'border-transparent text-muted-foreground')}>
                    <span className={cn('num flex size-5 shrink-0 items-center justify-center rounded-full bg-input text-xs', on && 'bg-brand text-[#18191e]', done && 'bg-pass text-[#18191e]')}>
                      {done ? <Check className="size-3.5" aria-label="Done" /> : n}
                    </span>
                    <span className="max-sm:text-xs">{title}</span>
                  </button>
                </li>
              )
            })}
          </ol>
          <div className="flex flex-col gap-4 p-4" data-demo={p.step === 1 ? undefined : 'draft-result'}>
            {p.step === 1 && <PositionAndTask {...p} />}
            {p.step === 2 && p.draft?.clarifying_question && <Question {...p} draft={p.draft} />}
            {p.step === 3 && p.draft?.card && p.edit && <RulesAndSign {...p} draft={p.draft} card={p.draft.card} edit={p.edit} />}
          </div>
        </div>
      </div>
    </section>
  )
}

function PositionAndTask(p: FormProps) {
  const update = (i: number, patch: Partial<PositionRow>) =>
    p.setRows(p.rows.map((r, j) => (j === i ? { ...r, ...patch, ...(patch.symbol ? { entry: '' } : {}) } : r)))
  const bad = p.status.kind === 'invalid' || p.status.kind === 'error'
  return (
    <>
      <div className="flex flex-col gap-2" data-demo="position">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-medium">Your position <span className="font-normal text-muted-foreground">(simulated)</span></h3>
          {!bad && <span className="text-xs text-muted-foreground" role="status">{p.status.text}</span>}
        </div>
        {!p.rows.length && <p className="text-muted-foreground">No position. Add one, or draft a mandate for new trades.</p>}
        {p.rows.map((r, i) => (
          <div key={i} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_2rem]">
            <Field label="Contract"><SymbolSelect value={r.symbol} onChange={(s) => update(i, { symbol: s })} chain={p.chain} /></Field>
            <Field label="Side">
              <select className="control" value={r.side} onChange={(e) => update(i, { side: e.target.value as 'long' | 'short' })}>
                <option value="long">Long</option><option value="short">Short</option>
              </select>
            </Field>
            <Field label="Size (coin)">
              <input className="control num" inputMode="decimal" value={r.size_coin} aria-invalid={!(Number(r.size_coin) > 0)} onChange={(e) => update(i, { size_coin: e.target.value })} />
            </Field>
            <Field label="Entry ($)">
              <input className="control num" inputMode="decimal" title="Optional, display only. Defaults to the live mark." value={r.entry}
                     placeholder={p.specs[r.symbol]?.mark_price.toFixed(2) ?? 'live mark'} onChange={(e) => update(i, { entry: e.target.value })} />
            </Field>
            <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r.symbol}`} onClick={() => p.setRows(p.rows.filter((_, j) => j !== i))}><X /></Button>
          </div>
        ))}
        {bad && <ErrorNote onRetry={p.status.kind === 'error' ? p.onRetryPosition : undefined}>{p.status.text}</ErrorNote>}
        <Button variant="ghost" size="sm" className="self-start text-muted-foreground" disabled={p.rows.length >= 10}
                onClick={() => p.setRows([...p.rows, { symbol: 'ETHUSD', side: 'long', size_coin: '0.1', entry: '' }])}><Plus aria-hidden="true" /> Add position</Button>
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="task" className="font-medium">Task for your agent</label>
        <textarea id="task" rows={2} maxLength={500} value={p.text} onChange={(e) => p.setText(e.target.value)} placeholder="e.g. Hedge my ETH a bit till morning"
                  className="control h-auto resize-none py-2 leading-relaxed" />
      </div>
      {p.error && <ErrorNote>{p.error}</ErrorNote>}
      <Button data-demo="draft" className="self-start" disabled={!!p.busy || !p.text.trim() || p.status.kind !== 'saved'} onClick={() => p.onDraft()}>
        {p.busy === 'draft' ? 'Drafting…' : 'Draft mandate'}
      </Button>
    </>
  )
}

function Question({ draft, busy, error, onDraft }: FormProps & { draft: Draft }) {
  const q = draft.clarifying_question!
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-base font-medium"><Prose>{q.question}</Prose></p>
          <p className="mt-1 text-muted-foreground">Your task left the size open. You can still change it before signing.</p>
        </div>
        {draft.source && <SourceTag source={draft.source} />}
      </div>
      <div className="flex flex-wrap gap-2">
        {q.options.map((o, i) => (
          <button key={o.label} type="button" data-demo={`answer-${i}`} disabled={!!busy} onClick={() => onDraft(o.size_coin)}
                  className="min-h-10 rounded-sm bg-input px-4 py-2 font-medium outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><Prose>{o.label}</Prose></button>
        ))}
      </div>
      {busy === 'answer' && <p role="status" className="text-muted-foreground">Writing your rules…</p>}
      {error && <ErrorNote>{error}</ErrorNote>}
    </>
  )
}

function RulesAndSign({ draft, card, edit, setEdit, busy, error, onSign, onCancel }: FormProps & { draft: Draft; card: Card; edit: Edit }) {
  const valid = Number(edit.size) > 0 && edit.budget.trim() !== '' && Number(edit.budget) >= 0
  const defaults = new Set(draft.defaults_used ?? [])
  const und = card.allowed_underlyings[0]
  const chip = (id: string, body: ReactNode, isDefault?: boolean) => (
    <li className="flex min-h-9 items-center gap-2 rounded-sm bg-input px-3 py-1">
      <span className="num text-xs text-brand">{id}</span>{body}{isDefault && <span className="text-xs text-muted-foreground">default</span>}
    </li>
  )
  const input = 'control num h-7 w-20 bg-background'
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-base font-medium">Check the five rules, then sign</p>
          <p className="mt-1 text-muted-foreground">Plain code applies them to every order. Exits that only reduce your position always pass.</p>
        </div>
        {draft.source && <SourceTag source={draft.source} />}
      </div>
      <ul className="flex flex-wrap gap-2" aria-label="Mandate rules">
        {chip('R1', <span><Prose>{`Expires ${istTime(card.expires_at)}`}</Prose></span>, defaults.has('expires_at'))}
        {chip('R2', <span>{card.allowed_underlyings.join(', ')} only</span>)}
        {chip('R3', <span>{card.mode === 'hedge_only' ? 'Hedge only: can shrink, never flip' : 'Any direction'}</span>)}
        {chip('R4', <label className="flex items-center gap-1.5">At most
          <input className={input} inputMode="decimal" value={edit.size} aria-label={`Size cap in ${und}`} aria-invalid={!(Number(edit.size) > 0)} onChange={(e) => setEdit({ ...edit, size: e.target.value })} /> {und} in total</label>)}
        {chip('R5', <label className="flex items-center gap-1.5">Lose at most ₹
          <input className={input} inputMode="decimal" value={edit.budget} aria-label="Loss budget in rupees" aria-invalid={!edit.budget.trim() || !(Number(edit.budget) >= 0)} onChange={(e) => setEdit({ ...edit, budget: e.target.value })} /> more than now</label>, defaults.has('max_added_loss_inr'))}
      </ul>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap items-center gap-3">
        <HoldButton demoId="sign" label="Hold to sign" busyLabel="Signing…" busy={busy === 'approve'} disabled={!!busy || !valid} onConfirm={onSign} />
        {(!valid || onCancel) && <span className="text-muted-foreground">{!valid ? 'Enter a size above 0 and a budget of 0 or more.' : 'This replaces the mandate you signed earlier.'}</span>}
      </div>
    </>
  )
}

const row = (id: string, k: string, v: ReactNode) => (
  <div key={id} className="flex items-baseline gap-3 border-t py-1.5 first:border-t-0">
    <dt className="flex w-28 shrink-0 gap-2 text-muted-foreground"><span className="num text-xs leading-5 text-brand">{id}</span>{k}</dt>
    <dd className="min-w-0">{v}</dd>
  </div>
)

export function SignedMandate({ approved, usedCoin, last, pending, rows, specs, onEdit, onRevoke, demoing }: {
  approved: Approved; usedCoin: number; last: CheckResponse | null; pending: OrderRisk | null
  rows: PositionRow[]; specs: Record<string, Snapshot>; onEdit: () => void; onRevoke: () => void; demoing: boolean
}) {
  const now = useNow()
  const { card } = approved
  const left = countdown(card.expires_at, now)
  const und = card.allowed_underlyings[0]
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <PanelHead title={<span className="flex items-center gap-2.5">Your mandate <span className="flex items-center gap-1 rounded-sm bg-pass/15 px-2 py-0.5 text-xs font-medium text-pass"><Check className="size-3.5" aria-hidden="true" /> Signed</span></span>}>
        <span className="flex gap-2">
          {left && <Button variant="ghost" size="sm" title="End this mandate now. New risk is blocked; closing orders still pass."
            onClick={() => { if (window.confirm('Revoke this mandate now? New risk will be blocked; closing orders still pass.')) onRevoke() }}>Revoke now</Button>}
          <Button variant="secondary" size="sm" onClick={onEdit}>Edit mandate</Button>
        </span>
      </PanelHead>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <div className="grid gap-2.5 xl:grid-cols-2">
          <div className="rounded-md border bg-card px-4 py-1.5">
            <dl>
              {row('R1', 'Expires', <><Prose>{istTime(card.expires_at)}</Prose> {left ? <>(<span className="num text-brand">{left}</span> left)</> : <span className="text-block">(expired: only exits pass)</span>}</>)}
              {row('R2', 'Trades', `${card.allowed_underlyings.join(', ')} only`)}
              {row('R3', 'Direction', card.mode === 'hedge_only' ? 'Hedge only: can shrink, never flip' : 'Any direction')}
              {row('R4', 'Size cap', <>At most <span className="num">{coin(card.max_order_coin)}</span> {und} in total</>)}
              {row('R5', 'Loss budget', <>Lose at most <span className="num">{inr(card.max_added_loss_inr)}</span> more than at signing</>)}
            </dl>
          </div>
          <div className="flex flex-col justify-between gap-3 rounded-md border bg-card px-4 py-3">
            <BudgetMeters approved={approved} usedCoin={usedCoin} last={last?.result ?? null} pending={pending} compact />
            <p className="text-xs text-muted-foreground" data-demo="hash">Card hash (sha256) <span className="num block text-[11px] lg:max-[85rem]:text-[10px] break-all text-foreground">{approved.hash}</span></p>
          </div>
        </div>
        {/* On short screens the demo caption needs this row's space. */}
        <div className={cn('mt-2.5 flex flex-wrap items-baseline gap-x-6 gap-y-1 rounded-md border bg-card px-4 py-2', demoing && 'lg:[@media(max-height:860px)]:hidden')}>
          <h3 className="text-muted-foreground">Position (simulated)</h3>
          {!rows.length ? <span>None</span> : rows.map((r, i) => (
            <span key={i}>{r.symbol} <span className={cn('num', r.side === 'long' ? 'text-pass' : 'text-block')}>{r.side === 'long' ? '+' : '−'}{r.size_coin}</span>
              {specs[r.symbol] && <span className="text-muted-foreground"> at mark <span className="num">{price(specs[r.symbol].mark_price)}</span></span>}</span>
          ))}
        </div>
        <div className="mt-2.5 flex flex-col gap-2 rounded-md border bg-card px-4 py-2.5">
          <FlowPath last={last} />
          <p className="text-muted-foreground">
            {!last ? 'No order checked yet. Each decision runs along this path.' : <LastDecision r={last.result} cap={card.max_order_coin} />}
          </p>
        </div>
      </div>
    </section>
  )
}

function LastDecision({ r, cap }: { r: CheckResponse['result']; cap: number }) {
  const v = { ALLOW: ['PASS', 'text-pass'], RESIZE: ['RESIZE', 'text-resize'], BLOCK: ['BLOCK', 'text-block'] }[r.decision]
  return <>Last decision: <span className={cn('font-semibold', v[1])}>{v[0]}</span> <span className="text-foreground"><Prose>{`· ${r.original_size_contracts} → ${r.final_size_contracts} · ${decidingRule(r, cap)}`}</Prose></span></>
}
