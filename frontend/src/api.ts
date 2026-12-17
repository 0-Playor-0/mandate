// Thin fetch wrapper. Every call carries this browser's session id so judges don't share state.

const SID_KEY = 'mandate-session'

function newId(): string {
  // crypto.randomUUID needs a secure context; plain-HTTP hosts don't have one.
  const rand = () => Math.random().toString(36).slice(2, 10)
  return `s-${Date.now().toString(36)}-${rand()}${rand()}`
}

let memoryId: string | null = null

export function sessionId(): string {
  try {
    let id = localStorage.getItem(SID_KEY)
    if (!id) {
      id = newId()
      localStorage.setItem(SID_KEY, id)
    }
    return id
  } catch {
    memoryId ??= newId()
    return memoryId
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      'X-Mandate-Session': sessionId(),
      'ngrok-skip-browser-warning': '1', // without it, free ngrok links can answer with a warning page instead of JSON
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    // non-JSON error page
  }
  if (!res.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail
    throw new Error(typeof detail === 'string' ? detail : `${res.status} ${res.statusText}`)
  }
  return data as T
}

export const inr = (x: number) => `${x < -0.5 ? '−' : ''}₹${Math.abs(Math.round(x)).toLocaleString('en-IN')}`
export const coin = (x: number) => String(Number(x.toFixed(6)))
export const signed = (x: number) => (x > 0 ? '+' : '') + coin(x)
