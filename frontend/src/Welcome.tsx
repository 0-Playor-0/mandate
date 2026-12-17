// The two bookends of a first visit: what this is, and what the tour just showed.
import { Play } from 'lucide-react'
import { useRef, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Prose } from './ui'

const MCP_DOCS = 'https://mcpservers.org/servers/delta-exchange/delta-exchange-mcp'

export function Welcome({ open, onClose, onTour, canTour }: { open: boolean; onClose: () => void; onTour: () => void; canTour: boolean }) {
  const primary = useRef<HTMLButtonElement>(null)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-5 p-7 sm:max-w-xl" onOpenAutoFocus={(e) => { e.preventDefault(); primary.current?.focus() }}>
        <DialogTitle className="pr-6 text-xl leading-snug text-balance"><span className="text-brand">Mandate</span> — your trading rules, enforced on every order your AI agent sends.</DialogTitle>
        <DialogDescription asChild>
          <div className="flex flex-col gap-3 text-sm leading-relaxed text-foreground">
            <p><a href={MCP_DOCS} target="_blank" rel="noreferrer" className="underline decoration-brand underline-offset-4">Delta's official MCP docs</a> warn a Trading key lets an agent place real orders with no size cap and no confirmation.</p>
            <p>Mandate turns a plain-words task into signed, time-limited limits.</p>
            <p>Every agent order is checked on Delta's live prices: <b className="text-pass">passed</b>, <b className="text-resize">resized to fit</b>, or <b className="text-block">blocked</b>.</p>
          </div>
        </DialogDescription>
        <div className="flex flex-wrap gap-2">
          <Button ref={primary} size="lg" disabled={!canTour} onClick={onTour}><Play aria-hidden="true" className="fill-current" /> Guided tour (2 min)</Button>
          <Button size="lg" variant="secondary" onClick={onClose}>Explore on my own</Button>
        </div>
        <p className="flex items-center gap-2 border-t pt-4 text-xs text-muted-foreground"><span className="size-1.5 rounded-full bg-pass" /> Live: Delta prices · Gemini AI · nothing pre-recorded</p>
      </DialogContent>
    </Dialog>
  )
}

export function EndCard({ open, points, onClose, notice }: { open: boolean; points: string[]; onClose: () => void; notice?: ReactNode }) {
  const primary = useRef<HTMLButtonElement>(null)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="gap-5 p-7 sm:max-w-xl" onOpenAutoFocus={(e) => { e.preventDefault(); primary.current?.focus() }}>
        <DialogTitle className="text-xl">What you just saw</DialogTitle>
        <DialogDescription asChild>
          <ul className="flex list-disc flex-col gap-2.5 pl-5 text-sm leading-relaxed text-foreground marker:text-brand">
            {points.length ? points.map((p) => <li key={p}><Prose>{p}</Prose></li>) : <li>No step was completed, so there are no results to show.</li>}
          </ul>
        </DialogDescription>
        <p className="rounded-md border border-brand/50 bg-brand/10 px-4 py-3 text-sm">Ships as a third API-key permission: <b className="text-brand">Trading under a mandate</b>.</p>
        {notice}
        <Button ref={primary} size="lg" className="justify-self-start" onClick={onClose}>Now try it yourself</Button>
      </DialogContent>
    </Dialog>
  )
}
