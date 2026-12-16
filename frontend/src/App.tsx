import { useEffect, useState } from 'react'

type Hello = { app: string; message: string }

export default function App() {
  const [hello, setHello] = useState<Hello | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/hello')
      .then((r) => (r.ok ? r.json() : Promise.reject(r.statusText)))
      .then(setHello)
      .catch((e) => setError(String(e)))
  }, [])

  return (
    <main>
      <h1>Mandate</h1>
      <p className="tag">Agents can be fooled by text. Delta's risk engine can't.</p>
      <p>{error ? `Backend error: ${error}` : hello ? `Backend says: ${hello.message}` : 'Loading…'}</p>
    </main>
  )
}
