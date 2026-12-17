// The one-line verdict a trader reads first, and the rule behind it. Numbers come only from the result and the card.
import { coin, inr } from './api.ts'
import type { Card, CheckResult } from './types.ts'

const RULE_NAME: Record<string, string> = { R0: 'reduce-only exit', R1: 'expiry', R2: 'coin', R3: 'hedge only', R4: 'size cap', R5: 'loss budget' }

/** The rule that set the outcome. A resize can fail several rules as asked; the one that counts stops one more contract. */
export function decidingRule(r: CheckResult, sizeCap: number): string {
  const failed = (id: string) => r.rules.find((x) => x.id === id && x.pass === false)
  const name = (id: string) => `${id} ${RULE_NAME[id] ?? ''}`.trim()
  if (r.decision === 'ALLOW') return r.rules.some((x) => x.id === 'R0' && x.pass) ? name('R0') : 'all rules pass'
  if (r.decision === 'BLOCK') {
    if (failed('R5')?.numbers.unbounded === true) return 'R5 no loss ceiling'
    const first = r.rules.find((x) => x.pass === false)
    return first ? name(first.id) : 'blocked'
  }
  const next = r.final_size_contracts + 1, contract = r.original_size_coin / r.original_size_contracts
  if (failed('R4') && r.used_coin_after + contract > sizeCap * (1 + 1e-9)) return name('R4')
  const r3 = failed('R3')
  if (r3) {
    const before = Number(r3.numbers.net_before), after = Number(r3.numbers.net_after)
    const net = before + ((after - before) * next) / r.original_size_contracts
    if (!failed('R5') || before * net < -1e-9 || Math.abs(net) > Math.abs(before) + 1e-9) return name('R3')
  }
  return failed('R5') ? name('R5') : name('R0') // only an oversized exit is resized without a failed rule
}

export interface VerdictFacts {
  status: 'PASS' | 'RESIZE' | 'BLOCK'
  final: number
  rule: string // "R4"; empty when every rule passes
  underlying: string
  card: Card
  unlimited: boolean
  /** Plain-English R3 reason, when there is one. */
  flip?: string
}

export function verdictLine({ status, final, rule, underlying: und, card, unlimited, flip }: VerdictFacts): string {
  const cap = `${coin(card.max_order_coin)} ${und} cap`, budget = `${inr(card.max_added_loss_inr)} loss budget`
  if (status === 'PASS') return rule === 'R0' ? 'Passed: exits always go through.' : 'Passed: inside every limit.'
  if (status === 'RESIZE') {
    const why = { R0: 'that is all you hold', R3: 'any more would add exposure, not hedge it', R4: `would exceed the ${cap}`, R5: `would exceed the ${budget}` }[rule] ?? 'the rest broke a limit'
    return `Cut to ${final} contract${final === 1 ? '' : 's'}: ${why}.`
  }
  if (unlimited) return 'Blocked: uncovered calls, unlimited loss.'
  const why = {
    R0: 'nothing here to reduce', R1: 'the mandate has expired', R2: `${und} isn't on this mandate`, R3: flip ?? 'would add exposure, not hedge it',
    R4: `the ${cap} is used up`, R5: `would exceed the ${budget}`,
  }[rule] ?? 'breaks a signed limit'
  return `Blocked: ${why}.`
}

/** Net exposure flipping side, or growing, in the engine's own numbers. */
function flipOf(r: CheckResult): string | undefined {
  const n = r.rules.find((x) => x.id === 'R3' && x.pass === false)?.numbers
  const before = Number(n?.net_before), after = Number(n?.net_after)
  if (!n || !(before * after < 0)) return undefined
  const side = (x: number) => `${x > 0 ? 'long' : 'short'} ${coin(Math.abs(x))}`
  return `would flip you from ${side(before)} to ${side(after)} ${r.underlying}`
}

export function resultLine(r: CheckResult, card: Card): string {
  return verdictLine({
    status: r.decision === 'ALLOW' ? 'PASS' : r.decision, final: r.final_size_contracts, rule: /^R\d/.exec(decidingRule(r, card.max_order_coin))?.[0] ?? '',
    underlying: r.underlying, card, unlimited: r.rules.some((x) => x.numbers.unbounded === true), flip: flipOf(r),
  })
}
