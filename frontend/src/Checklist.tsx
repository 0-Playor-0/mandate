// "Try this": what to do next when exploring alone. Items tick from what the app has actually done.
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Prose } from './ui'

export interface Task {
  label: string
  done: boolean
  /** data-hint value while this is next; index.css puts the pulsing ring on the matching control. */
  hint: string
}

export function Checklist({ tasks, open, setOpen }: { tasks: Task[]; open: boolean; setOpen: (o: boolean) => void }) {
  const next = tasks.find((t) => !t.done)
  return (
    <section aria-label="Try this" className="flex shrink-0 flex-wrap items-center gap-x-3.5 gap-y-1 border-b px-4 py-1.5 text-xs">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 rounded-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} aria-hidden="true" /> Try this
        <span className="num text-brand">{tasks.filter((t) => t.done).length}/{tasks.length}</span>
      </button>
      {!open ? <span className="text-muted-foreground">{next ? <>Next: <Prose>{next.label}</Prose></> : 'All done'}</span> : (
        <ol className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          {tasks.map((t) => (
            <li key={t.label} aria-current={t === next ? 'step' : undefined} className={cn('flex items-center gap-1', t.done ? 'text-muted-foreground' : t === next ? 'font-medium text-brand' : '')}>
              {t.done ? <Check className="size-3.5 text-pass" aria-label="Done:" /> : <span className={cn('size-2.5 rounded-full border', t === next ? 'border-brand' : 'border-muted-foreground')} />}
              <span><Prose>{t.label}</Prose></span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
