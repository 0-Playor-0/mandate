// Steps 1-3: describe the plan, answer the one question, review and sign the mandate.
import { Plus, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import DecryptedText from '@/components/react-bits/DecryptedText'
import SpotlightCard from '@/components/react-bits/SpotlightCard'
import { Button } from '@/components/ui/button'
import { istTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { coin, inr } from './api'
import type { Approved, Card, Draft, PositionRow, Snapshot } from './types'
import { HoldButton } from './HoldButton'
import { DemoButton } from './useDemo'
import { ErrorNote, Field, Prose, SourceTag, StepHeading, SymbolSelect, type ChainState } from './ui'

export type PositionStatus = { kind: 'saving' | 'saved' | 'invalid' | 'error'; text: string }
export type Busy = 'draft' | 'answer' | 'approve' | null

interface DescribeProps {
  rows: PositionRow[]
  setRows: (rows: PositionRow[]) => void
  status: PositionStatus
  specs: Record<string, Snapshot>
  chain: ChainState
  text: string
  setText: (t: string) => void
  busy: Busy
  error: string | null
  onDraft: () => void
  onDemo: () => void
  onRetryPosition: () => void
}

export function DescribeStep(p: DescribeProps) {
  const updateRow = (i: number, patch: Partial<PositionRow>) =>
    p.setRows(p.rows.map((r, j) => (j === i ? { ...r, ...patch, ...(patch.symbol ? { entry: '' } : {}) } : r)))
  const bad = p.status.kind === 'invalid' || p.status.kind === 'error'

  return (
    <div className="flex flex-col gap-5">
      <StepHeading title="What should your agent do?" tagline="Your trading rules, enforced on every order your agent sends.">
        Set what you hold, then give the agent one task in plain words. Mandate turns it into limits every order must pass.
      </StepHeading>

      <p className="rounded-lg border border-resize/40 bg-resize/10 px-3 py-2">
        Delta's <a href="https://mcpservers.org/servers/delta-exchange/delta-exchange-mcp" target="_blank" rel="noreferrer" className="rounded-sm font-medium text-resize underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">official MCP server</a> warns
        a Trading key “can place real orders with no size cap… no confirmation step”. <b className="font-semibold">Mandate adds the cap — per task, in rupees, with an expiry.</b>
      </p>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-semibold">Your position <span className="font-normal text-muted-foreground">(simulated)</span></h2>
          {!bad && <span className="text-xs text-muted-foreground" role="status">{p.status.text}</span>}
        </div>
        {p.rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-input px-3 py-4 text-center text-muted-foreground">
            No position. Add a leg, or draft a mandate for new trades.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {p.rows.map((r, i) => {
              const mark = p.specs[r.symbol]?.mark_price
              return (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_2.25rem] gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_2.25rem] sm:items-end">
                  <Field label="Symbol"><SymbolSelect value={r.symbol} onChange={(s) => updateRow(i, { symbol: s })} chain={p.chain} /></Field>
                  <Field label="Side" className="max-sm:order-3 max-sm:col-span-2">
                    <select className="control" value={r.side} onChange={(e) => updateRow(i, { side: e.target.value as 'long' | 'short' })}>
                      <option value="long">long</option>
                      <option value="short">short</option>
                    </select>
                  </Field>
                  <Field label="Size (coin)" className="max-sm:order-4 max-sm:col-span-2">
                    <input className="control num" inputMode="decimal" value={r.size_coin} aria-invalid={!(Number(r.size_coin) > 0)}
                           onChange={(e) => updateRow(i, { size_coin: e.target.value })} />
                  </Field>
                  <Field label="Entry ($)" className="max-sm:order-5 max-sm:col-span-2">
                    <input className="control num" inputMode="decimal" placeholder={mark ? mark.toFixed(2) : 'live mark'} value={r.entry}
                           title="Optional, display only. Defaults to the live mark." onChange={(e) => updateRow(i, { entry: e.target.value })} />
                  </Field>
                  <Button variant="ghost" size="icon" className="self-end" aria-label={`Remove ${r.symbol} leg`}
                          onClick={() => p.setRows(p.rows.filter((_, j) => j !== i))}><X /></Button>
                </div>
              )
            })}
          </div>
        )}
        {bad && <ErrorNote onRetry={p.status.kind === 'error' ? p.onRetryPosition : undefined}>{p.status.text}</ErrorNote>}
        <Button variant="ghost" size="sm" className="self-start text-muted-foreground" disabled={p.rows.length >= 10}
                onClick={() => p.setRows([...p.rows, { symbol: 'ETHUSD', side: 'long', size_coin: '0.1', entry: '' }])}>
          <Plus aria-hidden="true" /> Add a leg
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="task" className="font-semibold">Task for the agent</label>
        <textarea id="task" rows={3} maxLength={500} value={p.text} onChange={(e) => p.setText(e.target.value)}
                  placeholder="e.g. Hedge my ETH a bit till morning" className="control h-auto resize-none py-2 text-base leading-relaxed" />
      </div>

      {p.error && <ErrorNote>{p.error}</ErrorNote>}
      <div className="flex flex-wrap gap-2">
        <Button size="lg" disabled={!!p.busy || !p.text.trim() || p.status.kind !== 'saved'} onClick={p.onDraft}>
          {p.busy === 'draft' ? 'Drafting…' : 'Draft mandate'}
        </Button>
        <DemoButton onClick={p.onDemo} disabled={!!p.busy} />
      </div>
    </div>
  )
}

export function QuestionStep({ draft, busy, error, onAnswer }: { draft: Draft; busy: Busy; error: string | null; onAnswer: (size: number) => void }) {
  const q = draft.clarifying_question
  if (!q) return null
  return (
    <div className="flex flex-col gap-6">
      <StepHeading title="One question before the limits are set">
        Your task left the size open. Pick one; you can still edit it before signing.
      </StepHeading>
      <div className="rounded-lg border bg-background p-3.75">
        <div className="mb-4 flex items-start justify-between gap-3">
          <p className="text-base font-medium"><Prose>{q.question}</Prose></p>
          {draft.source && <SourceTag source={draft.source} />}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {q.options.map((o) => (
            <Button key={o.label} variant="outline" className="h-auto min-h-12 whitespace-normal hover:border-brand" disabled={!!busy} onClick={() => onAnswer(o.size_coin)}>
              <span><Prose>{o.label}</Prose></span>
            </Button>
          ))}
        </div>
      </div>
      {busy === 'answer' && <p role="status" className="text-muted-foreground">Writing the mandate…</p>}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  )
}

function RuleChip({ id, isDefault, strong, children }: { id: string; isDefault?: boolean; strong?: boolean; children: ReactNode }) {
  return (
    <li className={cn('flex min-h-11 items-center gap-2.5 rounded-lg border bg-background/70 px-3 py-1.5', strong && 'border-brand/50')}>
      <span className="num text-xs text-brand">{id}</span>
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">{children}</span>
      {isDefault && <span className="text-xs text-muted-foreground">(default)</span>}
    </li>
  )
}

interface RuleChipsProps {
  card: Card
  defaults?: Set<string>
  edit?: { size: string; budget: string }
  setEdit?: (e: { size: string; budget: string }) => void
}

export function RuleChips({ card, defaults = new Set(), edit, setEdit }: RuleChipsProps) {
  const und = card.allowed_underlyings[0]
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Mandate rules">
      <RuleChip id="R1" isDefault={defaults.has('expires_at')}><Prose>{`Expires ${istTime(card.expires_at)}`}</Prose></RuleChip>
      <RuleChip id="R2">{card.allowed_underlyings.join(', ')} only</RuleChip>
      <RuleChip id="R3">{card.mode === 'hedge_only' ? 'Hedge only: can shrink, never flip' : 'Any direction'}</RuleChip>
      <RuleChip id="R4">
        {edit && setEdit ? (
          <label className="flex items-center gap-1.5">At most
            <input className="control num h-8 w-24" inputMode="decimal" value={edit.size} aria-label={`Size cap in ${und}`} aria-invalid={!(Number(edit.size) > 0)}
                   onChange={(e) => setEdit({ ...edit, size: e.target.value })} />
            {und} in total
          </label>
        ) : <>At most <span className="num">{coin(card.max_order_coin)}</span> {und} in total</>}
      </RuleChip>
      <RuleChip id="R5" strong isDefault={defaults.has('max_added_loss_inr')}>
        {edit && setEdit ? (
          <label className="flex items-center gap-1.5">Lose at most ₹
            <input className="control num h-8 w-24" inputMode="decimal" value={edit.budget} aria-label="Loss budget in rupees"
                   aria-invalid={!edit.budget.trim() || !(Number(edit.budget) >= 0)} onChange={(e) => setEdit({ ...edit, budget: e.target.value })} />
            more than now
          </label>
        ) : <>Lose at most <span className="num">{inr(card.max_added_loss_inr)}</span> more than at signing</>}
      </RuleChip>
    </ul>
  )
}

interface ReviewProps {
  draft: Draft | null
  approved: Approved | null
  edit: { size: string; budget: string } | null
  setEdit: (e: { size: string; budget: string }) => void
  busy: Busy
  error: string | null
  onSign: () => void
  onTrade: () => void
}

const CARD_STYLE = { '--spotlight-card-surface': 'var(--panel)', '--spotlight-card-border': 'var(--input)', '--spotlight-card-shadow': 'none' } as React.CSSProperties

const SEAL_MS = 500

function Seal({ stamp }: { stamp: boolean }) {
  return (
    <motion.span className="inline-block rounded-sm border-2 border-pass px-2.5 py-0.5 text-sm font-bold tracking-widest text-pass"
                 initial={stamp ? { opacity: 0, scale: 1.8, rotate: 4 } : false} animate={{ opacity: 1, scale: 1, rotate: -5 }}
                 transition={{ duration: 0.3, ease: [0.2, 0.9, 0.3, 1] }}>
      SIGNED
    </motion.span>
  )
}

export function ReviewStep({ draft, approved, edit, setEdit, busy, error, onSign, onTrade }: ReviewProps) {
  const card = draft?.card
  const signing = !!card && !!edit
  const valid = signing && Number(edit.size) > 0 && edit.budget.trim() !== '' && Number(edit.budget) >= 0
  // Signing while on this screen stamps the seal first, then reveals the hash.
  const [stamp, setStamp] = useState(signing)
  if (signing && !stamp) setStamp(true)
  const [showHash, setShowHash] = useState(!signing)
  useEffect(() => {
    const t = setTimeout(() => setShowHash(!signing), signing ? 0 : SEAL_MS)
    return () => clearTimeout(t)
  }, [signing])
  return (
    <div className="flex flex-col gap-6">
      <StepHeading title={signing ? 'Review the mandate, then sign it' : 'Mandate signed'}>
        {signing
          ? 'Plain code enforces these five rules on every agent order. Exits that only reduce your position always pass.'
          : 'The hash fingerprints this exact card. Changing any rule means signing a new one.'}
      </StepHeading>

      <SpotlightCard className="rounded-lg p-3.75 sm:p-4.5" spotlightColor="#8B7CFF" style={CARD_STYLE}>
        <div className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold">{signing ? (draft.source ? 'Draft mandate' : 'Edited mandate') : 'Your mandate'}</h2>
            {signing ? draft.source && <SourceTag source={draft.source} /> : <Seal stamp={stamp} />}
          </div>
          {signing
            ? <RuleChips card={card} edit={edit} setEdit={setEdit} defaults={new Set(draft.defaults_used ?? [])} />
            : approved && <RuleChips card={approved.card} />}
          {!signing && approved && (
            <dl className="flex flex-col gap-3 border-t pt-4">
              <div>
                <dt className="mb-1 text-xs text-muted-foreground">Card hash (sha256)</dt>
                <dd className="num text-sm break-all text-brand-2">
                  {/* Two halves so the 64 characters wrap cleanly: the component never breaks inside a word. */}
                  {!showHash ? <span className="text-muted-foreground" aria-hidden="true">{'·'.repeat(64)}</span> : [approved.hash.slice(0, 32), approved.hash.slice(32)].map((half) => (
                    <DecryptedText key={half} text={half} animateOn="view" sequential speed={18} characters="0123456789abcdef"
                                   encryptedClassName="text-muted-foreground" parentClassName="max-w-full" />
                  ))}
                </dd>
              </div>
              <div>
                <dt className="mb-1 text-xs text-muted-foreground">Your stress loss at signing</dt>
                <dd className="num">{inr(approved.baseline_stress_inr)} at ±{approved.approval_scenario.shock_pct}%</dd>
              </div>
            </dl>
          )}
        </div>
      </SpotlightCard>

      {error && <ErrorNote>{error}</ErrorNote>}
      {signing ? (
        <div className="flex flex-wrap items-center gap-3">
          <HoldButton label="Hold to sign" busyLabel="Signing…" busy={busy === 'approve'} disabled={!!busy || !valid} onConfirm={onSign} />
          <span className="text-muted-foreground">
            {!valid ? 'Enter a size above 0 and a budget of 0 or more.' : approved ? 'This replaces the mandate you signed earlier.' : ''}
          </span>
        </div>
      ) : (
        <Button size="lg" className="self-start" onClick={onTrade}>Start trading</Button>
      )}
    </div>
  )
}
