import { useEffect, useRef } from 'react'
import type { Cheer } from '../lib/fun'

const SHOW_MS = 8000
const CONFETTI_MS = 3500
const MAX_LINES = 5
const COLORS = ['#ffcc00', '#e2231a', '#a970ff', '#3fa9f5', '#8be36b', '#ffffff']

function runConfetti(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx || matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}
  const w = (canvas.width = innerWidth)
  const h = (canvas.height = innerHeight)
  const bits = Array.from({ length: 140 }, (_, i) => ({
    x: Math.random() * w,
    y: -Math.random() * h * 0.6,
    vx: (Math.random() - 0.5) * 120,
    vy: 220 + Math.random() * 260,
    spin: Math.random() * 10,
    size: 6 + Math.random() * 7,
    color: COLORS[i % COLORS.length],
  }))
  const start = performance.now()
  let frame = 0
  const draw = (now: number) => {
    const t = Math.max(0, now - start) / 1000
    ctx.clearRect(0, 0, w, h)
    if (t * 1000 > CONFETTI_MS) return
    ctx.globalAlpha = Math.min(1, (CONFETTI_MS / 1000 - t) * 2)
    for (const b of bits) {
      ctx.save()
      ctx.translate(b.x + b.vx * t, b.y + b.vy * t)
      ctx.rotate(b.spin * t)
      ctx.fillStyle = b.color
      ctx.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2)
      ctx.restore()
    }
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  return () => cancelAnimationFrame(frame)
}

/** Banner and confetti after logging a notable run. `onDone` must be stable. */
export function Celebration({ cheers, onDone }: { cheers: Cheer[]; onDone: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const timer = setTimeout(onDone, SHOW_MS)
    const stop = canvasRef.current ? runConfetti(canvasRef.current) : undefined
    return () => {
      clearTimeout(timer)
      stop?.()
    }
  }, [onDone])

  const extra = cheers.length - MAX_LINES
  return (
    <>
      <canvas ref={canvasRef} className="confetti" aria-hidden />
      <div className="cheer" role="status">
        <button className="icon-btn" onClick={onDone} aria-label="Dismiss celebration">
          ✕
        </button>
        {cheers.slice(0, MAX_LINES).map((c) => (
          <div key={`${c.title}${c.detail}`} className="cheer-item">
            {c.big !== undefined && <span className="cheer-big">{c.big}</span>}
            <strong>{c.title}</strong>
            {c.detail && <span className="muted">{c.detail}</span>}
          </div>
        ))}
        {extra > 0 && <div className="muted">and {extra} more</div>}
      </div>
    </>
  )
}
