export const usd = (x: number) => `$${Math.round(x).toLocaleString('en-US')}`

/** Rupees, with paise while the amount is small enough for them to matter. */
export const smallInr = (x: number) => `₹${x.toLocaleString('en-IN', { maximumFractionDigits: x < 100 ? 2 : 0 })}`

export const istClock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })

export const istTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short', hour12: false }) + ' IST'

export function countdown(until: string, now: number): string | null {
  const ms = new Date(until).getTime() - now
  if (!(ms > 0)) return null
  const s = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`
}

export function optionLabel(symbol: string): string {
  // C-ETH-1450-181226 → "ETH 1450 call · 18 Dec"
  const [k, und, strike, d] = symbol.split('-')
  if (!d) return symbol
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${und} ${strike} ${k === 'C' ? 'call' : 'put'} · ${Number(d.slice(0, 2))} ${months[Number(d.slice(2, 4)) - 1]}`
}
