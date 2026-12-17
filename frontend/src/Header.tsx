import { RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { countdown } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { Count } from './OpsView'
import type { Approved, Health, Value } from './types'
import { Logo } from './ui'
import { DemoButton, type DemoLaunch } from './useDemo'

export type HealthState = { status: 'loading' | 'ready' | 'error'; health: Health | null }

function KeyBadge({ health: { status, health } }: { health: HealthState }) {
  if (status === 'loading') return <Badge variant="outline" className="h-7 text-muted-foreground">Checking Delta key…</Badge>
  if (!health) return <Badge variant="outline" className="h-7 border-block/40 text-block">Server unreachable</Badge>
  const ok = health.key.connected
  return (
    <Badge variant="outline" className="h-7" title={health.key.reason ?? `${health.key.label} (read-only)`}>
      <span className={`size-1.5 rounded-full ${ok ? 'bg-pass' : 'bg-resize'}`} />
      {/* Narrow headers show a short label to leave room for the session numbers. */}
      <span aria-hidden="true" className="hidden lg:max-[90rem]:inline">Key</span>
      <span className="lg:max-[90rem]:sr-only">{health.key.label}</span>
    </Badge>
  )
}

function MandateBadge({ approved }: { approved: Approved | null }) {
  const now = useNow()
  if (!approved) return <Badge variant="outline" className="h-7 text-muted-foreground">No mandate signed</Badge>
  const left = countdown(approved.card.expires_at, now)
  if (!left) return <Badge variant="outline" className="h-7 border-block/40 bg-block/10 text-block">Mandate expired: exits only</Badge>
  return (
    <Badge variant="outline" className="h-7 gap-2 border-brand/50 bg-brand/10" title="Time until the mandate expires">
      <span className="text-brand">Mandate active</span>
      <span className="num">{left}</span>
    </Badge>
  )
}

/** What the mandate has done this session; opens the ops tab, where the same numbers are explained. */
function ValueChip({ value, demo, onOpen }: { value: Value | null; demo: DemoLaunch; onOpen: () => void }) {
  if (!value?.orders_checked) return <DemoButton demo={demo} size="sm" className="text-xs" />
  return (
    <button type="button" onClick={onOpen} title="Open Delta ops view"
            className="flex h-7 items-center gap-1.5 rounded-md border border-pass/40 bg-pass/10 px-2.5 text-xs whitespace-nowrap text-muted-foreground outline-none hover:bg-pass/20 focus-visible:ring-2 focus-visible:ring-ring">
      <span><b className="num font-semibold text-pass"><Count to={Math.round(value.loss_prevented_inr)} prefix="₹" indian /></b> loss prevented</span>
      <span aria-hidden="true">·</span>
      <span><b className="num font-semibold text-foreground"><Count to={Math.round(value.volume_kept_usd)} prefix="$" /></b> volume kept</span>
      <span aria-hidden="true">·</span>
      <span><b className="num font-semibold text-foreground"><Count to={value.orders_checked} /></b> checked</span>
    </button>
  )
}

export function Header({ health, approved, value, demo, onOpenOps, onReset, resetting }: { health: HealthState; approved: Approved | null; value: Value | null; demo: DemoLaunch; onOpenOps: () => void; onReset: () => void; resetting: boolean }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-card px-4 py-2.5 lg:h-15 lg:flex-nowrap">
      <Logo />
      <TabsList className="max-sm:h-auto max-sm:flex-wrap lg:shrink-0">
        <TabsTrigger value="trade" className="px-2.5">Trading desk</TabsTrigger>
        <TabsTrigger value="ops" className="px-2.5">Delta ops view</TabsTrigger>
        <TabsTrigger value="inside-delta" className="px-2.5">Inside Delta (concept)</TabsTrigger>
      </TabsList>
      <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
        <ValueChip value={value} demo={demo} onOpen={onOpenOps} />
        <KeyBadge health={health} />
        <MandateBadge approved={approved} />
        <Button variant="ghost" size="sm" onClick={onReset} disabled={resetting} title="Clear the position, mandate and ledger">
          <RotateCcw aria-hidden="true" /> {resetting ? 'Resetting…' : 'Reset'}
        </Button>
      </div>
    </header>
  )
}
