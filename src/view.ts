import {
  type Card,
  absorb,
  appendText,
  insertCard,
  place,
  addAfterParent,
  merge,
  siblings,
  split,
  type Doc,
  addChild,
  addParent,
  addSibling,
  cardAt,
  depth,
  editText,
  flatten,
  indent,
  move,
  numbers,
  offsetOf,
  outdent,
  parse,
  remove,
  serialize,
  setText,
  title,
  draftRaw,
  isHidden,
  trash,
  isDeleted,
  restore,
  COLLAPSE,
  words,
  FOLD,
  foldText,
  groupTones,
  shownCards,
  labels,
  setLabels,
  toSections,
  LABEL
} from './tree'
import { type CardEditor, type EditorFactory, codeMirrorEditor } from './editor'
import { ring } from './radial'

/** The open file, as the Obsidian view gives it. */
export type DocHost = {
  readonly value: string
  readonly readOnly: boolean
  /** Schedules a write of the whole text. */
  change(text: string): void
  /** The file changed outside the view. */
  onReplace(handler: (text: string) => void): { dispose(): void } | void
}

/** How the view looks; the plugin stores them. */
export type Settings = {
  cardWidth: number // px, one column
  fontSize: number // px
  cardGap: number // px between cards
  columnGap: number // px between columns
  inactiveOpacity: number // %, cards off the active branch
  focus: boolean // show only the active branch and `buffer` cards around it in each column
  buffer: number
  keep: string // labels whose cards stay shown in focus mode, space between
  centerH: boolean // keep the active column in the middle
  speed: number // ms a scroll takes when the selection moves; 0: no animation
  numbers: boolean // card numbers such as 1.2.1
  foldLines: number // lines a folded card shows below its title
  minimap: boolean // the tree as a small ring in the corner of the columns
  minimapSize: number // px
  minimapCorner: Corner
  wordCount: boolean // words of the card, its branch and its parent's branch in the status bar
  rtl: boolean // columns run from right to left: the top level on the right
  foldAll: boolean // every card but the active one shows its title and first lines
}

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
export const CORNERS: Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

export const DEFAULTS: Settings = {
  cardWidth: 380,
  fontSize: 14,
  cardGap: 6,
  columnGap: 24,
  inactiveOpacity: 38,
  focus: true,
  buffer: 3,
  keep: 'pin',
  centerH: true,
  speed: 250,
  numbers: true,
  foldLines: 2,
  minimap: true,
  minimapSize: 200,
  minimapCorner: 'top-left',
  wordCount: true,
  rtl: false,
  foldAll: false
}

export type MountOptions = {
  /** Draws a card's Markdown into `el` (Obsidian's renderer). */
  markdown: (el: HTMLElement, text: string) => void | Promise<void>
  /** The editor for an open card; CodeMirror by default. */
  editor?: EditorFactory
  settings?: Partial<Settings>
  /** The view changed a setting itself (a key such as `f`); the host may store it. */
  onSettings?: (settings: Settings) => void
}

export type View = {
  /** Follows the host's light or dark theme. */
  setDark(dark: boolean): void
  setSettings(settings: Partial<Settings>): void
  focus(): void
  dispose(): void
}

/** Wraps a key name in show() output; rich() turns it into <kbd>. */
const KEY = '\u0001'

export function mount(root: HTMLElement, host: DocHost, opts: MountOptions): View {
  const dom = root.ownerDocument
  const stop = new AbortController()
  const on = { signal: stop.signal }
  root.classList.add('tv')
  root.tabIndex = -1
  const cols = dom.createElement('div')
  cols.className = 'cols'
  const bar = dom.createElement('div')
  bar.className = 'bar'
  const find = dom.createElement('div')
  find.className = 'find'
  find.hidden = true
  const findInput = Object.assign(dom.createElement('input'), { placeholder: 'Search cards, #label', spellcheck: false })
  const findCount = dom.createElement('span')
  find.append(findInput, findCount)
  const help = dom.createElement('div')
  help.className = 'help'
  help.hidden = true
  const menu = dom.createElement('div')
  menu.className = 'tv-menu'
  menu.hidden = true
  const ringEl = dom.createElement('div')
  ringEl.className = 'ring'
  ringEl.hidden = true
  const miniEl = dom.createElement('div')
  miniEl.className = 'minimap'
  miniEl.hidden = true
  const grow = Object.assign(dom.createElement('button'), { className: 'grow', textContent: '⤢', title: 'Ring view (R)' })
  miniEl.append(grow)
  const mover = dom.createElement('div')
  mover.className = 'mover'
  mover.hidden = true
  root.append(cols, ringEl, miniEl, bar, find, help, menu, mover)

  const session = host
  const renderMd = opts.markdown
  const isMac = /Mac/.test(navigator.platform)

  let doc: Doc = parse(session.value)
  let active: Card | null = shownCards(doc)[0] ?? null
  let editing: { card: Card; ed: CardEditor } | null = null
  /** Cards picked for one change together (mod-click, shift-click, shift+arrow). Empty: changes act on the active card. */
  let picked = new Set<Card>()
  let anchor: Card | null = null
  /** Focus on a branch: this card, the cards under it and its parents are shown; no others. */
  let branch: Card | null = null
  let ringMode = false
  let placed = false // the columns had their first horizontal scroll
  const rings = ring(ringEl, { pick: (c) => select(c), open: (c) => beginEdit(c) }, stop.signal)
  const mini = ring(miniEl, { pick: (c) => select(c), open: (c) => beginEdit(c) }, stop.signal, { mini: true })
  const makeEditor = opts.editor ?? codeMirrorEditor
  const undo: { text: string; at: number }[] = []
  const redo: { text: string; at: number }[] = []
  const els = new Map<Card, HTMLElement>()
  const pinnedIn = new Map<HTMLElement, Card[]>() // column -> its pinned cards
  // A pinned card's place in its column: an empty mark. The card itself sits on the column's top
  // or bottom shelf and does not scroll.
  const marks = new Map<Card, HTMLElement>()
  let tones = new Map<Card, number>() // card -> its group's colour tone
  /** The colour class of a card's level; levels past 6 (sections have no limit) take level 6's. */
  const lv = (c: Card) => `lv${Math.min(Math.max(c.level, 0), 6)}`
  const tone = (el: Element, c: Card) => (el as HTMLElement | SVGElement).style.setProperty('--tone', String(tones.get(c) ?? 0.5))
  let nums = new Map<Card, string>()
  const groupOf = new Map<HTMLElement, Card | null>() // group element -> parent card
  let query: string | null = null // null: search closed
  let hits = new Set<Card>()
  const back: number[] = [] // selection history, as document-order indexes
  const ahead: number[] = []
  const cursorAt = new Map<string, number>() // first line of a card -> last cursor position
  let zoom = 1
  let settings: Settings = { ...DEFAULTS, ...opts.settings }
  let labelling: Card | null = null // the card whose labels are being edited
  let note = '' // a short message in the status bar
  let dragging: Card | null = null // a card being dragged
  let textDrag: { from: number; to: number } | null = null // text dragged out of the open editor
  try {
    zoom = Number(localStorage.getItem('md-tree-writer.zoom')) || 1
  } catch {}
  root.style.setProperty('--z', String(zoom))

  const firstLine = (raw: string) => raw.split('\n', 1)[0]
  const indexOf = (card: Card) => flatten(doc).indexOf(card)

  // Recent cards, most recent first, each once (like Alt-Tab). A card is kept by its text and
  // place, so the list survives a parse; Tab steps back through it, Shift-Tab forward.
  type Recent = { text: string; index: number }
  let recent: Recent[] = []
  let cycle: number | null = null // where Tab has got to in the list; null: not stepping
  const cardOf = (r: Recent) => relocate(r.text, r.index) ?? flatten(doc)[r.index]
  function touch(card: Card) {
    recent = [{ text: editText(card), index: indexOf(card) }, ...recent.filter((r) => cardOf(r) !== card)].slice(0, 50)
  }
  function recentStep(dir: 1 | -1) {
    if (!active) return
    if (cycle === null) {
      touch(active)
      cycle = 0
    }
    const list = recent.map(cardOf).filter((c, i, all): c is Card => !!c && !out(c) && all.indexOf(c) === i)
    const next = Math.min(Math.max(cycle + dir, 0), list.length - 1)
    if (next === cycle) return tell(dir > 0 ? 'No older card' : 'Back at the newest card')
    cycle = next
    select(list[next], false)
    tell(`Recent ${next} of ${list.length - 1}: ${show('Tab')} older · ${show('shift+Tab')} newer`)
  }

  /** Remembers the text before a change, for undo. */
  function snapshot() {
    undo.push({ text: serialize(doc), at: active ? offsetOf(doc, active) : 0 })
    if (undo.length > 200) undo.shift()
    redo.length = 0
  }

  /** Sends the tree to the file, parses it again and selects the card at the target's offset. */
  function commit(target: Card | null) {
    const all = flatten(doc)
    const keep = target && all.includes(target) ? target : active && all.includes(active) ? active : null
    const at = keep ? offsetOf(doc, keep) : 0
    const branchAt = branch && all.includes(branch) ? offsetOf(doc, branch) : undefined
    const text = serialize(doc)
    session.change(text)
    load(text, at, branchAt)
  }

  function load(text: string, at: number, branchAt?: number) {
    reparse(text, branchAt)
    picked = new Set()
    const here = cardAt(doc, at)
    if (here && !onBranch(here)) branch = null // a new card, or a move, outside the branch
    active = shown(here)
    render()
  }

  /** Parses the text and finds the branch in focus again: at `branchAt` when the caller knows
   *  its offset, else by its text near its old place. */
  function reparse(text: string, branchAt?: number) {
    const was = branch && { text: editText(branch), index: indexOf(branch) }
    doc = parse(text)
    branch = was ? (branchAt !== undefined ? cardAt(doc, branchAt) : relocate(was.text, was.index) ?? null) : null
    if (branch?.level === 0) branch = null
  }

  /** After a parse, the card with this text nearest to its old place. By the text, not the raw
   *  lines: a section's marker holds its number, which changes when a card before it goes. */
  function relocate(text: string, index: number): Card | undefined {
    let best: Card | undefined
    let dist = Infinity
    flatten(doc).forEach((c, i) => {
      if (editText(c) === text && Math.abs(i - index) < dist) {
        best = c
        dist = Math.abs(i - index)
      }
    })
    return best
  }

  /** Cards by column: column d holds the children of every card in column d-1, one group each. */
  function columns(): Card[][][] {
    const out: Card[][][] = []
    const roots = viewRoots()
    let groups: Card[][] = roots.length ? [roots] : []
    while (groups.length) {
      out.push(groups)
      groups = groups.flat().map(kids).filter((g) => g.length)
    }
    return out
  }

  function isAncestor(a: Card, of: Card): boolean {
    for (let p = of.parent; p; p = p.parent) if (p === a) return true
    return false
  }

  /** On the branch in focus: the branch, the cards under it, and its parents up to the top. */
  const onBranch = (c: Card) => !branch || c === branch || isAncestor(branch, c) || isAncestor(c, branch)

  /** The cards shown under a card, in the columns, the ring and the minimap: above the branch in
   *  focus only the one on the way to it; none under a collapsed card. */
  function kids(c: Card): Card[] {
    if (branch && isAncestor(c, branch)) return c.children.filter((k) => k === branch || isAncestor(k, branch!))
    return labels(c).includes(COLLAPSE) ? [] : c.children
  }

  /** Out of the view: the empty preamble, a card off the branch in focus, a card under a
   *  collapsed card. */
  function out(c: Card): boolean {
    if (isHidden(c) || !onBranch(c)) return true
    for (let k = c, p = c.parent; p; k = p, p = p.parent) if (!kids(p).includes(k)) return true
    return false
  }
  const viewCards = () => flatten(doc).filter((c) => !out(c))
  function viewRoots(): Card[] {
    if (!branch) return doc.roots.filter((c) => !isHidden(c))
    let top = branch
    while (top.parent) top = top.parent
    return [top]
  }
  /** Labelled deleted, or under such a card. */
  const trashed = (c: Card) => {
    for (let p: Card | null = c; p; p = p.parent) if (isDeleted(p)) return true
    return false
  }

  // ---- view

  /** Cards shown in focus mode: in each column the active card, its ancestor or its descendants.
   *  The active card's column and those left of it add `buffer` cards on each side; the columns
   *  right of it show the descendants only. Null: every card. */
  function visible(): Set<Card> | null {
    if (!settings.focus || !active) return null
    const cur = active
    const d = depth(cur)
    const n = Math.max(0, settings.buffer)
    const vis = new Set<Card>()
    columns().forEach((groups, i) => {
      const list = groups.flat()
      let core: Card[]
      if (i < d) {
        let a: Card = cur
        for (let k = d; k > i; k--) a = a.parent!
        core = [a]
      } else if (i === d) core = [cur]
      else core = list.filter((c) => isAncestor(cur, c)) // one run in document order
      if (!core.length) return
      const from = list.indexOf(core[0])
      const to = list.indexOf(core[core.length - 1])
      const pad = i > d ? 0 : n
      for (let k = Math.max(0, from - pad); k <= Math.min(list.length - 1, to + pad); k++) vis.add(list[k])
    })
    for (const c of viewCards()) if (isKept(c)) vis.add(c)
    return vis
  }

  /** Labels that keep a card shown in focus mode. */
  const keepLabels = () => settings.keep.split(/[\s,]+/).filter(Boolean)
  const isKept = (card: Card) => labels(card).some((l) => keepLabels().includes(l))

  /** The picked cards in file order, or the active card. */
  function targets(): Card[] {
    const list = picked.size ? flatten(doc).filter((c) => picked.has(c)) : active ? [active] : []
    return list.filter((c) => c.level > 0)
  }

  /** The targets without the cards under another target: those move with their parent. */
  function tops(): Card[] {
    const all = targets()
    return all.filter((c) => !all.some((p) => isAncestor(p, c)))
  }

  /** Commits, then picks the same cards again in the new parse. */
  function commitPicked(target: Card | null = active) {
    const at = [...picked].map((c) => offsetOf(doc, c))
    const from = anchor && flatten(doc).includes(anchor) ? offsetOf(doc, anchor) : -1
    commit(target)
    if (!at.length) return
    anchor = from < 0 ? null : cardAt(doc, from)
    picked = new Set(at.map((o) => cardAt(doc, o)).filter((c): c is Card => !!c))
    paintPicked()
  }

  /** Runs a move on each picked card, in the order that keeps them together. A card stays when
   *  the picked card in its way could not move. One undo step. False when no card is picked. */
  function movePicked(op: (c: Card) => boolean, dir: -1 | 0 | 1): boolean {
    if (!picked.size) return false
    const cards = tops()
    const stuck = new Set<Card>()
    snapshot()
    for (const c of dir > 0 ? [...cards].reverse() : cards) {
      const list = siblings(doc, c)
      const inWay = dir ? list[list.indexOf(c) + dir] : undefined
      if ((inWay && stuck.has(inWay)) || !op(c)) stuck.add(c)
    }
    if (stuck.size === cards.length) undo.pop()
    else commitPicked()
    return true
  }

  /** Deletes the target cards with their children. Soft (sections): label `deleted_<number>`,
   *  move to the end; soft on deleted cards restores them. Hard, or the headings format: remove
   *  from the file. */
  function deleteCard(hard = false) {
    let cards = tops()
    if (!cards.length) return
    if (!hard && cards.every((c) => c.sec && isDeleted(c))) return restoreCards(cards)
    if (!hard) cards = cards.filter((c) => !trashed(c)) // under a deleted card: already in the trash
    if (!cards.length) return tell(`Already deleted with the card above it; ${show('mod+shift+Backspace')} deletes for good`)
    const soft = (c: Card) => !hard && !!c.sec
    const gone = (c: Card) => cards.some((p) => p === c || isAncestor(p, c))
    const list = flatten(doc)
    const i = list.indexOf(cards[cards.length - 1])
    const next = list.slice(i + 1).find((c) => !gone(c)) ?? list.slice(0, i).reverse().find((c) => !gone(c)) ?? null
    const what = cards.every(soft) ? `Moved to the end; ${show('mod+Backspace')} there restores` : 'Deleted'
    const at = numbers(doc)
    snapshot()
    for (const c of cards) soft(c) ? trash(doc, c, at.get(c)) : remove(doc, c)
    commit(next)
    tell(`${cards.length > 1 ? `${cards.length} cards: ` : ''}${what}. ${show('mod+z')} undoes`)
  }

  /** Puts soft-deleted cards back where they were. One undo step. */
  function restoreCards(cards: Card[]) {
    snapshot()
    for (const c of cards) restore(doc, c)
    const at = numbers(doc).get(cards[0])
    commit(cards[0])
    tell(cards.length > 1 ? `${cards.length} cards restored` : `Restored to ${at}`)
  }

  /** Merges the picked cards into the first one, in file order. One undo step. */
  function mergePicked(): boolean {
    const cards = tops()
    if (cards.length < 2) return false
    const [first, ...rest] = cards
    snapshot()
    for (const c of rest) absorb(doc, first, c)
    commit(first)
    tell(`${cards.length} cards merged. ${show('mod+z')} undoes`)
    return true
  }

  /** Adds the label to every card, or removes it when all of them have it. One undo step. */
  function toggleLabel(label: string, cards: Card[], name: string): boolean | undefined {
    if (!cards.length || session.readOnly) return
    if (cards.some((c) => !c.sec)) return void tell(`${name} are labels: ${show('mod+shift+s')} converts the file to the section format`)
    const has = cards.every((c) => labels(c).includes(label))
    snapshot()
    for (const c of cards) {
      const rest = labels(c).filter((l) => l !== label)
      setLabels(c, has ? rest : [...rest, label])
    }
    commitPicked()
    return has
  }

  /** Adds or removes the `fold` label. */
  function toggleFold(card?: Card) {
    toggleLabel(FOLD, card ? [card] : targets(), 'Folds')
  }

  /** Adds or removes the `collapse` label: the cards under a collapsed card are not shown. */
  function toggleCollapse() {
    const cards = targets().filter((c) => c.children.length)
    if (!cards.length) return tell('No cards under it')
    toggleLabel(COLLAPSE, cards, 'Collapses')
  }

  /** The first card under the active one; a collapsed card opens first. */
  function firstChild() {
    if (active && labels(active).includes(COLLAPSE) && active.children.length && toggleLabel(COLLAPSE, [active], 'Collapses') === undefined) return
    select(active?.children[0])
  }

  /** Focus on the active card's branch: it, the cards under it, and its parents up to the top.
   *  Again, or Esc: the whole file. */
  function focusBranch() {
    if (branch) {
      branch = null
      render(true)
      return tell('The whole file')
    }
    if (!active || active.level === 0) return
    branch = active
    render(true)
    tell(`Branch ${nums.get(branch) ?? ''}: ${show('shift+f')} or ${show('Escape')} shows the whole file`)
  }

  const wordCache = new Map<string, number>()
  function wordsOf(c: Card): number {
    let n = wordCache.get(c.raw)
    if (n === undefined) {
      if (wordCache.size > 5000) wordCache.clear()
      n = words(editText(c))
      wordCache.set(c.raw, n)
    }
    return n
  }
  const fmt = (n: number) => n.toLocaleString('en')

  /** Words of the card, its branch and its parent's branch (the file for a top-level card);
   *  cards labelled deleted are left out. */
  function wordInfo(card: Card): HTMLElement {
    const sum = (roots: Card[]) => flatten({ roots, finalNewline: false, format: doc.format }).reduce((n, c) => n + (trashed(c) ? 0 : wordsOf(c)), 0)
    const up = card.parent ? sum([card.parent]) : sum(doc.roots.filter((c) => !isHidden(c)))
    const name = card.parent ? 'parent branch' : 'file'
    const wc = el('span', 'wc', `${fmt(wordsOf(card))} · ${fmt(sum([card]))} · ${fmt(up)} words`)
    wc.title = `Words: card · branch · ${name}`
    return wc
  }

  /** Cards as plain Markdown: their text in file order, a blank line between, no section markers. */
  function markdownOf(cards: Card[]): string {
    return cards.map((c) => editText(c).trim()).filter(Boolean).join('\n\n') + '\n'
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      // Some hosts block the clipboard API; a selected textarea and the copy command still work.
      const t = Object.assign(dom.createElement('textarea'), { value: text })
      root.append(t)
      t.select()
      const ok = dom.execCommand('copy')
      t.remove()
      root.focus({ preventScroll: true })
      if (!ok) throw new Error('copy')
    }
  }

  function copyOut(cards: Card[], what: string) {
    if (!cards.length) return
    const text = markdownOf(cards)
    const n = cards.length
    const w = words(text)
    copy(text).then(
      () => tell(`Copied ${what}: ${n} card${n === 1 ? '' : 's'}, ${fmt(w)} word${w === 1 ? '' : 's'}`),
      () => tell('Could not copy')
    )
  }

  /** Copies the active (or picked) cards with the cards under them. */
  function copyBranch() {
    copyOut(tops().flatMap((c) => flatten({ roots: [c], finalNewline: false, format: doc.format })), 'the branch')
  }

  /** Copies every card in the active card's column, in the branch in focus if there is one. */
  function copyColumn() {
    if (!active) return
    const d = depth(active)
    copyOut(flatten(doc).filter((c) => c.level > 0 && depth(c) === d && !trashed(c) && onBranch(c)), 'the column')
  }

  /** Adds or removes the first keep label (`pin`). */
  function togglePin() {
    const pin = keepLabels()[0]
    if (!pin) return
    const has = toggleLabel(pin, targets(), 'Pins')
    if (has !== undefined) tell(has ? 'Unpinned' : 'Pinned: shown in focus mode')
  }

  // ---- picking several cards

  function paintPicked() {
    for (const [c, el] of els) el.classList.toggle('picked', picked.has(c))
    status()
  }

  /** Mod-click: adds the card to the picked cards, or takes it out. */
  function pickToggle(card: Card) {
    const next = new Set(picked.size ? picked : active && active.level > 0 ? [active] : [])
    if (next.has(card)) next.delete(card)
    else next.add(card)
    select(card)
    picked = next
    anchor = card
    paintPicked()
  }

  /** Shift-click, shift+arrow: picks the cards from the anchor to this card in one column. */
  function pickTo(card: Card | undefined) {
    if (!card || !active) return
    const from = picked.size && anchor ? anchor : active
    const list = column()
    const i = list.indexOf(from)
    const j = list.indexOf(card)
    if (i < 0 || j < 0) return pickToggle(card)
    const range = list.slice(Math.min(i, j), Math.max(i, j) + 1).filter((c) => c.level > 0)
    select(card)
    picked = new Set(range)
    anchor = from
    paintPicked()
  }

  /** The card itself, or when it is out of the view the nearest card shown: the branch in focus,
   *  the collapsed card above it, or the first card after it. */
  function shown(card: Card | null): Card | null {
    if (!card || !out(card)) return card
    if (!onBranch(card)) return branch
    for (let p = card.parent; p; p = p.parent) if (!out(p)) return p
    const all = flatten(doc)
    return all.slice(all.indexOf(card)).find((c) => !out(c)) ?? viewCards()[0] ?? null
  }

  function render(smooth = false) {
    active = shown(active)
    tones = groupTones(doc)
    miniEl.hidden = ringMode || !settings.minimap || !active
    if (ringMode) {
      nums = numbers(doc)
      rings.draw(viewRoots(), active, nums, tones, kids)
      status()
      if (dom.activeElement === dom.body || !dom.activeElement) root.focus({ preventScroll: true })
      return
    }
    const tops = [...cols.querySelectorAll<HTMLElement>('.col')].map((c) => c.scrollTop)
    const left = cols.scrollLeft
    els.clear()
    pinnedIn.clear()
    marks.clear()
    groupOf.clear()
    nums = numbers(doc)
    const q = query?.toLowerCase() ?? ''
    hits = new Set(q ? viewCards().filter((c) => matches(c, q)) : [])
    root.classList.toggle('searching', !!q)
    cols.replaceChildren()
    if (!active) {
      const blank = dom.createElement('div')
      blank.className = 'blank'
      blank.textContent = session.readOnly ? 'Empty file.' : 'Empty file. Press Enter to add a card.'
      cols.append(blank)
      status()
      return
    }
    const cur = active
    const vis = visible()
    const grid = columns()
    let last = grid.length - 1 // in focus mode, the last column with a card to show
    if (vis) while (last >= 0 && !grid[last].some((g) => g.some((c) => vis.has(c)))) last--
    cols.append(spacer())
    for (const [i, groups] of grid.slice(0, last + 1).entries()) {
      const col = dom.createElement('div')
      col.className = 'col'
      if (settings.rtl) col.style.order = String(-i)
      col.append(shelf('top'), pad())
      // Hidden cards between shown ones become one `⋯ n hidden` line; a gap splits a group.
      let skipped = 0
      const pins: Card[] = [] // pinned cards in this column, in document order
      for (const group of groups) {
        let g: HTMLElement | null = null
        for (const card of group) {
          if (vis && !vis.has(card)) {
            skipped++
            g = null
            continue
          }
          if (skipped) col.append(hiddenNote(skipped))
          skipped = 0
          if (!g) {
            g = dom.createElement('div')
            g.className = 'group'
            groupOf.set(g, group[0].parent)
            if (group.includes(cur) || group[0].parent === cur) g.classList.add('near')
            col.append(g)
          }
          const el = cardEl(card, cur, q)
          if (el.classList.contains('kept')) {
            const mark = Object.assign(dom.createElement('div'), { className: 'pin-mark' })
            marks.set(card, mark)
            g.append(mark)
            pins.push(card)
          } else g.append(el)
        }
      }
      if (skipped) col.append(hiddenNote(skipped))
      col.append(pad(), shelf('bottom'))
      if (pins.length) pinnedIn.set(col, pins)
      cols.append(col)
    }
    cols.append(spacer())
    // Start from the old scroll, so a focus change scrolls smoothly instead of jumping.
    ;[...cols.querySelectorAll<HTMLElement>('.col')].forEach((c, i) => (c.scrollTop = tops[i] ?? 0))
    // The room on the left is always there, so the first column can be dragged to the middle.
    // Without centring, the first view starts with the first column at the left edge.
    // Centring off: the first column starts at its edge (left, or right in right to left), beside
    // a minimap in a corner on that side.
    const side = settings.rtl ? 'right' : 'left'
    const room = settings.minimap && settings.minimapCorner.endsWith(side) ? settings.minimapSize + 24 : 24
    const spaced = (cols.firstElementChild as HTMLElement).offsetWidth // a spacer
    const start = settings.rtl ? cols.scrollWidth - spaced + room - cols.clientWidth : spaced - room
    cols.scrollLeft = placed || settings.centerH ? left : start
    placed = true
    status()
    // A closed editor leaves the focus on nothing: give it back to the view, so keys keep working.
    // Focus elsewhere (another pane in Obsidian) stays where it is.
    if (!editing && !labelling && (dom.activeElement === dom.body || !dom.activeElement)) root.focus({ preventScroll: true })
    drawMini()
    placePins()
    requestAnimationFrame(() => center(smooth))
  }

  /** The minimap: the tree as a small ring; the cards in sight in the columns stand out. */
  function drawMini() {
    if (miniEl.hidden) return
    mini.draw(viewRoots(), active, nums, tones, kids)
    markSeen()
  }

  let seenFrame = 0
  /** A column's top or bottom edge that holds its pinned cards out of sight on that side. It has
   *  no height, so it does not move the cards. */
  function shelf(edge: 'top' | 'bottom') {
    const el = dom.createElement('div')
    el.className = `shelf ${edge}`
    el.append(dom.createElement('div'))
    return el
  }

  let shelfFrame = 0
  /** On scroll: place the pins again, once a frame. */
  function fillShelves() {
    if (shelfFrame) return
    shelfFrame = requestAnimationFrame(() => {
      shelfFrame = 0
      placePins()
    })
  }

  /** Puts each pinned card on its column's top shelf when its place is in the upper half of the
   *  column's view, on the bottom shelf otherwise, in document order. The cards do not scroll;
   *  one moves to the other shelf when its place crosses the middle. */
  function placePins() {
    for (const [col, pins] of pinnedIn) {
      const box = col.getBoundingClientRect()
      const middle = box.top + box.height / 2
      const top: Card[] = []
      const bottom: Card[] = []
      for (const c of pins) (marks.get(c)!.getBoundingClientRect().top < middle ? top : bottom).push(c)
      let moved = false
      for (const [edge, list] of [['top', top], ['bottom', bottom]] as const) {
        const inner = col.querySelector<HTMLElement>(`.shelf.${edge} > div`)
        if (!inner) continue
        const key = list.map((c) => nums.get(c)).join(' ')
        if (inner.dataset.key === key) continue
        inner.dataset.key = key
        inner.replaceChildren(...list.map((c) => els.get(c)!))
        moved = true
      }
      // Moving the open editor takes its focus away: give it back.
      if (moved && editing && pins.includes(editing.card)) editing.ed.focus()
    }
  }

  function markSeen() {
    if (miniEl.hidden || seenFrame) return
    seenFrame = requestAnimationFrame(() => {
      seenFrame = 0
      const box = cols.getBoundingClientRect()
      const inSight = new Set<Card>()
      for (const [c, el] of els) {
        const r = el.getBoundingClientRect()
        if (r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom) inSight.add(c)
      }
      mini.seen(inSight)
      // Fade the minimap while it covers the active card or a pinned card on a shelf; the pointer
      // brings it back.
      const m = miniEl.getBoundingClientRect()
      const under = (r: DOMRect) => r.right > m.left && r.left < m.right && r.bottom > m.top && r.top < m.bottom
      const cards = [...cols.querySelectorAll<HTMLElement>('.shelf .tv-card')]
      const a = active && els.get(active)
      if (a) cards.push(a)
      miniEl.classList.toggle('covering', cards.some((c) => under(c.getBoundingClientRect())))
    })
  }

  function toggleMinimap() {
    settings = { ...settings, minimap: !settings.minimap }
    opts.onSettings?.(settings)
    render()
  }

  /** Switches between the columns and the ring view. */
  function setRing(on: boolean) {
    if (on === ringMode) return
    ringMode = on
    ringEl.hidden = !on
    cols.hidden = on
    render()
  }

  function hiddenNote(n: number) {
    return Object.assign(dom.createElement('div'), { className: 'hidden-n', textContent: `⋯ ${n} hidden` })
  }

  function spacer() {
    return Object.assign(dom.createElement('div'), { className: 'spacer' })
  }

  function applySettings() {
    root.style.setProperty('--card-w', `${settings.cardWidth}px`)
    root.style.setProperty('--fs', `${settings.fontSize}px`)
    root.style.setProperty('--gap', `${settings.cardGap}px`)
    root.style.setProperty('--col-gap', `${settings.columnGap}px`)
    root.style.setProperty('--t', `${Math.round(settings.speed * 0.6)}ms`)
    root.style.setProperty('--dim', String(settings.inactiveOpacity / 100))
    root.classList.toggle('no-num', !settings.numbers)
    root.classList.toggle('no-center', !settings.centerH)
    root.classList.toggle('rtl', settings.rtl)
    root.style.setProperty('--mini', `${settings.minimapSize}px`)
    miniEl.dataset.corner = CORNERS.includes(settings.minimapCorner) ? settings.minimapCorner : 'top-left'
  }

  /** Fold all: every card but the active one shows its title and first lines. The file does not change. */
  function toggleFoldAll() {
    settings = { ...settings, foldAll: !settings.foldAll }
    opts.onSettings?.(settings)
    render(true)
    tell(settings.foldAll ? `Fold all: the active card shows in full; ${show('shift+z')} unfolds` : 'Unfolded')
  }

  function toggleFocus() {
    settings = { ...settings, focus: !settings.focus }
    opts.onSettings?.(settings)
    render(true)
  }

  function pad() {
    const p = dom.createElement('div')
    p.className = 'pad'
    return p
  }

  function cardEl(card: Card, cur: Card, q: string): HTMLElement {
    const el = dom.createElement('div')
    el.className = `tv-card ${lv(card)}`
    if (labels(card).some((l) => keepLabels().includes(l))) el.classList.add('kept')
    tone(el, card)
    if (card === cur) el.classList.add('active')
    if (card === cur || isAncestor(card, cur) || isAncestor(cur, card)) el.classList.add('lit')
    if (hits.has(card)) el.classList.add('hit')
    if (isDeleted(card)) el.classList.add('trashed')
    if (picked.has(card)) el.classList.add('picked')
    if (editing?.card === card) {
      el.classList.add('editing')
      el.append(editing.ed.dom)
    } else {
      // Labels and the number share one row at the top right; editing labels takes a full row.
      const num = nums.get(card)
      const tags = labels(card)
      const meta = Object.assign(dom.createElement('div'), { className: 'meta' })
      if (tags.length && labelling !== card) meta.append(chips(card, tags))
      if (num) meta.append(Object.assign(dom.createElement('span'), { className: 'num', textContent: num }))
      if (meta.childElementCount) el.append(meta)
      if (labelling === card) el.append(chips(card, tags))
      const text = editText(card)
      if (text === '' || /^#{1,6} ?$/.test(text)) el.classList.add('empty')
      else {
        const md = Object.assign(dom.createElement('div'), { className: 'md' })
        el.append(md)
        // A folded card shows its title and first lines; the note below unfolds it.
        // Fold all folds every card but the active one; the fold label folds a card for good.
        const folded = tags.includes(FOLD) || (settings.foldAll && card !== cur)
        const fold = folded ? foldText(text, settings.foldLines) : null
        const drawn = renderMd(md, fold ? fold.text : text)
        if (fold?.more) {
          const note = Object.assign(dom.createElement('div'), { className: 'folded', textContent: `⋯ ${fold.more} more line${fold.more === 1 ? '' : 's'}` })
          note.addEventListener('click', (e) => {
            e.stopPropagation()
            if (tags.includes(FOLD)) toggleFold(card)
            else select(card) // fold all: the active card shows in full
          })
          el.append(note)
        }
        if (q && !q.startsWith('#') && hits.has(card)) void Promise.resolve(drawn).then(() => mark(md, q))
      }
    }
    if (editing?.card !== card && labels(card).includes(COLLAPSE) && card.children.length) {
      const n = flatten({ roots: card.children, finalNewline: false, format: doc.format }).length
      const note = Object.assign(dom.createElement('div'), { className: 'folded', textContent: `▸ ${n} card${n === 1 ? '' : 's'} under it` })
      note.addEventListener('click', (e) => {
        e.stopPropagation()
        toggleLabel(COLLAPSE, [card], 'Collapses')
      })
      el.append(note)
      el.classList.add('collapsed')
    }
    if (editing?.card !== card) mouse(el, card)
    el.addEventListener('mousedown', (e) => {
      if (editing?.card === card || (e.target as HTMLElement).closest('.edge, .more')) return
      if (editing) {
        e.preventDefault()
        // Stay in edit mode: save this card, then edit the one clicked.
        const at = clickOffset(e, card)
        const text = editText(card)
        const index = indexOf(card)
        finishEdit()
        const again = relocate(text, index)
        if (again) beginEdit(again, { cursor: at })
        return
      }
      if (e.shiftKey) e.preventDefault() // no text selection
    })
    // Select on click, not on mousedown: in focus mode a select draws the columns again, which
    // would end a drag before it starts. A drag ends without a click.
    el.addEventListener('click', (e) => {
      if (editing || (e.target as HTMLElement).closest('.edge, .more, .folded')) return
      if (isMac ? e.metaKey : e.ctrlKey) return pickToggle(card)
      if (e.shiftKey) return pickTo(card)
      select(card)
    })
    el.addEventListener('dblclick', (e) => beginEdit(card, { cursor: clickOffset(e, card) }))
    els.set(card, el)
    return el
  }

  /** Where a click lands in the card's text: the clicked text node, found in the raw text. */
  function clickOffset(e: MouseEvent, card: Card): number | undefined {
    const range = dom.caretRangeFromPoint?.(e.clientX, e.clientY)
    const node = range?.startContainer
    if (!range || !node || node.nodeType !== Node.TEXT_NODE || node.parentElement?.closest('.num, .chips')) return
    const text = editText(card)
    const at = text.indexOf(node.textContent ?? '')
    return at < 0 ? undefined : at + range.startOffset
  }

  /** `#name` matches cards with a label that starts with `name`; other text matches card text and labels. */
  function matches(card: Card, q: string): boolean {
    const tags = labels(card).map((l) => l.toLowerCase())
    if (q.startsWith('#')) return q.length > 1 && tags.some((l) => l.startsWith(q.slice(1)))
    return editText(card).toLowerCase().includes(q) || tags.some((l) => l.includes(q))
  }

  /** A label's colour: a hue from its name, so one label has one colour everywhere. */
  function hue(label: string): number {
    let h = 0
    for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) % 360
    return h
  }

  function chips(card: Card, tags: string[]): HTMLElement {
    const row = dom.createElement('div')
    row.className = 'chips'
    if (labelling !== card) {
      for (const l of tags) {
        const chip = Object.assign(dom.createElement('span'), { className: 'chip', textContent: l })
        chip.style.setProperty('--hue', String(hue(l)))
        row.append(chip)
      }
      return row
    }
    const input = Object.assign(dom.createElement('input'), {
      value: tags.join(' '),
      placeholder: 'labels, space between',
      spellcheck: false
    })
    input.addEventListener('mousedown', (e) => e.stopPropagation())
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') {
        e.preventDefault()
        saveLabels(card, input.value)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        labelling = null
        render()
      }
    })
    input.addEventListener('blur', () => setTimeout(() => labelling === card && saveLabels(card, input.value), 0))
    row.append(input)
    requestAnimationFrame(() => {
      input.focus()
      input.select()
    })
    return row
  }

  function editLabels() {
    if (!active || active.level === 0) return
    if (!active.sec) return tell(`Labels need the section format: ${show('mod+shift+s')} converts the file`)
    labelling = active
    render()
  }

  function saveLabels(card: Card, text: string) {
    labelling = null
    if (!flatten(doc).includes(card)) return render() // the file changed outside meanwhile
    const words = text.split(/[\s,]+/).filter(Boolean)
    const bad = words.filter((w) => !LABEL.test(w))
    if (words.filter((w) => LABEL.test(w)).join(' ') !== labels(card).join(' ')) {
      snapshot()
      setLabels(card, words)
      commit(card)
    }
    if (bad.length) tell(`Labels are ASCII words (a-z, 0-9, _); dropped: ${bad.join(' ')}`)
    else render()
  }

  /** A short message in the status bar; keys from show() become <kbd>. */
  function tell(text: string) {
    note = text
    status()
    setTimeout(() => {
      if (note === text) {
        note = ''
        status()
      }
    }, 4000)
  }

  /** Wraps each match of `q` in the card's text nodes in <mark>. */
  function mark(el: HTMLElement, q: string) {
    const walker = dom.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    while (walker.nextNode()) nodes.push(walker.currentNode as Text)
    for (const node of nodes) {
      const text = node.data
      const lower = text.toLowerCase()
      let i = lower.indexOf(q)
      if (i < 0) continue
      const frag = dom.createDocumentFragment()
      let from = 0
      while (i >= 0) {
        frag.append(text.slice(from, i))
        const m = dom.createElement('mark')
        m.textContent = text.slice(i, i + q.length)
        frag.append(m)
        from = i + q.length
        i = lower.indexOf(q, from)
      }
      frag.append(text.slice(from))
      node.replaceWith(frag)
    }
  }

  const glides = new WeakMap<HTMLElement, number>()

  /** Scrolls `el` to `to` in `settings.speed` ms with an ease-out, or at once. A new glide on the
   *  same element replaces the running one. The browser's smooth scroll has no duration to set. */
  function glide(el: HTMLElement, to: { top?: number; left?: number }, smooth: boolean) {
    const running = glides.get(el)
    if (running) cancelAnimationFrame(running)
    glides.delete(el)
    const top0 = el.scrollTop
    const left0 = el.scrollLeft
    const top1 = Math.max(0, Math.min(to.top ?? top0, el.scrollHeight - el.clientHeight))
    const left1 = Math.max(0, Math.min(to.left ?? left0, el.scrollWidth - el.clientWidth))
    const ms = smooth ? settings.speed : 0
    if (ms <= 0 || (top0 === top1 && left0 === left1)) {
      el.scrollTop = top1
      el.scrollLeft = left1
      return
    }
    const start = performance.now()
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms)
      const e = 1 - (1 - p) ** 3
      el.scrollTop = top0 + (top1 - top0) * e
      el.scrollLeft = left0 + (left1 - left0) * e
      if (p < 1) glides.set(el, requestAnimationFrame(step))
      else glides.delete(el)
    }
    glides.set(el, requestAnimationFrame(step))
  }

  function stopGlide(el: HTMLElement) {
    const running = glides.get(el)
    if (running) cancelAnimationFrame(running)
    glides.delete(el)
  }

  /** Scrolls each column so the active card, its ancestors and its descendants sit mid-height. */
  function center(smooth = true) {
    if (!active) return
    const d = depth(active)
    const colEls = [...cols.querySelectorAll<HTMLElement>('.col')]
    colEls.forEach((col, i) => {
      let targets: HTMLElement[] = []
      let cards: Card[]
      if (i === d) cards = [active!]
      else if (i < d) {
        let a: Card = active!
        for (let k = d; k > i; k--) a = a.parent!
        cards = [a]
      } else cards = flatten({ roots: active!.children, finalNewline: false, format: doc.format }).filter((c) => depth(c) === i)
      targets = cards.map((c) => marks.get(c) ?? els.get(c)).filter((el): el is HTMLElement => !!el)
      if (!targets.length) return
      const top = targets[0].offsetTop
      const last = targets[targets.length - 1]
      const mid = (top + last.offsetTop + last.offsetHeight) / 2
      glide(col, { top: mid - col.clientHeight / 2 }, smooth)
    })
    const col = colEls[d]
    if (!col) return
    if (settings.centerH) glide(cols, { left: col.offsetLeft - cols.clientWidth / 2 + col.offsetWidth / 2 }, smooth)
    else {
      // Scroll only as far as it takes to show the active column.
      const min = col.offsetLeft + col.offsetWidth - cols.clientWidth
      const left = Math.min(Math.max(cols.scrollLeft, min), col.offsetLeft)
      if (left !== cols.scrollLeft) glide(cols, { left }, smooth)
    }
  }

  function select(card: Card | null | undefined, record = true) {
    if (picked.size) {
      picked = new Set()
      paintPicked()
    }
    if (card) card = shown(card) // a key may reach a card out of the view (PageDown, history)
    if (!card || card === active) return
    if (record && active) {
      back.push(indexOf(active))
      if (back.length > 100) back.shift()
      ahead.length = 0
    }
    if (record) {
      // A real move ends a Tab walk; the card left and the card reached become the most recent.
      if (active) touch(active)
      touch(card)
      cycle = null
    }
    active = card
    if (settings.focus || ringMode || settings.foldAll) return render(true)
    for (const [c, el] of els) {
      el.classList.toggle('active', c === card)
      el.classList.toggle('lit', c === card || isAncestor(c, card) || isAncestor(card, c))
    }
    for (const [g, parent] of groupOf) g.classList.toggle('near', parent === card.parent || parent === card)
    status()
    drawMini()
    center()
  }

  function status() {
    bar.className = active ? `bar ${lv(active)}` : 'bar'
    if (active) tone(bar, active)
    const parts: Node[] = []
    if (active) parts.push(el('span', 'tag', nums.get(active) ?? 'TOP'), el('b', '', title(active) || 'Untitled'))
    if (settings.wordCount && active && active.level > 0) parts.push(wordInfo(active))
    if (branch) parts.push(el('span', 'tag', `branch ${nums.get(branch) ?? ''}`))
    if (picked.size) parts.push(el('span', 'tag', `${picked.size} picked`))
    const keys = editing
      ? `${show('Escape')} save · ${show('shift+Escape')} discard · ${show('mod+j')} ${show('mod+k')} ${show('mod+l')} split`
      : `${show('Enter')} edit · ${show('/')} search · ${show('?')} all keys` +
        (settings.focus ? ` · ${show('f')} focus ±${settings.buffer}` : '') +
      (zoom !== 1 ? ` · ${Math.round(zoom * 100)}%` : '') +
        (session.readOnly ? ' · read-only' : '')
    // Words follow the title: Obsidian's own status bar floats over the right end.
    bar.replaceChildren(...parts, el('span', note ? 'keys note' : 'keys', ...rich(note || keys)))
    if (query !== null) {
      const list = flatten(doc).filter((c) => hits.has(c))
      const i = active ? list.indexOf(active) : -1
      findCount.textContent = query ? (list.length ? `${i < 0 ? '–' : i + 1} / ${list.length}` : 'No results') : ''
    }
  }

  /** An element with a class and children; strings become text nodes. */
  function el(tag: string, className: string, ...kids: (string | Node)[]): HTMLElement {
    const e = dom.createElement(tag)
    if (className) e.className = className
    e.append(...kids)
    return e
  }

  /** Text with keys from show(): plain text nodes and <kbd> elements. */
  function rich(text: string): (string | Node)[] {
    return text.split(KEY).map((part, i) => (i % 2 ? el('kbd', '', part) : part)).filter((p) => p !== '')
  }

  // ---- moving the selection

  /** Cards in the active card's column, across groups. */
  function column(): Card[] {
    if (!active) return []
    const d = depth(active)
    return viewCards().filter((c) => depth(c) === d)
  }

  function step(list: Card[], dir: -1 | 1): Card | undefined {
    return active ? list[list.indexOf(active) + dir] : undefined
  }

  function history(from: number[], to: number[]) {
    const i = from.pop()
    if (i === undefined || !active) return
    to.push(indexOf(active))
    select(flatten(doc)[i], false)
  }

  // ---- search

  function openFind() {
    find.hidden = false
    findInput.focus()
    findInput.select()
    query = findInput.value
    render()
  }

  function closeFind() {
    find.hidden = true
    query = null
    findInput.blur()
    render()
  }

  /** Selects the next (1) or previous (-1) hit, or the first at or after the active card (0). */
  function jump(dir: -1 | 0 | 1) {
    const all = flatten(doc)
    const list = all.filter((c) => hits.has(c))
    if (!list.length || !active) return status()
    const here = all.indexOf(active)
    let to: Card | undefined
    if (dir === 0) to = list.find((c) => all.indexOf(c) >= here) ?? list[0]
    else if (dir === 1) to = list.find((c) => all.indexOf(c) > here) ?? list[0]
    else to = [...list].reverse().find((c) => all.indexOf(c) < here) ?? list[list.length - 1]
    select(to)
    status()
  }

  findInput.addEventListener('input', () => {
    query = findInput.value
    render()
    jump(0)
  })
  findInput.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') closeFind()
    else if (e.key === 'Enter') jump(e.shiftKey ? -1 : 1)
    else if (e.key === 'ArrowDown') jump(1)
    else if (e.key === 'ArrowUp') jump(-1)
    else return
    e.preventDefault()
  })

  // ---- editing

  function beginEdit(card = active, opts: { snap?: boolean; cursor?: number } = {}) {
    if (session.readOnly) return
    setRing(false) // cards are edited in the columns
    let snap = opts.snap ?? true
    if (!card) {
      // No card shown: an empty file, or one with only front matter. Add the first card after
      // whatever is there, in the file's format.
      snapshot()
      snap = false
      const last = doc.roots.at(-1)
      if (last) card = addSibling(doc, last, true)
      else {
        doc = parse(doc.format === 'sections' ? '<!--section: 1-->\n' : '# \n')
        card = doc.roots[0]
      }
      active = card
    }
    const target = card
    const ed = makeEditor({
      doc: dom,
      text: editText(card),
      onChange(text) {
        // Live save without parsing again, so the card does not split while typing. An outside
        // change parses the file again and moves the editor to the new card: write to that one.
        const t = editing?.ed === ed ? editing.card : target
        const old = t.raw
        t.raw = draftRaw(t, text)
        session.change(serialize(doc))
        t.raw = old
      },
      keys: bindings.filter((b) => b.when !== 'view').flatMap((b) => b.keys),
      onBlur() {
        // A re-render moves the editor and focuses it again; only a real focus move closes it.
        setTimeout(() => {
          if (editing?.ed === ed && !ed.hasFocus() && dom.hasFocus()) finishEdit()
        }, 0)
      }
    })
    ed.dom.addEventListener('dragstart', () => {
      textDrag = ed.selection()
    })
    ed.dom.addEventListener('dragend', () => {
      textDrag = null
    })
    if (snap) snapshot()
    editing = { card, ed }
    active = card
    render()
    const len = ed.value.length
    ed.focus()
    ed.select(Math.min(opts.cursor ?? cursorAt.get(firstLine(editText(card))) ?? len, len))
  }

  /** Leaves edit mode: reads the editor, then destroys it. */
  function closeEditor(): { card: Card; text: string; cursor: number } | null {
    if (!editing) return null
    const { card, ed } = editing
    editing = null
    const out = { card, text: ed.value, cursor: ed.selection().from }
    ed.destroy()
    return out
  }

  function finishEdit(): Card | null {
    const closed = closeEditor()
    if (!closed) return active
    const { card, text, cursor } = closed
    const prev = flatten(doc)[indexOf(card) - 1] ?? card.parent
    const kept = setText(doc, card, text)
    commit(kept ? card : prev)
    if (kept && active) cursorAt.set(firstLine(editText(active)), cursor)
    if (undo.length && undo[undo.length - 1].text === serialize(doc)) undo.pop()
    return active
  }

  /** Leaves edit mode and puts back the text from before it. */
  function discardEdit() {
    if (!closeEditor()) return
    const before = undo.pop()
    if (!before) return render()
    session.change(before.text)
    load(before.text, before.at)
  }

  /** Cursor for a card made by a split: after an empty heading, else at the start. */
  function splitCursor(card: Card): number {
    const head = firstLine(editText(card))
    return /^#{1,6} ?$/.test(head) ? head.length : 0
  }

  function splitOrAdd(where: 'above' | 'below' | 'child') {
    if (!editing) {
      if (where === 'child') addAndEdit((c) => addChild(doc, c))
      else addAndEdit((c) => addSibling(doc, c, where === 'below'))
      return
    }
    const { card, ed } = editing
    const at = ed.selection().from
    const { text } = closeEditor()!
    const next = split(doc, card, text, at, where)
    commit(next)
    if (active) beginEdit(active, { snap: false, cursor: splitCursor(active) })
  }

  function structural(fn: (card: Card) => Card | boolean | null) {
    if (!active) return
    snapshot()
    const card = active
    const r = fn(card)
    if (r === false) {
      undo.pop()
      return
    }
    commit(r === true ? card : r)
  }

  function undoRedo(from: typeof undo, to: typeof undo) {
    const step = from.pop()
    if (!step) return
    to.push({ text: serialize(doc), at: active ? offsetOf(doc, active) : 0 })
    session.change(step.text)
    load(step.text, step.at)
  }

  /** A new card where the active (or first picked) card is, with those cards under it; then edit
   *  it. Left blank, it stays. One undo step. */
  function addParentCard() {
    if (session.readOnly) return
    if (editing) finishEdit()
    const cards = tops()
    if (!cards.length) return
    snapshot()
    const fresh = addParent(doc, cards)
    if (!fresh) {
      undo.pop()
      return tell('Cannot go a level deeper: headings stop at 6')
    }
    commit(fresh)
    beginEdit(active, { snap: false })
  }

  function addAndEdit(make: (card: Card) => Card) {
    if (!active) return beginEdit(null)
    snapshot()
    commit(make(active))
    beginEdit(active, { snap: false })
  }

  function convert() {
    if (doc.format === 'sections') return tell('The file is in the section format already')
    structural(() => toSections(doc))
    tell('Converted: each card has a section marker now')
  }

  function setZoom(z: number) {
    zoom = Math.round(Math.min(1.6, Math.max(0.5, z)) * 10) / 10
    root.style.setProperty('--z', String(zoom))
    try {
      localStorage.setItem('md-tree-writer.zoom', String(zoom))
    } catch {}
    status()
    requestAnimationFrame(() => center(false))
  }


  // ---- mouse: edge arrows, the card menu, drag and drop

  type Zone = 'before' | 'after' | 'child' | 'merge'

  /** Runs `fn` on the card, after closing the open editor (which parses the text again). */
  function withCard(card: Card, fn: (c: Card) => void) {
    if (editing && editing.card !== card) {
      const text = editText(card)
      const index = indexOf(card)
      finishEdit()
      const again = relocate(text, index)
      if (!again) return
      card = again
    }
    select(card)
    fn(card)
  }

  function button(cls: string, text: string, tip: string): HTMLButtonElement {
    const b = Object.assign(dom.createElement('button'), { className: cls, textContent: text, title: tip })
    b.tabIndex = -1
    b.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    return b
  }

  function mouse(el: HTMLElement, card: Card) {
    if (session.readOnly) return
    const edges: [string, string, string, () => void][] = [
      ['top', '↑', 'Add card above', () => splitOrAdd('above')],
      ['bottom', '↓', 'Add card below', () => splitOrAdd('below')],
      ['right', settings.rtl ? '←' : '→', 'Add child', () => splitOrAdd('child')],
      ['left', settings.rtl ? '→' : '←', 'Add parent', () => addParentCard()]
    ]
    for (const [side, arrow, tip, run] of edges) {
      if (card.level === 0 && side !== 'bottom') continue
      const b = button(`edge ${side}`, arrow, tip)
      b.addEventListener('click', () => withCard(card, run))
      el.append(b)
    }
    const more = button('more', '⋯', 'Card actions')
    more.addEventListener('click', () => {
      const r = more.getBoundingClientRect()
      withCard(card, () => openMenu(r))
    })
    el.append(more)
    el.addEventListener('mousemove', (e) => {
      const r = el.getBoundingClientRect()
      const x = e.clientX - r.left
      const y = e.clientY - r.top
      // `right` is the child edge and `left` the parent edge; right to left mirrors them.
      const [near, far] = settings.rtl ? ['right', 'left'] : ['left', 'right']
      const edge = y < 12 ? 'top' : y > r.height - 12 ? 'bottom' : x > r.width - 14 ? far : x < 14 ? near : ''
      if (edge) el.dataset.edge = edge
      else delete el.dataset.edge
    })
    el.addEventListener('mouseleave', () => delete el.dataset.edge)

    el.draggable = !editing
    el.addEventListener('dragstart', (e) => {
      if (editing || (e.target as HTMLElement).closest('.edge, .more')) return e.preventDefault()
      dragging = card
      e.dataTransfer!.setData('text/plain', editText(card))
      e.dataTransfer!.effectAllowed = 'copyMove'
      el.classList.add('dragging')
      closeMenu()
    })
    el.addEventListener('dragend', () => {
      dragging = null
      el.classList.remove('dragging')
      clearDrop()
    })
    el.addEventListener('dragover', (e) => {
      const zone = dropZone(e, el, card)
      if (!zone) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = dragging ? 'move' : 'copy'
      if (el.dataset.drop !== zone) {
        clearDrop()
        el.dataset.drop = zone
      }
    })
    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget as Node)) delete el.dataset.drop
    })
    el.addEventListener('drop', (e) => {
      const zone = el.dataset.drop as Zone | undefined
      clearDrop()
      if (!zone) return
      e.preventDefault()
      drop(card, zone, e.dataTransfer!.getData('text/plain'))
    })
  }

  /** Top or bottom quarter: before or after; the rest: a child (the last); with Alt held: merge into it. */
  function dropZone(e: DragEvent, el: HTMLElement, target: Card): Zone | null {
    if (dragging && dragged().some((c) => c === target || isAncestor(c, target) || c.level === 0)) return null
    const r = el.getBoundingClientRect()
    const y = e.clientY - r.top
    let zone: Zone = e.altKey ? 'merge' : y < r.height / 4 ? 'before' : y > (r.height * 3) / 4 ? 'after' : 'child'
    if (target.level === 0 && (zone === 'before' || zone === 'child')) zone = 'after'
    return zone
  }

  function clearDrop() {
    for (const el of cols.querySelectorAll<HTMLElement>('[data-drop]')) delete el.dataset.drop
  }

  /** The cards a drag carries: all picked cards when the dragged card is one of them. */
  function dragged(): Card[] {
    if (!dragging) return []
    return picked.has(dragging) ? tops() : [dragging]
  }

  /** Moves the cards before or after the target or under it (last), or merges them into it.
   *  `after` goes from the last card, so their order stays. One undo step. */
  function moveCards(cards: Card[], target: Card, zone: Zone, focus: Card): boolean {
    snapshot()
    let ok = false
    for (const c of zone === 'after' ? [...cards].reverse() : cards)
      ok = (zone === 'merge' ? absorb(doc, target, c) : place(doc, c, target, zone)) || ok
    if (!ok) {
      undo.pop()
      return false
    }
    if (zone === 'merge') picked = new Set()
    commitPicked(zone === 'merge' ? target : focus)
    return true
  }

  function drop(target: Card, zone: Zone, text: string) {
    const src = dragging
    const cards = dragged()
    dragging = null
    if (src) {
      moveCards(cards, target, zone, src)
      return
    }
    if (!text.trim()) return
    let snap = true
    if (textDrag && editing) {
      // Text dragged out of the open editor: take it out there, then drop it here. One undo step.
      const { ed } = editing
      const { from, to } = textDrag
      textDrag = null
      ed.setValue(ed.value.slice(0, from) + ed.value.slice(to))
      const text = editText(target)
      const index = indexOf(target)
      finishEdit()
      const again = relocate(text, index)
      if (!again) return
      target = again
      snap = false
    } else if (editing) {
      withCard(target, () => {})
      if (!active) return
      target = active
    }
    if (snap) snapshot()
    if (zone === 'merge') {
      appendText(target, text)
      commit(target)
    } else commit(insertCard(doc, target, zone, text))
  }

  // Drag on empty space to pan: sideways moves the columns, up and down scrolls the column under
  // the pointer. Cards keep their own drag (move a card).
  cols.addEventListener('mousedown', (e) => {
    const t = e.target as HTMLElement
    if (e.button !== 0 || t.closest('.tv-card, .hidden-n, input, textarea, button, .cm-editor')) return
    e.preventDefault()
    const col = t.closest<HTMLElement>('.col')
    const x0 = e.clientX
    const y0 = e.clientY
    const left0 = cols.scrollLeft
    const top0 = col?.scrollTop ?? 0
    stopGlide(cols)
    if (col) stopGlide(col)
    cols.classList.add('panning')
    const move = (m: MouseEvent) => {
      cols.scrollLeft = left0 - (m.clientX - x0)
      if (col) col.scrollTop = top0 - (m.clientY - y0)
    }
    const up = () => {
      cols.classList.remove('panning')
      dom.removeEventListener('mousemove', move)
      dom.removeEventListener('mouseup', up)
    }
    dom.addEventListener('mousemove', move)
    dom.addEventListener('mouseup', up)
  })

  // Columns scroll while a drag nears their edges.
  cols.addEventListener('dragover', (e) => {
    const col = (e.target as HTMLElement).closest<HTMLElement>('.col')
    if (col) {
      const r = col.getBoundingClientRect()
      if (e.clientY < r.top + 60) col.scrollBy(0, -14)
      else if (e.clientY > r.bottom - 60) col.scrollBy(0, 14)
    }
    if (e.clientX < root.getBoundingClientRect().left + 60) cols.scrollBy(-14, 0)
    else if (e.clientX > root.getBoundingClientRect().right - 60) cols.scrollBy(14, 0)
  })

  /** Card actions, from the key table so menu and keys stay the same. */
  // ---- move to a card picked by name

  const ZONES: [Zone, string][] = [['before', 'Before'], ['after', 'After'], ['child', 'Inside (last)']]
  let moving: Card[] = []
  let moveList: Card[] = []
  let moveAt = 0
  let moveZone: Zone = 'after'
  const moveInput = Object.assign(dom.createElement('input'), { placeholder: 'Move to: a title or a number', spellcheck: false })
  const moveZones = Object.assign(dom.createElement('div'), { className: 'zones' })
  const moveRows = Object.assign(dom.createElement('div'), { className: 'rows' })
  mover.append(Object.assign(dom.createElement('div'), {}))
  mover.firstElementChild!.append(moveInput, moveZones, moveRows)

  function openMove() {
    if (session.readOnly || editing) return
    moving = tops()
    if (!moving.length) return
    mover.hidden = false
    moveInput.value = ''
    moveAt = 0
    drawMove()
    moveInput.focus()
  }

  function closeMove() {
    mover.hidden = true
    moving = []
    root.focus({ preventScroll: true })
  }

  function drawMove() {
    const q = moveInput.value.trim().toLowerCase()
    moveList = flatten(doc).filter(
      (c) =>
        c.level > 0 &&
        !trashed(c) &&
        !moving.some((m) => m === c || isAncestor(m, c)) &&
        (!q || (nums.get(c) ?? '').startsWith(q) || title(c).toLowerCase().includes(q))
    )
    moveAt = Math.min(moveAt, Math.max(0, moveList.length - 1))
    moveZones.replaceChildren(
      ...ZONES.map(([z, name]) => {
        const b = Object.assign(dom.createElement('button'), { className: z === moveZone ? 'on' : '', textContent: name })
        b.addEventListener('mousedown', (e) => {
          e.preventDefault()
          moveZone = z
          drawMove()
        })
        return b
      }),
      Object.assign(dom.createElement('span'), { textContent: 'Tab: place · ↑↓: card · Enter: move' })
    )
    moveRows.replaceChildren(
      ...moveList.slice(0, 500).map((c, i) => {
        const row = dom.createElement('div')
        row.className = `row ${lv(c)}${i === moveAt ? ' on' : ''}`
        row.style.paddingLeft = `${14 + (depth(c) - 1) * 14}px`
        row.append(el('span', 'num', nums.get(c) ?? ''), title(c) || 'Untitled')
        row.addEventListener('mousedown', (e) => {
          e.preventDefault()
          moveTo(c)
        })
        return row
      })
    )
    moveRows.querySelector('.on')?.scrollIntoView({ block: 'nearest' })
  }

  function moveTo(target: Card) {
    const cards = moving
    const zone = moveZone
    const name = title(target) || 'Untitled'
    closeMove()
    const focus = active && cards.includes(active) ? active : cards[0]
    if (moveCards(cards, target, zone, focus)) tell(`Moved ${zone === 'child' ? 'under' : zone} “${name}”`)
    else tell('Cannot move there')
  }

  moveInput.addEventListener('input', () => {
    moveAt = 0
    drawMove()
  })
  moveInput.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key === 'Escape') closeMove()
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      moveAt = Math.min(Math.max(moveAt + (e.key === 'ArrowDown' ? 1 : -1), 0), moveList.length - 1)
      drawMove()
    } else if (e.key === 'Tab') {
      const i = ZONES.findIndex(([z]) => z === moveZone)
      moveZone = ZONES[(i + (e.shiftKey ? ZONES.length - 1 : 1)) % ZONES.length][0]
      drawMove()
    } else if (e.key === 'Enter') {
      if (moveList[moveAt]) moveTo(moveList[moveAt])
    } else return
    e.preventDefault()
  })
  mover.addEventListener('mousedown', (e) => {
    if (e.target === mover) closeMove()
  })

  const menuItems: (string | [string, string, boolean?])[] = [
    ['Edit', 'Enter'],
    '-',
    ['Add card above', 'mod+ArrowUp'],
    ['Add card below', 'mod+ArrowDown'],
    ['Add child', 'mod+ArrowRight'],
    ['Add card after the parent', 'mod+ArrowLeft'],
    ['Add parent', 'mod+shift+ArrowLeft'],
    '-',
    ['Move up', 'alt+ArrowUp'],
    ['Move down', 'alt+ArrowDown'],
    ['Indent', 'alt+ArrowRight'],
    ['Outdent', 'alt+ArrowLeft'],
    ['Move to…', 'shift+m'],
    '-',
    ['Labels', 't'],
  ['Pin / unpin', 'p'],
    ['Fold / unfold', 'z'],
    ['Collapse / expand', 'c'],
    ['Fold all / unfold all', 'shift+z'],
    '-',
    ['Focus on this branch', 'shift+f'],
    ['Copy branch as Markdown', 'y'],
    ['Copy column as Markdown', 'shift+y'],
    '-',
    ['Merge with card above', 'mod+shift+ArrowUp'],
    ['Merge with card below', 'mod+shift+ArrowDown'],
    '-',
    ['Delete (soft) / restore', 'mod+Backspace', true],
    ['Delete for good', 'mod+shift+Backspace', true]
  ]

  function openMenu(at: DOMRect) {
    menu.replaceChildren()
    for (const item of menuItems) {
      if (item === '-') {
        menu.append(dom.createElement('hr'))
        continue
      }
      const [label, key, danger] = item as [string, string, boolean?]
      const b = Object.assign(dom.createElement('button'), { className: danger ? 'danger' : '' })
      b.append(el('span', '', label), ...rich(show(key)))
      b.addEventListener('mousedown', (e) => e.preventDefault())
      b.addEventListener('click', () => {
        closeMenu()
        ;(actions[key] ?? table.get(key)!.run)()
      })
      menu.append(b)
    }
    menu.hidden = false
    const w = menu.offsetWidth
    const h = menu.offsetHeight
    // `at` is in the window; the menu sits in the root.
    const box = root.getBoundingClientRect()
    const right = at.right - box.left
    const top = at.top - box.top
    const bottom = at.bottom - box.top
    menu.style.left = `${Math.max(8, Math.min(right - w, box.width - w - 8))}px`
    menu.style.top = `${bottom + 4 + h > box.height - 8 ? Math.max(8, top - h - 4) : bottom + 4}px`
    els.get(active!)?.querySelector('.more')?.classList.add('open')
  }

  function closeMenu() {
    if (menu.hidden) return
    menu.hidden = true
    for (const b of cols.querySelectorAll('.more.open')) b.classList.remove('open')
  }

  root.addEventListener(
    'mousedown',
    (e) => {
      if (!menu.hidden && !menu.contains(e.target as Node)) closeMenu()
    },
    on
  )

  // ---- keys: one table drives both the handler and the help panel

  type Binding = {
    group: string
    label: string
    keys: string[]
    when: 'view' | 'edit' | 'both'
    write?: boolean
    run: () => void
  }

  const sel = (card: Card | null | undefined) => () => select(card)
  const bindings: Binding[] = [
    { group: 'Move', label: 'Card above / below in the column', keys: ['ArrowUp', 'k', 'ArrowDown', 'j'], when: 'view', run: () => {} },
    { group: 'Move', label: 'Parent', keys: ['ArrowLeft', 'h', 'g'], when: 'view', run: () => select(active?.parent) },
    { group: 'Move', label: 'First child (opens a collapsed card)', keys: ['ArrowRight', 'l'], when: 'view', run: () => firstChild() },
    { group: 'Move', label: 'Next / previous in the document', keys: ['n', 'b'], when: 'view', run: () => {} },
    { group: 'Move', label: 'First / last in the group', keys: ['PageUp', 'PageDown'], when: 'view', run: () => {} },
    { group: 'Move', label: 'First / last in the column', keys: ['Home', 'End'], when: 'view', run: () => {} },
    { group: 'Move', label: 'Back / forward', keys: ['alt+j', 'alt+k'], when: 'both', run: () => {} },
    { group: 'Move', label: 'Pick more cards in the column (also shift-click; mod-click picks one); Esc clears', keys: ['shift+ArrowUp', 'shift+k', 'shift+ArrowDown', 'shift+j'], when: 'view', run: () => {} },
    { group: 'Move', label: 'Recent cards: older / newer (each card once, like Alt-Tab)', keys: ['Tab', 'shift+Tab'], when: 'view', run: () => {} },
    { group: 'Edit', label: 'Edit (cursor where it was)', keys: ['Enter'], when: 'view', write: true, run: () => beginEdit() },
    { group: 'Edit', label: 'Edit, cursor at start', keys: ['shift+Enter'], when: 'view', write: true, run: () => beginEdit(active, { cursor: 0 }) },
    { group: 'Edit', label: 'Edit at the click', keys: ['double-click'], when: 'view', run: () => {} },
    { group: 'Edit', label: 'Save', keys: ['Escape', 'mod+Enter'], when: 'edit', run: () => finishEdit() },
    { group: 'Edit', label: 'Discard changes', keys: ['shift+Escape'], when: 'edit', run: () => discardEdit() },
    { group: 'Add', label: 'Card below / above', keys: ['mod+ArrowDown', 'mod+ArrowUp'], when: 'view', write: true, run: () => {} },
    { group: 'Add', label: 'Child', keys: ['mod+ArrowRight'], when: 'view', write: true, run: () => splitOrAdd('child') },
    { group: 'Add', label: 'Card after the parent', keys: ['mod+ArrowLeft'], when: 'view', write: true, run: () => addAndEdit((c) => addAfterParent(doc, c)) },
    { group: 'Add', label: 'Parent: a new card here, with this card (or the picked cards) under it', keys: ['mod+shift+ArrowLeft'], when: 'view', write: true, run: () => addParentCard() },
    { group: 'Add', label: 'Split at cursor: below / above / child', keys: ['mod+j', 'mod+k', 'mod+l'], when: 'both', write: true, run: () => {} },
    { group: 'Change', label: 'Move up / down', keys: ['alt+ArrowUp', 'alt+ArrowDown'], when: 'view', write: true, run: () => {} },
    { group: 'Change', label: 'Indent / outdent', keys: ['alt+ArrowRight', 'alt+ArrowLeft'], when: 'view', write: true, run: () => {} },
    { group: 'Change', label: 'Merge with card above / below; picked cards: merge into the first', keys: ['mod+shift+ArrowUp', 'mod+shift+ArrowDown'], when: 'view', write: true, run: () => {} },
    { group: 'Change', label: 'Delete (soft); on a deleted card: restore', keys: ['mod+Backspace'], when: 'view', write: true, run: () => deleteCard() },
    { group: 'Change', label: 'Delete for good', keys: ['mod+shift+Backspace'], when: 'view', write: true, run: () => deleteCard(true) },
    { group: 'Change', label: 'Labels', keys: ['t'], when: 'view', write: true, run: () => editLabels() },
    { group: 'Change', label: 'Move to a card picked by name: before, after or inside', keys: ['shift+m'], when: 'view', write: true, run: () => openMove() },
    { group: 'Change', label: 'Convert the file to the section format', keys: ['mod+shift+s'], when: 'view', write: true, run: () => convert() },
    { group: 'Change', label: 'Undo / redo', keys: ['mod+z', 'mod+shift+z'], when: 'view', run: () => {} },
    { group: 'View', label: 'Search', keys: ['/'], when: 'view', run: () => openFind() },
    { group: 'View', label: 'Search (while editing: saves the card first)', keys: ['alt+f', 'mod+f'], when: 'both', run: () => openFind() },
    { group: 'View', label: 'Zoom in / out / reset', keys: ['mod+=', 'mod+-', 'mod+0'], when: 'both', run: () => {} },
    { group: 'View', label: 'Focus: the active branch and a few cards around it', keys: ['f'], when: 'view', run: () => toggleFocus() },
    { group: 'View', label: 'Focus on the branch: only this card and the cards under it; again or Esc: the whole file', keys: ['shift+f'], when: 'view', run: () => focusBranch() },
    { group: 'View', label: 'Collapse: hide the cards under it (label collapse)', keys: ['c'], when: 'view', write: true, run: () => toggleCollapse() },
    { group: 'View', label: 'Copy the branch / the column as Markdown', keys: ['y', 'shift+y'], when: 'view', run: () => {} },
  { group: 'View', label: `Fold: show the title and the first lines (label fold)`, keys: ['z'], when: 'view', write: true, run: () => toggleFold() },
    { group: 'View', label: 'Fold all: every card but the active one (the file does not change)', keys: ['shift+z'], when: 'view', run: () => toggleFoldAll() },
  { group: 'View', label: 'Pin: keep the card shown in focus mode (label pin)', keys: ['p'], when: 'view', write: true, run: () => togglePin() },
  { group: 'View', label: 'Ring: the tree as a circle, like a phylogenetic tree', keys: ['r'], when: 'view', run: () => setRing(!ringMode) },
  { group: 'View', label: 'Minimap: the tree as a small ring; click a card to go there', keys: ['m'], when: 'view', run: () => toggleMinimap() },
  { group: 'View', label: 'Keys', keys: ['?'], when: 'view', run: () => toggleHelp() }
  ]

  /** Keys whose action depends on which key of a binding was pressed. */
  const actions: Record<string, () => void> = {
    ArrowUp: () => select(step(column(), -1)),
    k: () => select(step(column(), -1)),
    ArrowDown: () => select(step(column(), 1)),
    j: () => select(step(column(), 1)),
    y: () => copyBranch(),
    'shift+y': () => copyColumn(),
    'shift+ArrowUp': () => pickTo(step(column(), -1)),
    'shift+k': () => pickTo(step(column(), -1)),
    'shift+ArrowDown': () => pickTo(step(column(), 1)),
    'shift+j': () => pickTo(step(column(), 1)),
    n: () => select(step(viewCards(), 1)),
    b: () => select(step(viewCards(), -1)),
    PageUp: () => active && select(siblings(doc, active).filter((c) => !out(c))[0]),
    PageDown: () => active && select(siblings(doc, active).filter((c) => !out(c)).at(-1)),
    Home: () => select(column()[0]),
    End: () => select(column().at(-1)),
    'alt+j': () => (editing && finishEdit(), history(back, ahead)),
    'alt+k': () => (editing && finishEdit(), history(ahead, back)),
    Tab: () => recentStep(1),
    'shift+Tab': () => recentStep(-1),
    'mod+ArrowDown': () => splitOrAdd('below'),
    'mod+ArrowUp': () => splitOrAdd('above'),
    'mod+j': () => splitOrAdd('below'),
    'mod+k': () => splitOrAdd('above'),
    'mod+l': () => splitOrAdd('child'),
    'alt+ArrowUp': () => movePicked((c) => move(doc, c, -1), -1) || structural((c) => move(doc, c, -1)),
    'alt+ArrowDown': () => movePicked((c) => move(doc, c, 1), 1) || structural((c) => move(doc, c, 1)),
    // Indent in file order: each card joins the one above; a stuck card above keeps the next one out.
    'alt+ArrowRight': () => movePicked((c) => indent(doc, c), -1) || structural((c) => indent(doc, c)),
    // Outdent from the last: each lands right after its parent, so the order stays.
    'alt+ArrowLeft': () => movePicked((c) => outdent(doc, c), 1) || structural((c) => outdent(doc, c)),
    'mod+shift+ArrowUp': () => mergePicked() || structural((c) => merge(doc, c, -1) ?? false),
    'mod+shift+ArrowDown': () => mergePicked() || structural((c) => merge(doc, c, 1) ?? false),
    'mod+z': () => undoRedo(undo, redo),
    'mod+shift+z': () => undoRedo(redo, undo),
    'mod+=': () => setZoom(zoom + 0.1),
    'mod+-': () => setZoom(zoom - 0.1),
    'mod+0': () => setZoom(1)
  }

  const table = new Map<string, Binding>()
  for (const b of bindings) for (const k of b.keys) table.set(k, b)

  /** A key event as `mod+alt+shift+key`. Letters and digits come from the physical key, since
   *  Alt changes the character on macOS; `?` and other symbols keep their character. */
  function combo(e: KeyboardEvent): string {
    const mod = isMac ? e.metaKey : e.ctrlKey
    let key = e.key
    // Alt changes the character on macOS, so letters come from the physical key, and digits too
    // when Alt is held. Without Alt a digit key keeps its character: `/` is Shift+7 on German keys.
    const code = /^Key([A-Z])$/.exec(e.code) ?? (e.altKey ? /^Digit(\d)$/.exec(e.code) : null)
    if (code) key = code[1].toLowerCase()
    else if (key === '+') key = '='
    const symbol = key.length === 1 && !/[a-z0-9]/.test(key)
    const other = isMac ? e.ctrlKey && 'ctrl' : e.metaKey && 'meta' // the modifier that is not mod: no binding uses it
    const k = [mod && 'mod', other, e.altKey && 'alt', e.shiftKey && !symbol && 'shift', key].filter(Boolean).join('+')
    return editing ? k : mirror(k)
  }

  /** Right to left: left goes deeper and right goes up, so ← → and h l swap (not while editing,
   *  where the arrows move the cursor). The key table keeps the left-to-right names. */
  function mirror(k: string): string {
    if (!settings.rtl) return k
    const swap: Record<string, string> = { ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft', h: 'l', l: 'h' }
    return k.split('+').map((p) => swap[p] ?? p).join('+')
  }

  function show(k: string): string {
    const names: Record<string, string> = isMac
      ? { mod: '⌘', alt: '⌥', shift: '⇧' }
      : { mod: 'Ctrl', alt: 'Alt', shift: 'Shift' }
    const keys: Record<string, string> = {
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Backspace: '⌫',
      PageUp: 'PgUp', PageDown: 'PgDn'
    }
    const parts = mirror(k).split('+')
    return KEY + parts.map((p) => names[p] ?? keys[p] ?? (p.length === 1 ? p.toUpperCase() : p)).join(isMac ? '' : '+') + KEY
  }

  function toggleHelp() {
    help.hidden = !help.hidden
    if (help.hidden) return
    const rows: HTMLElement[] = []
    let group = ''
    for (const b of bindings) {
      if (b.group !== group) {
        const th = el('th', '', (group = b.group))
        th.setAttribute('colspan', '2')
        rows.push(el('tr', '', th))
      }
      rows.push(el('tr', '', el('td', '', ...rich(b.keys.map(show).join(' '))), el('td', '', b.label)))
    }
    help.replaceChildren(el('div', '', el('table', '', ...rows)))
  }
  help.addEventListener('mousedown', () => toggleHelp())

  root.addEventListener('keydown', (e) => {
    if (!mover.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMove()
      }
      return
    }
    if (!menu.hidden) {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMenu()
      }
      return
    }
    if (!help.hidden) {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault()
        toggleHelp()
      }
      return
    }
    if (e.key === 'Escape' && !editing && query !== null) {
      e.preventDefault()
      return closeFind()
    }
    if (e.key === 'Escape' && !editing && picked.size) {
      e.preventDefault()
      picked = new Set()
      return paintPicked()
    }
    if (e.key === 'Escape' && !editing && branch) {
      e.preventDefault()
      return focusBranch()
    }
    if (editing) return // edit-mode keys run in the capture listener below
    const k = combo(e)
    const b = table.get(k)
    if (!b || b.when === 'edit') return
    if (b.write && session.readOnly) return
    e.preventDefault()
    ;(actions[k] ?? b.run)()
  }, on)

  // While a card is open, its keys (save, split, search, back) run before the editor's own
  // keymap sees them: CodeMirror and Obsidian bind Esc and Mod-Enter too. Other keys go on to
  // the editor.
  root.addEventListener(
    'keydown',
    (e) => {
      if (!editing || !menu.hidden || !help.hidden) return
      const k = combo(e)
      const b = table.get(k)
      if (!b || b.when === 'view') return
      e.preventDefault()
      e.stopPropagation()
      ;(actions[k] ?? b.run)()
    },
    { capture: true, signal: stop.signal }
  )

  // Scrolls in the columns (and their glides) move the minimap's marks; scroll does not bubble.
  cols.addEventListener(
    'scroll',
    () => {
      markSeen()
      fillShelves()
    },
    { capture: true, signal: stop.signal }
  )
  grow.addEventListener('click', () => setRing(true), on)

  root.addEventListener(
    'wheel',
    (e) => {
      if (!(isMac ? e.metaKey : e.ctrlKey) && !e.ctrlKey) return
      e.preventDefault()
      setZoom(zoom + (e.deltaY < 0 ? 0.1 : -0.1))
    },
    { passive: false, signal: stop.signal }
  )

  const replaced = session.onReplace((text) => {
    // An outside write (an agent, git, another tab). Keep the open editor on its card if it is
    // still there; otherwise close it.
    if (text === serialize(doc)) return
    // Cards from before the change are gone: drop what holds one. An undo step would put the
    // old text back over the outside change, so undo starts again.
    if (!mover.hidden) closeMove()
    closeMenu()
    labelling = null
    dragging = null
    anchor = null
    undo.length = 0
    redo.length = 0
    const at = active ? offsetOf(doc, active) : 0
    if (editing) {
      const head = firstLine(editing.ed.value)
      const index = indexOf(editing.card)
      const ed = editing.ed
      reparse(text)
      // The card with the same first line, nearest to where it was.
      let again: Card | undefined
      flatten(doc).forEach((c, i) => {
        if (firstLine(editText(c)) === head && (!again || Math.abs(i - index) < Math.abs(indexOf(again) - index))) again = c
      })
      if (!again) ed.destroy()
      editing = again ? { card: again, ed } : null
      active = again ?? shown(cardAt(doc, at))
      render()
      if (editing) ed.focus()
      return
    }
    load(text, at)
  })

  applySettings()
  const resized = new ResizeObserver(() => center(false))
  resized.observe(root)
  render()

  return {
    setDark: (dark: boolean) => void root.classList.toggle('dark', dark),
    setSettings(next: Partial<Settings>) {
      settings = { ...settings, ...next }
      applySettings()
      render()
    },
    focus: () => root.focus({ preventScroll: true }),
    dispose() {
      stop.abort()
      resized.disconnect()
      replaced?.dispose()
      root.replaceChildren()
      root.classList.remove('tv', 'dark', 'searching')
    }
  }
}
