import { useEffect, useRef, type ReactNode } from 'react'
import { Portrait } from './Portrait'

/** Rainbow = last run left for the character, mirror = same character on both cards, new = never played. */
export type Cover = 'foil' | 'rainbow' | 'mirror' | 'new'
const COVER_LABEL: Record<Cover, string> = {
  foil: '',
  rainbow: ' (last run with this character)',
  mirror: ' (mirror match)',
  new: ' (new character)',
}

/** Run numbers with a character that earn a seal on the card. */
const SEALS = new Map([
  [5, 'bronze'],
  [10, 'silver'],
  [15, 'gold'],
])
const SEAL_EDGE = Array.from({ length: 48 }, (_, i) => {
  const r = i % 2 ? 43 : 49
  const angle = (i * Math.PI) / 24
  return `${(50 + r * Math.cos(angle)).toFixed(1)},${(50 + r * Math.sin(angle)).toFixed(1)}`
}).join(' ')

function Seal({ n, metal }: { n: number; metal: string }) {
  return (
    <svg className={`scratch-seal ${metal}`} viewBox="0 0 100 100" aria-hidden>
      <polygon points={SEAL_EDGE} />
      <circle cx="50" cy="50" r="35" />
      <text x="50" y="66" textAnchor="middle">
        {n}
        <tspan className="seal-th">TH</tspan>
      </text>
    </svg>
  )
}

interface Props {
  title: string
  accent: string
  revealed: boolean
  locked?: boolean
  lockedHint?: string
  cover?: Cover
  /** Which run with this character the card is for; the 5th, 10th and 15th get a seal. */
  runNumber?: number
  /** Shown under the card once it is revealed. */
  record?: string
  onReveal: () => void
  children: ReactNode
}

const CLEAR_THRESHOLD = 0.45
const TAP_MAX_MOVE = 10
const TAP_MAX_MS = 350

function resolveColor(el: HTMLElement, color: string) {
  const m = color.match(/^var\((--[\w-]+)\)$/)
  return m ? getComputedStyle(el).getPropertyValue(m[1]).trim() || '#ffffff' : color
}

const FOIL_SRC = `${import.meta.env.BASE_URL}img/scratch-foil.png`
let foilImg: HTMLImageElement | null = null
const foilWaiters = new Set<() => void>()
function getFoil(): HTMLImageElement | null {
  if (foilImg) return foilImg.complete && foilImg.naturalWidth > 0 ? foilImg : null
  foilImg = new Image()
  foilImg.onload = () => foilWaiters.forEach((f) => f())
  foilImg.src = FOIL_SRC
  return null
}

function paintCover(canvas: HTMLCanvasElement, accent: string, cover: Cover) {
  const rainbow = cover === 'rainbow'
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const { width: w, height: h } = canvas
  ctx.globalCompositeOperation = 'source-over'
  const foil = cover === 'foil' ? getFoil() : null
  if (rainbow) {
    const g = ctx.createLinearGradient(0, 0, w, h)
    for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, `hsl(${i * 30}, 100%, ${i % 2 ? 68 : 58}%)`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  } else if (cover === 'new') {
    ctx.fillStyle = '#e2231a'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#ff7a1a'
    for (let i = 0; i < 12; i++) {
      const angle = (i * Math.PI) / 6
      ctx.beginPath()
      ctx.moveTo(w / 2, h * 0.44)
      ctx.arc(w / 2, h * 0.44, h, angle, angle + Math.PI / 12)
      ctx.fill()
    }
  } else if (cover === 'mirror') {
    const g = ctx.createLinearGradient(0, 0, w, h)
    ;['#4b6b8a', '#dff4ff', '#7fa6c4', '#f7fdff', '#6b8fae', '#cfeaf8', '#456480'].forEach((c, i) => g.addColorStop(i / 6, c))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  } else if (foil) {
    const scale = Math.max(w / foil.naturalWidth, h / foil.naturalHeight)
    const dw = foil.naturalWidth * scale
    const dh = foil.naturalHeight * scale
    ctx.drawImage(foil, (w - dw) / 2, (h - dh) / 2, dw, dh)
    // sheen so the gold reads like foil and the overlay text still pops
    const sheen = ctx.createLinearGradient(0, 0, w, h)
    sheen.addColorStop(0, 'rgba(255,255,255,.16)')
    sheen.addColorStop(0.5, 'rgba(255,255,255,0)')
    sheen.addColorStop(1, 'rgba(0,0,0,.28)')
    ctx.fillStyle = sheen
    ctx.fillRect(0, 0, w, h)
  } else {
    const g = ctx.createLinearGradient(0, 0, w, h)
    g.addColorStop(0, '#9c9cab')
    g.addColorStop(0.35, '#e9e9f1')
    g.addColorStop(0.5, '#8b8b9a')
    g.addColorStop(0.7, '#d6d6e0')
    g.addColorStop(1, '#a4a4b3')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
  }
  for (let i = 0; i < (w * h) / 60; i++) {
    ctx.fillStyle = `rgba(${Math.random() > 0.5 ? '255,255,255' : '40,40,55'},${Math.random() * 0.18})`
    ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2)
  }
  ctx.strokeStyle = rainbow ? '#ffffff' : accent
  ctx.lineWidth = w * 0.025
  ctx.strokeRect(w * 0.06, h * 0.05, w * 0.88, h * 0.9)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = rainbow || cover === 'new' ? '#ffffff' : accent
  ctx.font = `${Math.round(h * (cover === 'new' ? 0.3 : 0.42))}px 'Bebas Neue', Impact, sans-serif`
  if (cover === 'mirror') {
    ctx.fillText('?', w * 0.68, h * 0.44)
    ctx.save()
    ctx.scale(-1, 1)
    ctx.fillText('?', -w * 0.32, h * 0.44)
    ctx.restore()
  } else ctx.fillText(cover === 'new' ? 'NEW!' : '?', w / 2, h * 0.44)
  if (cover === 'mirror') {
    ctx.fillStyle = '#16324a'
    ctx.font = `${Math.round(h * 0.085)}px 'Bebas Neue', Impact, sans-serif`
    ctx.fillText('MIRROR MATCH', w / 2, h * 0.14)
  }
  ctx.fillStyle = cover === 'new' ? '#ffffff' : '#2a2a38'
  ctx.font = `${Math.round(h * 0.085)}px 'Bebas Neue', Impact, sans-serif`
  ctx.fillText('SCRATCH OR TAP', w / 2, h * 0.8)
}

function clearedFraction(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return 0
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let clear = 0
  let total = 0
  for (let i = 3; i < data.length; i += 4 * 16) {
    total++
    if (data[i] === 0) clear++
  }
  return clear / total
}

export function ScratchCard({ title, accent, revealed, locked, lockedHint, cover = 'foil', runNumber = 0, record, onReveal, children }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ x: number; y: number; moved: number; start: number; strokes: number } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(canvas.offsetWidth * dpr)
    canvas.height = Math.round(canvas.offsetHeight * dpr)
    const color = resolveColor(canvas, accent)
    const repaint = () => {
      if (!drag.current) paintCover(canvas, color, cover)
    }
    repaint()
    foilWaiters.add(repaint)
    document.fonts?.ready.then(repaint)
    return () => {
      foilWaiters.delete(repaint)
    }
  }, [accent, cover])

  const reveal = () => {
    if (revealed || locked) return
    navigator.vibrate?.([30, 40, 80])
    onReveal()
  }

  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height,
      scale: canvas.width / rect.width,
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (revealed || locked) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = toCanvas(e)
    drag.current = { x: p.x, y: p.y, moved: 0, start: performance.now(), strokes: 0 }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    if (!d || revealed || locked) return
    const canvas = e.currentTarget
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const p = toCanvas(e)
    ctx.globalCompositeOperation = 'destination-out'
    ctx.lineWidth = canvas.width * 0.16
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(d.x, d.y)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    d.moved += Math.hypot(p.x - d.x, p.y - d.y) / p.scale
    d.x = p.x
    d.y = p.y
    if (++d.strokes % 8 === 0 && clearedFraction(canvas) >= CLEAR_THRESHOLD) {
      drag.current = null
      reveal()
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    const isTap = d.moved < TAP_MAX_MOVE && performance.now() - d.start < TAP_MAX_MS
    if (isTap || clearedFraction(e.currentTarget) >= CLEAR_THRESHOLD) reveal()
  }

  const metal = SEALS.get(runNumber)
  const cls = ['scratch-card', revealed ? 'revealed' : '', locked ? 'locked' : '', cover, metal ? `sealed ${metal}` : ''].join(' ')
  return (
    <div className="scratch-slot">
      <span className="scratch-title" style={{ color: accent }}>
        {title}
      </span>
      <div className={cls} style={{ '--accent': accent } as React.CSSProperties}>
        <div className="scratch-content" aria-hidden={!revealed}>
          {children}
        </div>
        <canvas
          ref={canvasRef}
          className="scratch-cover"
          role="button"
          aria-label={locked ? lockedHint : `Reveal ${title}${COVER_LABEL[cover]}${metal ? ` (${runNumber}th run with this character)` : ''}`}
          tabIndex={revealed || locked ? -1 : 0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && reveal()}
        />
        {locked && <div className="scratch-lock">{lockedHint}</div>}
        {metal && <Seal n={runNumber} metal={metal} />}
        <div className="scratch-flash" />
      </div>
      {record !== undefined && <span className="scratch-record">{revealed ? record : ''}</span>}
    </div>
  )
}

export function CharacterFace({ id, game, name, done, max }: {
  id: string
  game: string
  name: string
  /** Runs logged with this character, out of the most possible. */
  done: number
  max: number
}) {
  return (
    <>
      <Portrait id={id} size={104} className="scratch-portrait" />
      <span className={`game-tag game-${game.toLowerCase()}`}>{game}</span>
      <span className="scratch-name">{name}</span>
      <span className="scratch-count">
        {done}/{max} {done === max - 1 ? '· last one!' : SEALS.has(done + 1) ? `· ${done + 1}th time!` : 'runs'}
      </span>
    </>
  )
}
