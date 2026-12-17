// Slim bar along the bottom: are live prices and the AI advisor working?
import { cn } from '@/lib/utils'
import type { HealthState } from './Header'
import { Prose } from './ui'

export interface PriceFeed {
  mark: number | null // last ETHUSD mark received
  at: number | null // when it arrived
  failing: boolean // the latest poll failed
  live: boolean // being refreshed now, rather than paused
}

const STALE_MS = 35_000 // two missed polls
const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })

function Feed({ tone, label, value }: { tone: 'ok' | 'warn' | 'bad' | 'idle'; label: string; value: string }) {
  const dot = { ok: 'bg-pass', warn: 'bg-resize', bad: 'bg-block', idle: 'bg-input' }[tone]
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className={cn('size-1.5 shrink-0 rounded-full', dot)} />
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn('truncate', tone === 'warn' && 'text-resize', tone === 'bad' && 'text-block')} title={value}><Prose>{value}</Prose></dd>
    </div>
  )
}

export function StatusBar({ health: { status, health }, feed, now }: { health: HealthState; feed: PriceFeed; now: number }) {
  const stale = feed.at !== null && (feed.failing || (feed.live && now - feed.at > STALE_MS))
  const prices = feed.mark === null
    ? feed.failing ? { tone: 'bad' as const, value: 'Unavailable, retrying' } : { tone: 'idle' as const, value: 'Loading…' }
    : stale ? { tone: 'warn' as const, value: `last price ${hhmm(feed.at!)} (cached)` }
    : { tone: feed.live ? 'ok' as const : 'idle' as const, value: `ETHUSD mark ${feed.mark.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${feed.live ? '' : ` at ${hhmm(feed.at!)}`}` }
  const g = health?.gemini
  const ai = !g ? (status === 'loading' ? { tone: 'idle' as const, value: 'Checking…' } : { tone: 'warn' as const, value: 'Server unreachable, retrying' })
    : !g.configured ? { tone: 'warn' as const, value: 'Off: using templates' }
    : g.cooling_down ? { tone: 'warn' as const, value: 'Busy: using templates' } : { tone: 'ok' as const, value: g.model }
  return (
    <footer className="shrink-0 border-t bg-card px-4 text-xs">
      <dl className="flex min-h-7 flex-wrap items-center gap-x-6 gap-y-1">
        <Feed label="Delta prices" {...prices} />
        <Feed label="AI advisor" {...ai} />
      </dl>
    </footer>
  )
}
