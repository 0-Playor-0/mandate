// Right column: the hash-chained decision ledger and the morning brief.
import { Newspaper } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import AnimatedList, { type AnimatedListEntry } from '@/components/react-bits/AnimatedList'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { istClock } from '@/lib/format'
import { api, coin, inr } from './api'
import type { LogEntry, Source } from './types'
import { DemoButton } from './useDemo'
import { DecisionBadge, Empty, ErrorNote, Loading, Panel, Prose, SourceTag } from './ui'

export type LogState = { status: 'loading' | 'ready' | 'error'; entries: LogEntry[]; chain_ok: boolean; error?: string }
type Explanation = { text: string; source: Source }

const LIST_STYLE = {
  '--al-tile': 'var(--bg)', '--al-tile-edge': 'var(--line)', '--al-tile-highlight': 'transparent', '--al-tile-shadow': 'none',
  '--al-ink': 'var(--text)', '--al-muted': 'var(--muted-text)', '--al-thumb': 'var(--input)',
} as React.CSSProperties

/** Stress loss after this order, compared with when the mandate was signed. */
function RiskChange({ inr: x }: { inr: number }) {
  if (Math.abs(x) < 0.5) return <>risk unchanged</>
  return <span className={x < 0 ? 'text-pass' : 'text-block'}>risk {x < 0 ? '↓' : '↑'} <span className="num">{inr(Math.abs(x))}</span></span>
}

const GENESIS = '0'.repeat(64) // the first entry has nothing before it

function Row({ e }: { e: LogEntry }) {
  const check = e.kind === 'check'
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      {/* Rows mount once, when they arrive, so this fades out once. */}
      <motion.span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[inherit] bg-brand/25" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 1.4, ease: 'easeOut' }} />
      {/* Newest first, so the entry this one is chained to sits just below. */}
      {e.prev_hash !== GENESIS && <span aria-hidden="true" className="absolute top-full left-6 h-2.5 w-px bg-brand" />}
      <div className="flex items-center gap-2">
        {check ? <DecisionBadge decision={e.decision!} /> : <Badge variant="outline" className="border-brand-2/40 text-brand-2">FILLED</Badge>}
        <span className="num text-xs text-muted-foreground">#{e.seq} {istClock(e.time)}</span>
        <span className="num ml-auto text-xs text-muted-foreground" title="Previous entry's hash → this entry's hash"><span className="font-sans">prev</span> {e.prev_hash.slice(0, 4)} → <span className="text-brand-2">{e.hash.slice(0, 4)}</span></span>
      </div>
      <p className="truncate text-sm">
        <Prose>{check
          ? `${e.side} ${coin(e.asked_coin!)} ${e.underlying} → sent ${coin(e.sent_coin!)}`
          : `${e.side} ${coin(e.coin!)} ${e.symbol} (order #${e.fill_of})`}</Prose>
      </p>
      <p className="truncate text-xs text-muted-foreground">
        {check ? <>{e.symbol}{e.reduce_only ? ', reduce-only' : ''} · {e.decision === 'BLOCK' ? 'nothing sent' : <RiskChange inr={e.added_loss_inr!} />}</> : 'position updated'}
      </p>
    </div>
  )
}

function EntryDialog({ entry, explanation, onClose }: { entry: LogEntry | null; explanation?: Explanation; onClose: () => void }) {
  return (
    <Dialog open={!!entry} onOpenChange={(open) => !open && onClose()}>
      {entry && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ledger entry <span className="num">#{entry.seq}</span></DialogTitle>
            <DialogDescription>Each entry stores the previous entry's hash, so an edit anywhere breaks the chain.</DialogDescription>
          </DialogHeader>
          {explanation && <p><Prose>{explanation.text}</Prose> <SourceTag source={explanation.source} /></p>}
          <dl className="flex min-w-0 flex-col gap-3">
            <div><dt className="text-xs text-muted-foreground">This entry</dt><dd className="num break-all">{entry.hash}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Previous entry</dt><dd className="num break-all text-muted-foreground">{entry.prev_hash}</dd></div>
          </dl>
        </DialogContent>
      )}
    </Dialog>
  )
}

function Brief({ version }: { version: number }) {
  const [open, setOpen] = useState(false)
  const [brief, setBrief] = useState<Explanation | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => setBrief(null), [version])

  function run() {
    setError(null)
    api<Explanation>('/api/brief', 'POST').then(setBrief).catch((e) => setError((e as Error).message))
  }

  return (
    <>
      <Button variant="secondary" className="w-full" onClick={() => { setOpen(true); if (!brief) run() }}><Newspaper aria-hidden="true" /> Morning brief</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">Morning brief {brief && <SourceTag source={brief.source} />}</DialogTitle>
            <DialogDescription>What your agent tried, from this session's ledger.</DialogDescription>
          </DialogHeader>
          {error ? <ErrorNote onRetry={run}>{error}</ErrorNote>
            : brief ? <p className="text-base leading-relaxed"><Prose>{brief.text}</Prose></p>
            : <p role="status" className="text-muted-foreground">Writing the brief…</p>}
        </DialogContent>
      </Dialog>
    </>
  )
}

export default function Ledger({ log, explanations, version, onRetry, onDemo, demoDisabled }: { log: LogState; explanations: Record<number, Explanation>; version: number; onRetry: () => void; onDemo: () => void; demoDisabled: boolean }) {
  const [selected, setSelected] = useState<LogEntry | null>(null)
  const items = useMemo<AnimatedListEntry[]>(() => [...log.entries].reverse().map((e) => ({ id: e.hash, title: e.symbol })), [log.entries])
  const byHash = useMemo(() => new Map(log.entries.map((e) => [e.hash, e])), [log.entries])
  const count = log.entries.length

  return (
    <Panel title="Ledger" className="lg:min-h-0" aside={count > 0 && (
      <span className={`text-xs font-medium ${log.chain_ok ? 'text-pass' : 'text-block'}`}>{log.chain_ok ? 'Hash chain verified' : 'Hash chain broken'}</span>
    )}>
      {/* Above the list, so the explanation toast (bottom right) never covers it. */}
      <div className="border-b p-2.25"><Brief version={version} /></div>
      {log.status === 'error' && <div className="p-3 pb-0"><ErrorNote onRetry={onRetry}>Ledger not loaded: {log.error}</ErrorNote></div>}
      <div className={`relative min-h-0 flex-1 ${count ? 'max-lg:h-[26rem] max-lg:flex-none' : ''}`}>
        {log.status === 'loading' ? <Loading label="Starting a clean session…" />
          : !count ? log.status === 'ready' && (
            <div className="flex flex-col items-center pb-6">
              <Empty title="No orders yet">Every order your agent sends is recorded here with its decision and hash.</Empty>
              <DemoButton onClick={onDemo} disabled={demoDisabled} />
            </div>
          )
          : (
            <div className="absolute inset-0">
              <AnimatedList
                className="h-full" width="100%" maxHeight="100%" frame={false} radius={8} gap={10} animation="slide" animateOnce selectOnHover={false}
                showGradients={false} accentColor="#8B7CFF" style={LIST_STYLE} items={items}
                renderItem={(item) => {
                  const e = byHash.get(String((item as AnimatedListEntry).id))
                  return e ? <Row e={e} /> : null
                }}
                onItemSelect={(item) => setSelected(byHash.get(String((item as AnimatedListEntry).id)) ?? null)}
              />
            </div>
          )}
      </div>
      <EntryDialog entry={selected} explanation={selected ? explanations[selected.seq] : undefined} onClose={() => setSelected(null)} />
    </Panel>
  )
}
