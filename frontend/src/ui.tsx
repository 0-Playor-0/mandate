// Small shared pieces used across panels.
import type { ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { optionLabel } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Chain, Source } from './types'

export function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <svg viewBox="0 0 32 32" fill="none" className="size-8" aria-hidden="true">
        <defs>
          <linearGradient id="mandate-mark" x1="4" y1="5" x2="28" y2="27" gradientUnits="userSpaceOnUse">
            <stop stopColor="var(--brand)" />
            <stop offset="1" stopColor="var(--brand-2)" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="8" fill="var(--panel)" stroke="var(--line)" />
        <path d="M7 24V9l7.5 9L25 7v17" stroke="url(#mandate-mark)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="text-lg font-semibold tracking-tight">Mandate</span>
    </span>
  )
}

/** Engine / AI prose with its numbers set in the mono face. */
export function Prose({ children }: { children: string }) {
  return (
    <>
      {children.split(/([+−-]?[₹$±]?\d(?:[\d,.:]*\d)?%?)/).map((part, i) =>
        i % 2 ? <span key={i} className="num">{part}</span> : part,
      )}
    </>
  )
}

export function Panel({ title, aside, className, children }: { title: ReactNode; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn('flex min-w-0 flex-col rounded-lg border bg-card', className)}>
      <div className="flex min-h-10 items-center justify-between gap-3 border-b px-3 py-1.5">
        <h2 className="font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function StepHeading({ title, tagline, children }: { title: string; tagline?: string; children: ReactNode }) {
  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight text-balance">{title}</h1>
      {tagline && <p className="mt-1 font-medium text-brand">{tagline}</p>}
      <p className="mt-1 max-w-prose text-muted-foreground">{children}</p>
    </div>
  )
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

export function SourceTag({ source }: { source: Source }) {
  return (
    <Badge
      variant="outline"
      className={source === 'ai' ? 'border-brand/50 text-brand' : 'text-muted-foreground'}
      title={source === 'ai' ? 'Written by Gemini, checked by code' : 'Gemini unavailable or rejected: written by plain code'}
    >
      {source}
    </Badge>
  )
}

const DECISION = {
  ALLOW: { label: 'PASS', cls: 'border-pass/40 bg-pass/10 text-pass' },
  RESIZE: { label: 'RESIZE', cls: 'border-resize/40 bg-resize/10 text-resize' },
  BLOCK: { label: 'BLOCK', cls: 'border-block/40 bg-block/10 text-block' },
} as const

export function DecisionBadge({ decision }: { decision: keyof typeof DECISION }) {
  return <Badge variant="outline" className={cn('font-semibold', DECISION[decision].cls)}>{DECISION[decision].label}</Badge>
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <p className="max-w-[42ch] text-muted-foreground">{children}</p>}
    </div>
  )
}

export function ErrorNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-block/40 bg-block/10 px-3 py-2">
      <span className="min-w-0 break-words">{children}</span>
      {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

/** Static placeholder bars: loading states don't animate. */
export function Loading({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" className="flex flex-col gap-2.5 p-4">
      <span className="text-muted-foreground">{label}</span>
      {Array.from({ length: rows }, (_, i) => <span key={i} className="h-9 rounded-md bg-muted/60" />)}
    </div>
  )
}

const PERPS = ['ETHUSD', 'BTCUSD']

export type ChainState = { status: 'loading' | 'ready' | 'error'; chain: Chain | null }

export function SymbolSelect({ value, onChange, chain: { status, chain }, label }: { value: string; onChange: (s: string) => void; chain: ChainState; label?: string }) {
  return (
    <select aria-label={label} className="control" value={value} onChange={(e) => onChange(e.target.value)}>
      <optgroup label="Perpetuals">
        {PERPS.map((s) => <option key={s} value={s}>{s}</option>)}
      </optgroup>
      {status === 'loading' && <option disabled>Loading options…</option>}
      {status === 'error' && <option disabled>Options unavailable right now</option>}
      {chain?.expiries.map((e) => (
        <optgroup key={e.expiry} label={`${chain.underlying} options · ${new Date(e.expiry).toUTCString().slice(5, 16)}`}>
          {e.options.map((o) => <option key={o.symbol} value={o.symbol}>{optionLabel(o.symbol)}</option>)}
        </optgroup>
      ))}
      {!PERPS.includes(value) && !chain?.expiries.some((e) => e.options.some((o) => o.symbol === value)) && (
        <option value={value}>{optionLabel(value)}</option>
      )}
    </select>
  )
}
