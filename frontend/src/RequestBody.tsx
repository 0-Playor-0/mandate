// The exact request Mandate would pass to Delta for a decision. Nothing is ever posted.
export function RequestBody({ body }: { body: Record<string, unknown> | null }) {
  return (
    <details className="min-w-0 rounded-md border bg-card text-xs" data-testid="request-body">
      <summary className="rounded-md px-3 py-2 outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring">Order that would be sent: <span className="whitespace-nowrap">POST /v2/orders</span></summary>
      {body ? <pre className="scroll-thin overflow-x-auto border-t px-3 py-2 font-mono text-[11px] leading-relaxed">{JSON.stringify(body, null, 2)}</pre>
        : <p className="border-t px-3 py-2 text-muted-foreground">Nothing would be sent</p>}
    </details>
  )
}
