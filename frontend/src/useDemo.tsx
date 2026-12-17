// Autoplay: runs the app's own actions one after another, with a caption. Any real click or key stops it.
import { Play } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Prose } from './ui'

class Stopped extends Error {}

export interface DemoTools {
  say: (caption: string) => void
  pause: (ms: number) => Promise<void>
  /** Waits for the page to reach a state; rejects after `ms`. */
  until: (ready: () => boolean, ms?: number) => Promise<void>
  /** Ends the demo quietly, for errors the page already shows. */
  stop: () => never
}

export function useDemo(onError: (message: string) => void) {
  const [caption, setCaption] = useState<string | null>(null)
  const run = useRef(0) // id of the current run; 0 means none

  const stop = useCallback(() => {
    run.current = 0
    setCaption(null)
  }, [])

  const running = caption !== null
  useEffect(() => {
    if (!running) return
    const onKey = (e: KeyboardEvent) => { if (!e.repeat) stop() }
    window.addEventListener('pointerdown', stop, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('pointerdown', stop, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [running, stop])
  useEffect(() => () => { run.current = 0 }, [])

  async function start(script: (d: DemoTools) => Promise<void>) {
    if (run.current) return
    const id = (run.current = Date.now())
    const check = () => { if (run.current !== id) throw new Stopped() }
    const pause = async (ms: number) => {
      await new Promise((r) => setTimeout(r, ms))
      check()
    }
    setCaption('Starting…')
    try {
      await script({
        say: (text) => { check(); setCaption(text) },
        pause,
        until: async (ready, ms = 20_000) => {
          const end = Date.now() + ms
          await pause(60) // let the last state change render first
          while (!ready()) {
            if (Date.now() > end) throw new Error('The page took too long to respond.')
            await pause(60)
          }
        },
        stop: () => { throw new Stopped() },
      })
    } catch (e) {
      if (!(e instanceof Stopped)) onError((e as Error).message)
    } finally {
      if (run.current === id) stop()
    }
  }

  return { caption, running, start }
}

export interface DemoLaunch { start: () => void; disabled: boolean; withAi: boolean }

/** The AI agent's order is the fourth step; without a Gemini key the demo has three. */
export function DemoButton({ demo, size = 'lg', className }: { demo: DemoLaunch; size?: 'sm' | 'lg'; className?: string }) {
  return (
    <Button type="button" variant="outline" size={size} className={className} disabled={demo.disabled} onClick={demo.start}>
      <Play aria-hidden="true" className="fill-current text-brand" />
      <span><Prose>{demo.withAi ? 'Run the 4-order demo (≈40 s)' : 'Run the 3-order demo (≈25 s)'}</Prose></span>
    </Button>
  )
}

export function NoOrders({ demo }: { demo: DemoLaunch }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
      <p className="font-medium">No orders yet</p>
      <DemoButton demo={demo} />
    </div>
  )
}

export function DemoCaption({ text }: { text: string }) {
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 top-17 z-40 flex justify-center px-4">
      <p className="rounded-lg border border-brand/60 bg-background px-4 py-2 text-center shadow-lg">
        <span className="font-medium"><Prose>{text}</Prose></span>
        <span className="ml-3 text-xs text-muted-foreground">Click or press any key to stop</span>
      </p>
    </div>
  )
}
