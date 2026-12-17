// Left column: the four steps, the stress scenario every check uses, and live feed status.
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { HealthState } from './Header'
import type { Scenario } from './types'
import { Prose } from './ui'

export type Step = 1 | 2 | 3 | 4
export interface StepInfo { n: Step; title: string; note: string; done: boolean; enabled: boolean }

export function Stepper({ steps, current, onSelect }: { steps: StepInfo[]; current: Step; onSelect: (s: Step) => void }) {
  return (
    <nav aria-label="Mandate steps">
      <ol className="grid grid-cols-2 gap-1 lg:grid-cols-1">
        {steps.map((s) => (
          <li key={s.n}>
            <button
              type="button"
              disabled={!s.enabled}
              aria-current={s.n === current ? 'step' : undefined}
              onClick={() => onSelect(s.n)}
              className={cn(
                'flex w-full items-start gap-3 rounded-lg px-2.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand',
                s.n === current ? 'bg-brand/12' : s.enabled && 'hover:bg-accent/60',
                !s.enabled && 'cursor-not-allowed',
              )}
            >
              <span
                className={cn(
                  'num mt-px grid size-6 shrink-0 place-items-center rounded-full border text-xs',
                  s.n === current ? 'border-brand bg-brand text-background' : s.done ? 'border-brand text-brand' : 'border-input text-muted-foreground',
                )}
              >
                {s.done && s.n !== current ? <Check className="size-3.5" aria-label="done" /> : s.n}
              </span>
              <span className="min-w-0">
                <span className={cn('block font-medium', !s.enabled && !s.done && 'text-muted-foreground')}>{s.title}</span>
                <span className="block text-xs text-muted-foreground"><Prose>{s.note}</Prose></span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

export function ScenarioControls({ scenario, setScenario }: { scenario: Scenario; setScenario: (s: Scenario) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <h2 className="font-semibold">Stress scenario</h2>
      <label className="flex flex-col gap-1.5">
        <span className="flex justify-between text-xs text-muted-foreground">
          Price shock <span className="num text-foreground">±{scenario.shock_pct}%</span>
        </span>
        <input type="range" min={1} max={50} value={scenario.shock_pct} className="w-full accent-brand"
               onChange={(e) => setScenario({ ...scenario, shock_pct: Number(e.target.value) })} />
      </label>
      <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        USD→INR (assumed)
        <input inputMode="decimal" className="control num h-8 w-20 text-right" value={scenario.usd_inr || ''} aria-invalid={!(scenario.usd_inr > 0)}
               onChange={(e) => setScenario({ ...scenario, usd_inr: Number(e.target.value) || 0 })} />
      </label>
    </div>
  )
}

function Feed({ tone, label, value }: { tone: 'ok' | 'warn' | 'bad' | 'idle'; label: string; value: string }) {
  const dot = { ok: 'bg-pass', warn: 'bg-resize', bad: 'bg-block', idle: 'bg-input' }[tone]
  return (
    <div className="flex items-start gap-2">
      <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', dot)} />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="truncate text-xs" title={value}><Prose>{value}</Prose></dd>
      </div>
    </div>
  )
}

export function FeedStatus({ health: { status, health } }: { health: HealthState }) {
  if (!health) {
    return (
      <dl className="flex flex-col gap-2">
        <Feed tone={status === 'loading' ? 'idle' : 'bad'} label="Live feeds" value={status === 'loading' ? 'Checking…' : 'Server unreachable, retrying'} />
      </dl>
    )
  }
  const g = health.gemini
  return (
    <dl className="flex flex-col gap-2">
      <Feed tone={health.delta.reachable ? 'ok' : 'bad'} label="Delta prices" value={health.delta.reachable ? health.delta.detail : 'Unreachable'} />
      <Feed tone={g.configured && !g.cooling_down ? 'ok' : 'warn'} label="AI advisor"
            value={!g.configured ? 'Off: using templates' : g.cooling_down ? 'Busy: using templates' : g.model} />
    </dl>
  )
}
