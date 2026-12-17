// Shown once a mandate's size cap is spent, so exploring never ends in a wall of blocked orders.
import { Button } from '@/components/ui/button'

export function CapUsedUp({ onEdit, onReset }: { onEdit: () => void; onReset: () => void }) {
  return (
    <div role="status" className="flex flex-col gap-2 rounded-md border border-brand/50 bg-brand/10 px-3 py-2.5">
      <p>Size cap used up — Edit mandate to sign a fresh cap, or Reset.</p>
      <div className="flex gap-2">
        <Button type="button" size="xs" onClick={onEdit}>Edit mandate</Button>
        <Button type="button" size="xs" variant="secondary" onClick={onReset}>Reset</Button>
      </div>
    </div>
  )
}
