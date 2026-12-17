// The exchange around Mandate: ribbon, top nav, contract strip and the connection bar.
import { ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { countdown } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import type { Approved, Health, Snapshot } from './types'
import { Prose } from './ui'

export type HealthState = { status: 'loading' | 'ready' | 'error'; health: Health | null }

export function Ribbon() {
  return <div role="note" className="shrink-0 bg-brand py-0.5 text-center text-xs font-semibold text-[#18191e]">Concept: Mandate inside Delta Exchange</div>
}

function Pill({ dot, title, children }: { dot: string; title?: string; children: ReactNode }) {
  return <span title={title} className="flex h-8 items-center gap-2 rounded-sm bg-card px-3 text-xs whitespace-nowrap"><span className={cn('size-1.5 rounded-full', dot)} />{children}</span>
}

export function TopNav({ health: { status, health }, approved, onGuide }: { health: HealthState; approved: Approved | null; onGuide: () => void }) {
  const now = useNow()
  const left = approved && countdown(approved.card.expires_at, now)
  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-1.5">
      <span className="font-semibold whitespace-nowrap">Delta Exchange <span className="mx-1 font-normal text-muted-foreground">|</span> INDIA</span>
      {/* Scenery, except the page we are on. */}
      <nav aria-label="Main" className="flex flex-wrap items-center gap-x-6 gap-y-1">
        {['Markets', 'Futures', 'Options'].map((t) => <span key={t} aria-hidden="true">{t}</span>)}
        <span aria-hidden="true" className="flex items-center gap-1">AlgoHub <ChevronDown className="size-3.5" /></span>
        <span aria-current="page" className="flex items-center gap-1.5 border-b-2 border-brand py-1 font-medium text-brand">
          Mandates <span className="rounded-sm bg-block px-1 py-px text-[10px] leading-tight font-semibold text-white">NEW</span>
        </span>
        <button type="button" onClick={onGuide} className="rounded-sm py-1 outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring">Guide</button>
      </nav>
      <div className="flex flex-wrap items-center gap-2 md:ml-auto">
        {status === 'loading' ? <Pill dot="bg-muted-foreground">Checking Delta key…</Pill>
          : !health ? <Pill dot="bg-block">Server unreachable</Pill>
          : <Pill dot={health.key.connected ? 'bg-pass' : 'bg-resize'} title={health.key.reason ?? 'Read-only'}>{health.key.label}</Pill>}
        {!approved ? <Pill dot="bg-muted-foreground"><span className="text-muted-foreground">No mandate signed</span></Pill>
          : left ? <Pill dot="bg-brand" title="Time until the mandate expires">Mandate active <span className="num text-brand">{left}</span></Pill>
          : <Pill dot="bg-block">Mandate expired: exits only</Pill>}
      </div>
    </header>
  )
}

export const price = (x: number | null | undefined) => (x == null ? 'n/a' : `$${x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

export interface PriceFeed { at: number | null; failing: boolean; live: boolean }
const STALE_MS = 35_000 // two missed polls
const hhmm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })

/** Only what our market endpoint returns. It has no 24h change, high or low, so those aren't shown. */
export function ContractStrip({ spec, feed, children }: { spec?: Snapshot; feed: PriceFeed; children: ReactNode }) {
  const now = useNow()
  // Colour the price by its last move, like the exchange does.
  const mark = spec?.mark_price
  const [seen, setSeen] = useState<{ mark?: number; up: boolean }>({ mark, up: true })
  if (mark !== undefined && mark !== seen.mark) setSeen({ mark, up: seen.mark === undefined || mark > seen.mark })
  const late = feed.at !== null && (feed.failing || (feed.live && now - feed.at > STALE_MS))

  const stats: [string, string][] = spec ? [
    ['Index Price', price(spec.spot_price)],
    ['Best Bid', price(spec.quotes.best_bid)],
    ['Best Ask', price(spec.quotes.best_ask)],
    ['OI', spec.oi == null ? 'n/a' : `${Math.round(spec.oi).toLocaleString('en-US')} ETH`],
    ['Funding', spec.funding_rate == null ? 'n/a' : `${spec.funding_rate.toFixed(4)}%`],
    ['Price Band', `${price(spec.price_band.lower)} – ${price(spec.price_band.upper)}`],
  ] : []
  return (
    <div className="flex min-h-13 shrink-0 flex-wrap items-center gap-x-7 gap-y-2 border-b px-4 py-2">
      <h1 className="text-lg font-semibold">ETHUSD</h1>
      {spec ? (
        <div>
          <p className={cn('num text-lg leading-tight font-semibold', seen.up ? 'text-pass' : 'text-block')}>{price(mark)} <span aria-hidden="true">{seen.up ? '↑' : '↓'}</span></p>
          <p className={cn('text-[11px] leading-tight', late ? 'text-resize' : 'text-muted-foreground')}>
            <Prose>{late ? `Price delayed, from ${hhmm(feed.at!)}` : feed.live ? 'Mark price, live' : `Mark price at ${feed.at ? hhmm(feed.at) : '…'}`}</Prose>
          </p>
        </div>
      ) : <span className="text-muted-foreground">{feed.failing ? 'Price unavailable, retrying' : 'Loading price…'}</span>}
      <dl className="flex flex-wrap gap-x-7 gap-y-2">
        {stats.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="num text-xs">{v}</dd></div>)}
      </dl>
      <div className="flex items-center gap-2 md:ml-auto">{children}</div>
    </div>
  )
}

export function ConnectionBar({ health: { status, health }, shock, usdInr }: { health: HealthState; shock: number; usdInr: number }) {
  const ok = !!health?.delta.reachable
  const g = health?.gemini
  return (
    <footer className="flex min-h-7 shrink-0 flex-wrap items-center gap-x-6 gap-y-1 border-t px-4 text-xs text-muted-foreground">
      <span className="flex items-center gap-2"><span className={cn('size-1.5 rounded-full', ok ? 'bg-pass' : status === 'loading' ? 'bg-muted-foreground' : 'bg-block')} />
        {ok ? 'Connected' : status === 'loading' ? 'Connecting…' : 'Not connected, retrying'}</span>
      {g && <span>AI: <Prose>{!g.configured ? 'off, using templates' : g.cooling_down ? 'busy, using templates' : g.model}</Prose></span>}
      <span className="md:ml-auto"><Prose>{`Loss is measured in a ±${shock}% price move, at ₹${usdInr} per $ (assumed)`}</Prose></span>
    </footer>
  )
}
