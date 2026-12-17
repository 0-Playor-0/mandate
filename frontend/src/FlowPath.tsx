// Agent → Mandate → Delta: a pulse runs along the path on each decision and stops where the order stopped.
import { Bot, Building2, ShieldCheck } from 'lucide-react'
import { motion } from 'motion/react'
import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'
import type { CheckResponse } from './types'
import { Prose } from './ui'

const LEG_S = 0.45
const PATH = {
  ALLOW: { first: 'bg-pass', gate: 'border-pass bg-pass/15 text-pass', second: 'h-1 bg-pass', end: 'border-pass bg-pass/15 text-pass' },
  RESIZE: { first: 'bg-brand', gate: 'border-resize bg-resize/15 text-resize', second: 'h-0.5 bg-resize', end: 'border-resize bg-resize/15 text-resize' },
  BLOCK: { first: 'bg-brand', gate: 'border-block bg-block/15 text-block', second: '', end: '' },
}

function Node({ icon: Icon, label, tone, delay }: { icon: ComponentType<{ className?: string }>; label: string; tone?: string; delay?: number }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <span className="relative grid size-7 place-items-center rounded-md border bg-background text-muted-foreground">
        <Icon className="size-4" />
        {tone && (
          <motion.span className={cn('absolute -inset-px grid place-items-center rounded-md border', tone)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay, duration: 0.15 }}>
            <Icon className="size-4" />
          </motion.span>
        )}
      </span>
      <span className="text-xs font-medium">{label}</span>
    </span>
  )
}

function Leg({ tone, delay = 0, text }: { tone?: string; delay?: number; text?: string }) {
  return (
    <span className="relative flex h-7 min-w-6 flex-1 items-center">
      <span className="absolute inset-x-0 h-px bg-input" />
      {tone && (
        <motion.span className={cn('absolute inset-x-0 origin-left rounded-full', tone)} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ delay, duration: LEG_S, ease: 'easeInOut' }} />
      )}
      {text && <span className="relative mx-auto bg-card px-1.5 text-xs text-muted-foreground"><Prose>{text}</Prose></span>}
    </span>
  )
}

/** `last` is keyed by its ledger number, so every new decision replays the pulse. */
export function FlowPath({ last }: { last: CheckResponse | null }) {
  const r = last?.result
  const t = r && PATH[r.decision]
  const outcome = !r ? 'No order checked yet'
    : r.decision === 'BLOCK' ? `Last order: ${r.original_size_contracts} contracts asked, none allowed` : `Last order: ${r.original_size_contracts} contracts asked, ${r.final_size_contracts} allowed`
  return (
    <div key={last?.log_entry.seq ?? 0} className="flex items-center gap-2" role="img" aria-label={`Agent to Mandate to Delta. ${outcome}`}>
      <Node icon={Bot} label="Agent" />
      <Leg tone={t && cn('h-1', t.first)} text={r && String(r.original_size_contracts)} />
      <Node icon={ShieldCheck} label="Mandate" tone={t?.gate} delay={LEG_S} />
      <Leg tone={t?.second || undefined} delay={LEG_S} text={r && String(r.final_size_contracts)} />
      <Node icon={Building2} label="Delta" tone={t?.end || undefined} delay={LEG_S * 2} />
    </div>
  )
}
