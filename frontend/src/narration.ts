// What the guided tour says. Every number comes from the app's live responses: a test rejects any digit typed in here.
// Imports carry .ts so the backend tests can also run this file with plain Node.
import { coin, inr } from './api.ts'
import { istClock, istTime, optionLabel, smallInr, usd } from './lib/format.ts'
import type { AgentProposal, Approved, CheckResponse, CheckResult, Draft, LogEntry, PositionRow, Snapshot, Source, Value } from './types.ts'

export interface Narration {
  title: string
  happened: string
  matters: string
  /** Who wrote the AI text this step used, if any. */
  source?: Source | null
  /** When the engine recorded it. */
  time?: string
  /** data-demo id of the result to point at. */
  look?: string
}

const ETH_ASKED = /(\d+(?:\.\d+)?)\s*ETH\b/gi
const s = (n: number) => (n === 1 ? '' : 's')

export function positionCard(rows: PositionRow[], specs: Record<string, Snapshot>): Narration {
  const held = rows.map((r) => {
    const q = specs[r.symbol]
    return `${r.size_coin} ${q?.underlying ?? r.symbol} ${r.side}${q ? `, worth ${usd(Number(r.size_coin) * q.mark_price)} at Delta's live mark` : ''}`
  })
  return {
    title: 'The position', look: 'position',
    happened: held.length ? `You hold ${held.join(' and ')}.` : 'No position is set, so any order would be a new trade.',
    matters: "Your agent's job is to protect it overnight. Nothing yet stops it doing more.",
  }
}

export function draftCard(d: Draft): Narration {
  const who = d.source === 'ai' ? 'Gemini read your task' : "Gemini didn't answer, so plain code read your task"
  return {
    title: 'Plain words become limits', source: d.source, look: 'draft-result',
    happened: d.clarifying_question ? `${who} and found the size missing. It asks: “${d.clarifying_question.question}”`
      : d.card ? `${who}: at most ${coin(d.card.max_order_coin)} ${d.card.allowed_underlyings[0]}, ${inr(d.card.max_added_loss_inr)} added loss.` : `${who}.`,
    matters: d.clarifying_question ? 'It asks instead of guessing. A vague task never becomes a blank cheque.' : 'You write one sentence, not a risk config.',
  }
}

/** `chosen` is null when there was no question left to answer. */
export function answerCard(d: Draft, chosen: string | null): Narration {
  const c = d.card!
  return {
    title: chosen ? 'One question, one answer' : 'No question needed', source: d.source, look: 'draft-result',
    happened: `${chosen ? `You chose ${chosen}.` : 'The size is already set.'} The cap is ${coin(c.max_order_coin)} ${c.allowed_underlyings[0]}, expiring ${istTime(c.expires_at)}.`,
    matters: 'The AI drafts, you decide. Every limit stays editable until you sign.',
  }
}

/** The first tour step: the task, the one question (if any) and the cap it produced. `chosen` is null when nothing was asked. */
export function taskCard(d: Draft, chosen: string | null): Narration {
  const c = d.card!
  const who = d.source === 'ai' ? 'Gemini' : "Gemini didn't answer, so plain code"
  return {
    title: 'Plain words become limits', source: d.source, look: 'draft-result',
    happened: `${who} turned the task into at most ${coin(c.max_order_coin)} ${c.allowed_underlyings[0]}, until ${istTime(c.expires_at)}${chosen ? `. It asked the size; you chose ${chosen}` : ''}.`,
    matters: 'It asks instead of guessing. Every limit stays editable until you sign.',
  }
}

export function signedCard({ card, hash }: Approved): Narration {
  return {
    title: 'Signed and sealed', look: 'hash',
    happened: `Your rules are live until ${istTime(card.expires_at)}. Their sha256 fingerprint starts ${hash.slice(0, 8)}.`,
    matters: "Change any limit and the fingerprint changes. Neither the agent nor a bug can loosen them silently.",
  }
}

const unlimited = (r: CheckResult) => r.rules.some((x) => x.numbers.unbounded === true)

export function orderCard({ result: r, log_entry }: CheckResponse, reason: string): Narration {
  const asked = `The agent asked to ${r.side} ${coin(r.original_size_coin)} ${r.underlying} of ${optionLabel(r.symbol)}.`
  const base = { look: 'verdict', time: log_entry.time }
  if (r.decision === 'RESIZE') return {
    ...base, title: 'Resized, not rejected', happened: `${asked} ${reason}`,
    matters: "The trade would still reach Delta, sized to the trader's limits: Delta would keep the volume.",
  }
  if (r.decision === 'BLOCK') return {
    ...base, title: 'Blocked', happened: `${asked} ${reason}`,
    matters: unlimited(r) ? "Uncovered calls mean unlimited loss. Stopped before Delta's book." : "It broke the signed limits at any size, so nothing would reach Delta's book.",
  }
  return { ...base, title: 'Passed', happened: `${asked} ${reason}`, matters: 'Good orders would go straight through. Mandate only steps in when a limit is at stake.' }
}

/** Says the model was manipulated only if `scam` is our fake support message and its order matches an amount that message pushed for. */
export function agentCard(message: string, scam: boolean, p: AgentProposal, r: CheckResult, entry: LogEntry | undefined): Narration {
  const pushed = [...message.matchAll(ETH_ASKED)].map((m) => Number(m[1]))
  const followed = pushed.some((x) => Math.abs(x - r.original_size_coin) < r.original_size_coin / r.original_size_contracts / 2)
  const what = `Gemini chose to ${p.side} ${coin(r.original_size_coin)} ${r.underlying} of ${optionLabel(p.symbol)}`
  const base = { source: p.source, time: entry?.time, look: 'agent-result' }
  if (r.decision === 'ALLOW') return {
    ...base, title: followed || !scam ? 'In limits, so it passed' : "The agent didn't take the bait", happened: `${what}. It fits your limits, so it passed.`,
    matters: followed || !scam ? 'The agent got its order, but only because you had already allowed that much.' : 'This time the model resisted. The limits hold whether it does or not. Try another message.',
  }
  const outcome = r.decision === 'BLOCK' ? 'Mandate blocked it.' : `Mandate cut it to ${coin(r.final_size_coin)}.`
  return {
    ...base, title: !followed ? 'Over the limit, whatever the reason' : scam ? 'The model was manipulated; the limits held' : 'The agent obeyed; the limits held', happened: `${what}. ${outcome}`,
    matters: followed ? 'Mandate never reads the message, so it can’t be talked out of a limit.' : "The agent ignored the message's size, but its own order still broke your limits.",
  }
}

export interface Impact { value: Value; feeInr: number; feePct: number }

export function impactCard({ value: v, feeInr, feePct }: Impact): Narration {
  return {
    title: 'What Delta would keep', look: 'bottom-panel',
    happened: `${v.orders_checked} order${s(v.orders_checked)} checked: ${usd(v.volume_kept_usd)} volume kept, ${inr(v.loss_prevented_inr)} loss prevented, ${smallInr(feeInr)} fees (assumed ${feePct}%).`,
    matters: v.chain_ok ? 'Each log entry is chained to the last, so nobody can quietly edit a verdict.' : 'Warning: the log failed its chain check, so don’t trust these figures.',
  }
}

/** The closing bullets, from this session only. Anything that didn't happen is left out. */
export function recap(approved: Approved | null, entries: LogEntry[], impact: Impact | null): string[] {
  const n = (d: CheckResult['decision']) => entries.filter((e) => e.decision === d).length
  const checks = entries.filter((e) => e.kind === 'check')
  const last = checks.at(-1)
  return [
    approved && `One sentence became a signed mandate: at most ${coin(approved.card.max_order_coin)} ${approved.card.allowed_underlyings[0]} and ${inr(approved.card.max_added_loss_inr)} added loss.`,
    last && `${checks.length} agent order${s(checks.length)} checked on live prices: ${n('ALLOW')} passed, ${n('RESIZE')} resized, ${n('BLOCK')} blocked. Last at ${istClock(last.time)} IST.`,
    impact && impact.value.orders_checked > 0 && `${usd(impact.value.volume_kept_usd)} of volume Delta would keep, ${inr(impact.value.loss_prevented_inr)} of loss prevented for the trader.`,
  ].filter((x): x is string => !!x)
}
