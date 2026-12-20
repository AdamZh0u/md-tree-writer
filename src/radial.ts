import { isDeleted, title, type Card } from './tree'

// The ring view: the card tree as a circular dendrogram, like a phylogenetic tree. The file is
// the centre; each level is a ring; leaves share the circle in document order and a parent sits
// at the middle of its children. A link runs along the parent's ring, then out to the child.

export type Place = { angle: number; depth: number } // angle in radians, clockwise from the top

/** The cards drawn under a card; a collapsed card has none. */
export type Kids = (c: Card) => Card[]
const allKids: Kids = (c) => c.children

/** Where each card goes. Depth 1 is the top level. */
export function layout(roots: Card[], kids: Kids = allKids): Map<Card, Place> {
  const out = new Map<Card, Place>()
  let leaves = 0
  const count = (c: Card): void => (kids(c).length ? kids(c).forEach(count) : void leaves++)
  roots.forEach(count)
  let i = 0
  const place = (c: Card, depth: number) => {
    const ks = kids(c)
    if (!ks.length) {
      out.set(c, { angle: ((i++ + 0.5) / leaves) * 2 * Math.PI, depth })
      return
    }
    for (const k of ks) place(k, depth + 1)
    const a = out.get(ks[0])!.angle
    const b = out.get(ks.at(-1)!)!.angle
    out.set(c, { angle: (a + b) / 2, depth })
  }
  for (const r of roots) place(r, 1)
  return out
}

const SVG = 'http://www.w3.org/2000/svg'
const STEP = 110 // ring spacing, in SVG units
const CUT = 22 // leaf labels are cut to this many characters
const CHAR = 6.8 // width of one label character, in screen px
const LENS = STEP * 0.25 // how far the minimap's viewport sector reaches past the last ring

export type RingHandlers = {
  pick(card: Card): void // click: select
  open(card: Card): void // double-click: edit
}

export type Ring = {
  draw(roots: Card[], active: Card | null, nums: Map<Card, string>, tones?: Map<Card, number>, kids?: Kids): void
  /** Fits the whole tree into the view again. */
  fit(): void
  /** Marks the cards in sight in the columns; the minimap shades their sector as its viewport. */
  seen(cards: Set<Card>): void
}

/** The ring view inside `host`. It keeps its own zoom and pan between draws. `mini`: the
 *  minimap: no labels, no zoom or pan, always fitted, node sizes in screen pixels; the pointer
 *  picks the nearest card (press and drag to sweep through cards), with its name beside it. */
export function ring(host: HTMLElement, on: RingHandlers, signal: AbortSignal, opts: { mini?: boolean } = {}): Ring {
  const mini = !!opts.mini
  const dom = host.ownerDocument
  const svg = dom.createElementNS(SVG, 'svg')
  const g = dom.createElementNS(SVG, 'g')
  svg.append(g)
  host.append(svg)
  let view = { x: 0, y: 0, k: 1 } // pan in px, zoom
  let size = 0 // radius of the drawing, in SVG units
  const at = new Map<Card, SVGElement[]>() // a card's node and link
  let places = new Map<Card, Place>()
  let names = new Map<Card, string>()
  let outer = 0 // radius of the last ring
  let labelPx = 0 // the longest leaf label, in screen px: labels keep their size at any zoom
  let lens: SVGPathElement | null = null // the minimap's viewport sector
  let lastSeen = new Set<Card>()

  const apply = () => {
    g.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`)
    svg.style.setProperty('--k', String(view.k))
  }
  /** Fills the view: the minimap fits its rings; the ring view fits its rings plus the labels. */
  function fit() {
    const w = host.clientWidth || 800
    const h = host.clientHeight || 600
    if (!mini) {
      // The real label widths when the view is on screen: font size is in screen px (12.5 / k).
      const widths = [...g.querySelectorAll<SVGTextElement>('.tips text')].map((t) => t.getComputedTextLength() * view.k)
      if (widths.some((x) => x > 0)) labelPx = Math.max(...widths) + 8
    }
    const k = mini ? Math.min(w, h) / (2 * size + 40) : Math.max(0.15, (Math.min(w, h) / 2 - 8 - labelPx) / (outer + STEP * 0.12))
    view = { x: w / 2, y: h / 2, k }
    apply()
  }

  // Zoom to the pointer with the wheel; pan by drag on empty space.
  if (!mini) host.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const r = host.getBoundingClientRect()
      const px = e.clientX - r.left
      const py = e.clientY - r.top
      const f = Math.exp(-e.deltaY * 0.0015)
      view = { k: view.k * f, x: px - (px - view.x) * f, y: py - (py - view.y) * f }
      apply()
    },
    { passive: false, signal }
  )
  if (!mini) host.addEventListener(
    'pointerdown',
    (e) => {
      if ((e.target as Element).closest('.node, .tips text') || e.button !== 0) return
      const start = { x: e.clientX - view.x, y: e.clientY - view.y }
      host.setPointerCapture(e.pointerId)
      host.classList.add('panning')
      const move = (m: PointerEvent) => {
        view = { ...view, x: m.clientX - start.x, y: m.clientY - start.y }
        apply()
      }
      const up = () => {
        host.classList.remove('panning')
        host.removeEventListener('pointermove', move)
      }
      host.addEventListener('pointermove', move, { signal })
      host.addEventListener('pointerup', up, { once: true, signal })
    },
    { signal }
  )

  // The minimap: the nearest card to the pointer; press and drag sweeps the columns along.
  const tip = dom.createElement('div')
  tip.className = 'tip'
  tip.hidden = true
  let hovered: Card | null = null
  function nearest(e: MouseEvent): Card | null {
    const r = svg.getBoundingClientRect()
    const x = (e.clientX - r.left - view.x) / view.k
    const y = (e.clientY - r.top - view.y) / view.k
    let best: Card | null = null
    let dist = Infinity
    for (const [c, p] of places) {
      const a = pt(p)
      const d = (a.x - x) ** 2 + (a.y - y) ** 2
      if (d < dist) [best, dist] = [c, d]
    }
    return best
  }
  function hover(c: Card | null, e?: MouseEvent) {
    if (hovered !== c) {
      if (hovered) at.get(hovered)?.[0].classList.remove('hover')
      if (c) at.get(c)?.[0].classList.add('hover')
      hovered = c
    }
    tip.hidden = !c || !e
    if (!c || !e) return
    tip.textContent = `${names.get(c) ?? ''} ${cut(title(c) || 'Untitled', 60)}`.trim()
    const r = host.getBoundingClientRect()
    tip.style.left = `${e.clientX - r.left + 14}px`
    tip.style.top = `${e.clientY - r.top + 10}px`
  }
  if (mini) {
    host.append(tip)
    let pressed: Card | null = null
    svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      svg.setPointerCapture(e.pointerId)
      pressed = nearest(e)
      if (pressed) on.pick(pressed)
      hover(pressed, e)
    }, { signal })
    svg.addEventListener('pointermove', (e) => {
      const c = nearest(e)
      hover(c, e)
      if (pressed && c && c !== pressed) on.pick((pressed = c))
    }, { signal })
    svg.addEventListener('pointerup', () => void (pressed = null), { signal })
    svg.addEventListener('pointerleave', () => {
      if (!pressed) hover(null)
    }, { signal })
    svg.addEventListener('dblclick', (e) => {
      const c = nearest(e)
      if (c) on.open(c)
    }, { signal })
  }

  const pt = (p: Place) => {
    const r = p.depth * STEP
    return { x: r * Math.sin(p.angle), y: -r * Math.cos(p.angle), r }
  }
  const lv = (c: Card) => `lv${Math.min(Math.max(c.level, 0), 6)}`
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
    const n = dom.createElementNS(SVG, tag)
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v))
    return n
  }

  function draw(roots: Card[], active: Card | null, nums: Map<Card, string>, tones = new Map<Card, number>(), kids: Kids = allKids) {
    places = layout(roots, kids)
    names = nums
    const depth = Math.max(1, ...[...places.values()].map((p) => p.depth))
    outer = depth * STEP
    const first = size === 0 // the first draw fits the tree; later ones keep zoom and pan
    size = depth * STEP + LENS + 12 // the minimap fits its sector in, with a margin
    let longest = 0
    for (const [c] of places) if (!kids(c).length) longest = Math.max(longest, Math.min(CUT, (title(c) || 'Untitled').length))
    labelPx = longest * CHAR + 12
    g.replaceChildren()
    at.clear()
    hovered = null
    if (mini) fit()
    const px = (n: number) => (mini ? n / view.k : n) // a size in screen pixels

    // The active card's ancestors and descendants stand out; the rest fades.
    const path = new Set<Card>()
    for (let c = active; c; c = c.parent) path.add(c)
    const under = new Set<Card>()
    const down = (c: Card) => kids(c).forEach((k) => (under.add(k), down(k)))
    if (active) down(active)
    const state = (c: Card) => (path.has(c) ? 'on' : under.has(c) ? 'sub' : active ? 'off' : '')

    const rings = el('g', { class: 'rings' })
    for (let d = 1; d <= depth; d++) rings.append(el('circle', { r: d * STEP }))
    const links = el('g', { class: 'links' })
    const tips = el('g', { class: 'tips' }) // leaf labels, all on the outer ring
    const nodes = el('g', { class: 'nodes' })
    lens = mini ? el('path', { class: 'lens' }) : null
    g.append(rings, ...(lens ? [lens] : []), links, tips, nodes)

    for (const [c, p] of places) {
      const a = pt(p)
      // Link from the parent (or the centre): along the parent's ring, then out.
      const pp = c.parent ? places.get(c.parent) : undefined
      let d: string
      if (!pp) d = `M0 0L${a.x} ${a.y}`
      else {
        const b = pt(pp)
        const turn = pt({ angle: p.angle, depth: pp.depth })
        const large = Math.abs(p.angle - pp.angle) > Math.PI ? 1 : 0
        const sweep = p.angle > pp.angle ? 1 : 0
        d = `M${b.x} ${b.y}A${b.r} ${b.r} 0 ${large} ${sweep} ${turn.x} ${turn.y}L${a.x} ${a.y}`
      }
      const toned = `--tone: ${tones.get(c) ?? 0.5}`
      const link = el('path', { d, class: `${lv(c)} ${state(c)}`, style: toned })
      links.append(link)

      const node = el('g', { class: `node ${lv(c)} ${state(c)}`, transform: `translate(${a.x} ${a.y})`, style: toned })
      if (c === active) node.classList.add('active')
      if (isDeleted(c)) node.classList.add('trashed')
      const inner = kids(c).length > 0
      node.append(el('circle', { r: c === active ? px(mini ? 4.5 : 7) : inner ? px(mini ? 2.2 : 5) : px(mini ? 1.5 : 3.5) }))
      if (c.children.length && !inner) node.classList.add('collapsed')
      const name = title(c) || 'Untitled'
      if (!mini) {
        const t = el('title', {})
        t.textContent = `${nums.get(c) ?? ''} ${cut(name, 120)}`.trim()
        node.append(t)
      }
      // Leaves: the label sits outside the last ring, as tip labels in a phylogenetic tree, with
      // a dotted guide from the card; it runs outward, turned so it reads left to right.
      // Inner cards: a short label above the node, for the top level and the active path.
      const deg = (p.angle * 180) / Math.PI
      if (mini) {
        // no labels: the tooltip names the card
      } else if (!inner) {
        const o = pt({ angle: p.angle, depth: depth + 0.12 })
        if (p.depth < depth) tips.append(el('line', { x1: a.x, y1: a.y, x2: o.x, y2: o.y, class: `guide ${state(c)}` }))
        const left = deg > 180
        const t = el('text', {
          class: `leaf ${lv(c)} ${state(c)}`,
          style: toned,
          transform: `translate(${o.x} ${o.y}) rotate(${left ? deg + 90 : deg - 90})`,
          'text-anchor': left ? 'end' : 'start',
          'dominant-baseline': 'middle'
        })
        if (c === active) t.classList.add('active')
        t.textContent = cut(name, CUT)
        t.addEventListener('click', () => on.pick(c))
        t.addEventListener('dblclick', () => on.open(c))
        tips.append(t)
      } else if (p.depth === 1 || path.has(c)) {
        const t = el('text', { class: 'inner', y: -10, 'text-anchor': 'middle' })
        t.textContent = cut(name, 24)
        node.append(t)
      }
      if (!mini) {
        node.addEventListener('click', () => on.pick(c))
        node.addEventListener('dblclick', () => on.open(c))
      }
      nodes.append(node)
      at.set(c, [node, link])
    }
    nodes.append(el('circle', { class: 'centre', r: px(mini ? 2.5 : 6) }))
    if (first && !mini) fit()
    else apply()
    seen(lastSeen)
  }

  function seen(cards: Set<Card>) {
    lastSeen = cards
    for (const [c, els] of at) for (const e of els) e.classList.toggle('seen', cards.has(c))
    if (!lens) return
    // The deepest cards in sight: a card with a card in sight under it would widen the sector to
    // its whole subtree.
    const over = new Set<Card>()
    for (const c of cards) for (let p = c.parent; p; p = p.parent) over.add(p)
    const angles = [...cards].filter((c) => !over.has(c)).map((c) => places.get(c)?.angle)
    lens.setAttribute('d', sector(angles.filter((a): a is number => a !== undefined)))
  }

  /** The sector from the centre that holds these angles: the widest gap between them is left out. */
  function sector(angles: number[]): string {
    if (!angles.length) return ''
    const TAU = 2 * Math.PI
    angles.sort((a, b) => a - b)
    let from = angles[0]
    let to = angles[angles.length - 1]
    let gap = TAU - to + from
    for (let i = 1; i < angles.length; i++)
      if (angles[i] - angles[i - 1] > gap) [gap, from, to] = [angles[i] - angles[i - 1], angles[i], angles[i - 1] + TAU]
    const pad = 0.05
    const span = to - from + 2 * pad
    const R = outer + LENS
    if (span >= TAU - 0.01) return `M${-R} 0A${R} ${R} 0 1 1 ${R} 0A${R} ${R} 0 1 1 ${-R} 0Z`
    const p = (a: number) => `${R * Math.sin(a)} ${-R * Math.cos(a)}`
    return `M0 0L${p(from - pad)}A${R} ${R} 0 ${span > Math.PI ? 1 : 0} 1 ${p(to + pad)}Z`
  }

  return { draw, fit, seen }
}

function cut(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}
