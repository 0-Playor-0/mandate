import { RotateCcw } from 'lucide-react'
import ShinyText from '@/components/react-bits/ShinyText'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { countdown } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import type { Approved, Health } from './types'
import { Logo } from './ui'

export type HealthState = { status: 'loading' | 'ready' | 'error'; health: Health | null }

function KeyBadge({ health: { status, health } }: { health: HealthState }) {
  if (status === 'loading') return <Badge variant="outline" className="h-7 text-muted-foreground">Checking Delta key…</Badge>
  if (!health) return <Badge variant="outline" className="h-7 border-block/40 text-block">Server unreachable</Badge>
  const ok = health.key.connected
  return (
    <Badge variant="outline" className="h-7" title={health.key.reason ?? 'Read-only key'}>
      <span className={`size-1.5 rounded-full ${ok ? 'bg-pass' : 'bg-resize'}`} />
      {health.key.label}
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
      <ShinyText text="Mandate active" color="#8B7CFF" shineColor="#E5E7EB" speed={3} />
      <span className="num">{left}</span>
    </Badge>
  )
}

export function Header({ health, approved, onReset, resetting }: { health: HealthState; approved: Approved | null; onReset: () => void; resetting: boolean }) {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b bg-card px-4 py-2.5 lg:h-15 lg:flex-nowrap">
      <Logo />
      <TabsList className="max-sm:h-auto max-sm:flex-wrap">
        <TabsTrigger value="trade" className="px-3">Trading desk</TabsTrigger>
        <TabsTrigger value="ops" className="px-3">Delta ops view</TabsTrigger>
        <TabsTrigger value="inside-delta" className="px-3">Inside Delta (concept)</TabsTrigger>
      </TabsList>
      <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
        <KeyBadge health={health} />
        <MandateBadge approved={approved} />
        <Button variant="ghost" size="sm" onClick={onReset} disabled={resetting} title="Clear the position, mandate and ledger">
          <RotateCcw aria-hidden="true" /> {resetting ? 'Resetting…' : 'Reset'}
        </Button>
      </div>
    </header>
  )
}
