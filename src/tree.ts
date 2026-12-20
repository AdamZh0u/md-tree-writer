/** Markdown <-> card tree, in one of two formats:
 *  - headings: one card = one ATX heading and the lines up to the next heading.
 *  - sections: one card = one `<!--section: 1.2 label…-->` marker (Lineage's format) and the lines
 *    up to the next marker. The number gives the place in the tree; words after it are labels.
 *  Text before the first heading or marker is the preamble card (level 0). The text is the source
 *  of truth: every edit serializes the tree and parses it again. Untouched cards keep their bytes. */

export type Card = {
  level: number // 0 = preamble; headings: 1..6; sections: depth + 1
  raw: string // the card's lines joined by '\n'; the heading or marker line first
  children: Card[]
  parent: Card | null
  sec?: { labels: string[] } // set on the cards of a sections document, not on its preamble
}

export type Format = 'headings' | 'sections'
export type Doc = { roots: Card[]; finalNewline: boolean; format: Format }

const HEADING = /^(#{1,6})(?=[ \t]|$)/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Lineage reads `[\w\s]*` after the number, so labels are ASCII words. */
const MARKER = /^\s*<!--\s*section:\s*((?:\d+\.)*\d+)([\w\s]*)-->\s*$/
export const LABEL = /^\w+$/

export function headingLevel(line: string): number {
  return HEADING.exec(line)?.[1].length ?? 0
}

function lines(text: string): string[] {
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  return text === '' ? [] : body.split('\n')
}

/** An empty file starts in the sections format; a file with markers is in it. */
export function formatOf(text: string): Format {
  return text.trim() === '' || lines(text).some((l) => MARKER.test(l)) ? 'sections' : 'headings'
}

function readMarker(line: string): { number: string; labels: string[] } | null {
  const m = MARKER.exec(line)
  return m ? { number: m[1], labels: m[2].split(/\s+/).filter(Boolean) } : null
}

function writeMarker(number: string, labels: string[]): string {
  return `<!--section: ${[number, ...labels].join(' ')}-->`
}

/** A chunk of the file: one card's text, in document order. `key` names the card for merging:
 *  the heading line, or for a section its first line of text (its number changes as cards move). */
export type Chunk = { level: number; raw: string; key: string; labels?: string[] }

export function chunks(text: string): Chunk[] {
  return formatOf(text) === 'sections' ? sectionChunks(text) : headingChunks(text)
}

function sectionChunks(text: string): Chunk[] {
  const out: Chunk[] = []
  let cur: Chunk = { level: 0, raw: '', key: '' }
  let body: string[] = []
  const push = () => {
    if (cur.level === 0 && body.length === 0) return
    cur.raw = body.join('\n')
    out.push(cur)
  }
  for (const line of lines(text)) {
    const m = readMarker(line)
    if (!m) {
      body.push(line)
      continue
    }
    push()
    body = [line]
    cur = { level: m.number.split('.').length, raw: '', key: '', labels: m.labels }
  }
  push()
  for (const c of out) {
    const content = c.level ? c.raw.split('\n').slice(1) : c.raw.split('\n')
    c.key = c.level ? (content.find((l) => l.trim()) ?? '').trim() : ''
  }
  return out
}

function headingChunks(text: string): Chunk[] {
  const ls = lines(text)
  let start = 0
  if (ls[0] === '---') {
    const end = ls.findIndex((l, i) => i > 0 && (l === '---' || l === '...'))
    if (end > 0) start = end + 1
  }
  const out: { level: number; lines: string[] }[] = []
  let cur = { level: 0, lines: ls.slice(0, start) }
  let fence: string | null = null
  for (let i = start; i < ls.length; i++) {
    const line = ls[i]
    const f = FENCE.exec(line)
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null
    } else if (f) {
      fence = f[1]
    } else {
      const level = headingLevel(line)
      if (level) {
        if (cur.level > 0 || cur.lines.length > 0) out.push(cur)
        cur = { level, lines: [line] }
        continue
      }
    }
    cur.lines.push(line)
  }
  if (cur.level > 0 || cur.lines.length > 0) out.push(cur)
  return out.map((s) => ({ level: s.level, raw: s.lines.join('\n'), key: s.level ? s.lines[0] : '' }))
}

export function parse(text: string): Doc {
  const roots: Card[] = []
  const stack: Card[] = []
  const format = formatOf(text)
  for (const s of chunks(text)) {
    const card: Card = { level: s.level, raw: s.raw, children: [], parent: null }
    if (s.labels) card.sec = { labels: s.labels }
    if (s.level === 0) {
      roots.push(card)
      continue
    }
    while (stack.length && stack[stack.length - 1].level >= s.level) stack.pop()
    const parent = stack[stack.length - 1] ?? null
    card.parent = parent
    ;(parent ? parent.children : roots).push(card)
    stack.push(card)
  }
  // A section's level is its depth, whatever its number said.
  const walk = (cards: Card[], d: number) => {
    for (const c of cards) {
      if (c.sec) c.level = d
      walk(c.children, d + 1)
    }
  }
  if (format === 'sections') walk(roots, 1)
  return { roots, finalNewline: text.endsWith('\n'), format }
}

export function flatten(doc: Doc): Card[] {
  const out: Card[] = []
  const walk = (cards: Card[]) => {
    for (const c of cards) {
      out.push(c)
      walk(c.children)
    }
  }
  walk(doc.roots)
  return out
}

/** Writes each section's marker from its place in the tree and its labels. A marker that already
 *  says the same keeps its bytes. */
function renumber(doc: Doc) {
  const nums = numbers(doc)
  for (const c of flatten(doc)) {
    if (!c.sec) continue
    const [first, ...rest] = c.raw.split('\n')
    const old = readMarker(first)
    const number = nums.get(c)!
    const same = old && old.number === number && old.labels.join(' ') === c.sec.labels.join(' ')
    if (!same) c.raw = [writeMarker(number, c.sec.labels), ...(old ? rest : [first, ...rest])].join('\n')
  }
}

export function serialize(doc: Doc): string {
  renumber(doc)
  const raws = flatten(doc).map((c) => c.raw)
  return raws.join('\n') + (doc.finalNewline && raws.length ? '\n' : '')
}

/** Character offset where the card starts in serialize(doc). */
export function offsetOf(doc: Doc, card: Card): number {
  renumber(doc)
  let at = 0
  for (const c of flatten(doc)) {
    if (c === card) return at
    at += c.raw.length + 1
  }
  return -1
}

/** The card that holds the offset, after a parse. */
export function cardAt(doc: Doc, offset: number): Card | null {
  let at = 0
  let last: Card | null = null
  for (const c of flatten(doc)) {
    if (at > offset) break
    last = c
    at += c.raw.length + 1
  }
  return last
}

export function depth(card: Card): number {
  let d = 0
  for (let p = card.parent; p; p = p.parent) d++
  return d
}

export function siblings(doc: Doc, card: Card): Card[] {
  return card.parent ? card.parent.children : doc.roots
}

export function title(card: Card): string {
  if (card.sec) {
    const line = body(card).split('\n').find((l) => l.trim()) ?? ''
    return line.replace(HEADING, '').replace(/[*_`]/g, '').trim()
  }
  const first = card.raw.split('\n', 1)[0]
  return card.level ? first.replace(HEADING, '').trim() : first.trim()
}

/** The card's text without its section marker. */
function body(card: Card): string {
  if (!card.sec) return card.raw
  const i = card.raw.indexOf('\n')
  return i < 0 ? '' : card.raw.slice(i + 1)
}

function setBody(card: Card, text: string) {
  card.raw = card.sec ? card.raw.split('\n', 1)[0] + (text === '' ? '' : '\n' + text) : text
}

const trailOf = (card: Card) => /\n*$/.exec(card.raw)?.[0] ?? ''

/** The deepest heading level a card can take: sections have no limit. */
const maxDepth = (card: Card) => (card.sec ? Infinity : 6)

function setLevel(card: Card, level: number) {
  if (card.sec) {
    card.level = Math.max(1, level)
    return
  }
  const lv = Math.max(1, Math.min(6, level))
  card.raw = card.raw.replace(HEADING, '#'.repeat(lv))
  card.level = lv
}

function shift(card: Card, delta: number) {
  if (delta === 0) return
  setLevel(card, card.level + delta)
  for (const c of card.children) shift(c, delta)
}

function maxLevel(card: Card): number {
  return Math.max(card.level, ...card.children.map(maxLevel))
}

/** A blank line before the next heading, for cards that moved; the last card gets none. */
function tidy(doc: Doc, touched: Card[]) {
  const all = flatten(doc)
  const fix = new Set<Card>()
  for (const t of touched) {
    const i = all.indexOf(t)
    if (i < 0) continue
    fix.add(t)
    if (i > 0) fix.add(all[i - 1])
    let last = t
    while (last.children.length) last = last.children[last.children.length - 1]
    fix.add(last)
  }
  const end = all[all.length - 1]
  if (end) fix.add(end)
  for (const c of fix) {
    if (c === end) c.raw = c.raw.replace(/\n+$/, '')
    else if (c.raw !== '' && !c.raw.endsWith('\n')) c.raw += '\n'
  }
}

function blank(doc: Doc, level: number, parent: Card | null): Card {
  if (doc.format === 'sections') return { level, raw: writeMarker('0', []), children: [], parent, sec: { labels: [] } }
  return { level, raw: '#'.repeat(level) + ' ', children: [], parent }
}

export function addSibling(doc: Doc, card: Card, after: boolean): Card {
  const list = siblings(doc, card)
  const i = list.indexOf(card)
  if (card.level === 0 && !after) return card // the preamble stays first
  const level = card.level || 1
  const fresh = blank(doc, level, card.parent)
  list.splice(after ? i + 1 : i, 0, fresh)
  tidy(doc, [fresh])
  return fresh
}

/** A new empty card where the first card is, with the cards (in file order) moved under it.
 *  Null when one of them cannot go a level deeper (headings stop at 6). */
export function addParent(doc: Doc, cards: Card[]): Card | null {
  const first = cards[0]
  if (!first || cards.some((c) => c.level === 0 || maxLevel(c) + first.level + 1 - c.level > maxDepth(c))) return null
  const fresh = addSibling(doc, first, false)
  for (const c of cards) place(doc, c, fresh, 'child')
  return fresh
}

export function addChild(doc: Doc, card: Card, first = false): Card {
  if (card.level === 0) return addSibling(doc, card, true)
  if (card.level >= maxDepth(card)) return addSibling(doc, card, true)
  const fresh = blank(doc, card.level + 1, card)
  if (first) card.children.unshift(fresh)
  else card.children.push(fresh)
  tidy(doc, [fresh])
  return fresh
}

export function remove(doc: Doc, card: Card): Card | null {
  const list = siblings(doc, card)
  const i = list.indexOf(card)
  if (i < 0) return null // not in this document (a card from before a parse)
  list.splice(i, 1)
  const all = flatten(doc)
  if (all.length) tidy(doc, [all[all.length - 1]])
  return list[i] ?? list[i - 1] ?? card.parent
}

/** Swaps with the sibling above (-1) or below (+1). */
export function move(doc: Doc, card: Card, dir: -1 | 1): boolean {
  const list = siblings(doc, card)
  const i = list.indexOf(card)
  const j = i + dir
  if (card.level === 0 || j < 0 || j >= list.length || list[j].level === 0) return false
  ;[list[i], list[j]] = [list[j], list[i]]
  tidy(doc, [list[i], list[j]])
  return true
}

/** Becomes the last child of the sibling above. */
export function indent(doc: Doc, card: Card): boolean {
  const list = siblings(doc, card)
  const i = list.indexOf(card)
  const prev = list[i - 1]
  if (card.level === 0 || !prev || prev.level === 0) return false
  const delta = prev.level + 1 - card.level
  if (maxLevel(card) + delta > maxDepth(card)) return false
  list.splice(i, 1)
  card.parent = prev
  prev.children.push(card)
  shift(card, delta)
  tidy(doc, [card])
  return true
}

/** Becomes the sibling after its parent. */
export function outdent(doc: Doc, card: Card): boolean {
  const parent = card.parent
  if (!parent) return false
  parent.children.splice(parent.children.indexOf(card), 1)
  const list = siblings(doc, parent)
  list.splice(list.indexOf(parent) + 1, 0, card)
  card.parent = parent.parent
  shift(card, parent.level - card.level)
  tidy(doc, [card])
  return true
}

/** Replaces a card's text from the editor. A heading card without a heading line gets one;
 *  the card's trailing blank lines are kept. Returns false when the card became empty. */
export function setText(doc: Doc, card: Card, text: string): boolean {
  const trail = trailOf(card)
  let next = text.replace(/\s+$/, '')
  if (next === '' || (card.level > 0 && !card.sec && /^#{1,6}$/.test(next))) {
    // An empty card with cards under it stays (a new parent left blank): removing it would take them.
    if (card.children.length) {
      setBody(card, (card.sec ? '' : '#'.repeat(card.level)) + (trail || '\n'))
      return true
    }
    remove(doc, card)
    return false
  }
  if (card.level > 0 && !card.sec && !headingLevel(next)) next = '#'.repeat(card.level) + ' ' + next
  setBody(card, next + trail)
  return true
}

/** The card's raw text with `text` from the editor, for saving while typing: its marker and
 *  trailing blank lines stay, and nothing is checked or parsed. */
export function draftRaw(card: Card, text: string): string {
  const trail = trailOf(card)
  if (!card.sec) return text + trail
  return card.raw.split('\n', 1)[0] + (text === '' && trail === '' ? '' : '\n' + text + trail)
}

/** The text a card shows in the editor: no section marker, no trailing blank lines. */
export function editText(card: Card): string {
  const text = body(card).replace(/\s+$/, '')
  return !card.sec && /^#{1,6}$/.test(text) ? text + ' ' : text
}

/** A preamble of only front matter and blank lines: kept in the file, not shown as a card
 *  (as Lineage does; Obsidian draws front matter as nothing). */
export function isHidden(card: Card): boolean {
  if (card.level !== 0) return false
  const ls = card.raw.split('\n')
  let i = 0
  if (ls[0] === '---') {
    const end = ls.findIndex((l, k) => k > 0 && (l === '---' || l === '...'))
    if (end > 0) i = end + 1
  }
  return ls.slice(i).every((l) => l.trim() === '')
}

/** Cards in document order, without hidden ones. */
/** For each shown card, a tone from 0 to 1 for its sibling group: colours vary by it, so the
 *  children of different parents in one column get different shades of the column's colour.
 *  The tones step by the golden ratio, so groups next to each other differ; a column's first
 *  group gets 0.5, the plain colour. */
export function groupTones(doc: Doc): Map<Card, number> {
  const out = new Map<Card, number>()
  const roots = doc.roots.filter((c) => !isHidden(c))
  let groups: Card[][] = roots.length ? [roots] : []
  while (groups.length) {
    groups.forEach((g, i) => {
      const t = (0.5 + i * 0.618034) % 1
      for (const c of g) out.set(c, t)
    })
    groups = groups.flat().filter((c) => c.children.length).map((c) => c.children)
  }
  return out
}

export function shownCards(doc: Doc): Card[] {
  return flatten(doc).filter((c) => !isHidden(c))
}

export function labels(card: Card): string[] {
  return card.sec?.labels ?? []
}

/** Sets a section card's labels; words that are not ASCII words are dropped. */
export function setLabels(card: Card, next: string[]): boolean {
  if (!card.sec) return false
  card.sec.labels = [...new Set(next.filter((l) => LABEL.test(l)))]
  return true
}

/** Turns a headings document into a sections one: each card gets a marker; its text stays. */
export function toSections(doc: Doc): boolean {
  if (doc.format === 'sections') return false
  doc.format = 'sections'
  const walk = (cards: Card[], d: number) => {
    for (const c of cards) {
      if (c.level > 0) {
        c.raw = writeMarker('0', []) + '\n' + c.raw
        c.sec = { labels: [] }
        c.level = d
      }
      walk(c.children, d + 1)
    }
  }
  walk(doc.roots, 1)
  return true
}

/** Outline numbers from tree position: 1, 1.2, 1.2.1. The preamble gets none. */
export function numbers(doc: Doc): Map<Card, string> {
  const out = new Map<Card, string>()
  const walk = (cards: Card[], prefix: string) => {
    let n = 0
    for (const c of cards) {
      if (c.level === 0) continue
      const num = prefix + String(++n)
      out.set(c, num)
      walk(c.children, num + '.')
    }
  }
  walk(doc.roots, '')
  return out
}

/** A new card after the parent; a top-level card gets one after itself. */
export function addAfterParent(doc: Doc, card: Card): Card {
  return addSibling(doc, card.parent ?? card, true)
}

/** Sets a card's text: a heading card keeps text that starts with a heading, else puts it under
 *  an empty one; a section or the preamble takes the text as is. */
function fill(card: Card, text: string) {
  if (card.level === 0 || card.sec || headingLevel(text)) return setBody(card, text)
  setBody(card, '#'.repeat(card.level) + ' ' + (text ? '\n\n' + text : ''))
}

/** Splits the card's edited `text` at `at`. `below` and `child` keep the first part here and move
 *  the rest to a new card; `above` moves the first part to a new card above. Returns the card that
 *  holds the second part, for editing next. */
export function split(doc: Doc, card: Card, text: string, at: number, where: 'above' | 'below' | 'child'): Card {
  const before = text.slice(0, at).replace(/\s+$/, '')
  const after = text.slice(at).replace(/^\s+/, '').replace(/\s+$/, '')
  if (card.level === 0 && where === 'above') where = 'below'
  const fresh = where === 'child' ? addChild(doc, card, true) : addSibling(doc, card, where === 'below')
  const [first, second] = where === 'above' ? [fresh, card] : [card, fresh]
  fill(first, before)
  fill(second, after)
  tidy(doc, [first, second])
  return second
}

/** A heading line as body text: `## Title` becomes `**Title**`. */
function demote(text: string): string {
  const [head, ...rest] = text.split('\n')
  if (!headingLevel(head)) return text
  const name = head.replace(HEADING, '').trim()
  return [...(name ? [`**${name}**`] : []), ...rest].join('\n').replace(/^\n+/, '')
}

function isInside(card: Card, ancestor: Card): boolean {
  for (let p: Card | null = card; p; p = p.parent) if (p === ancestor) return true
  return false
}

function detach(doc: Doc, card: Card) {
  const list = siblings(doc, card)
  const i = list.indexOf(card)
  if (i >= 0) list.splice(i, 1)
}

/** Merges `source` into `target`: its heading becomes a bold line at the end of the target's
 *  text, and its children follow the target's children. */
export function absorb(doc: Doc, target: Card, source: Card): boolean {
  if (target === source || source.level === 0 || isInside(target, source)) return false
  // The children move up or down with the level change; headings stop at 6.
  if (source.children.length && maxLevel(source) + target.level - source.level > maxDepth(target)) return false
  const trail = trailOf(target)
  const text = source.sec ? editText(source) : demote(editText(source))
  setBody(target, editText(target) + (text ? '\n\n' + text : '') + (trail || '\n'))
  // The source's labels join the target's, but not the ones about the source alone: deleted
  // (with its old number), fold and collapse.
  const own = (l: string) => l === FOLD || l === COLLAPSE || l === DELETED || l.startsWith(DELETED + '_')
  if (target.sec && source.sec) setLabels(target, [...target.sec.labels, ...source.sec.labels.filter((l) => !own(l))])
  detach(doc, source)
  for (const c of source.children) {
    c.parent = target
    shift(c, target.level - source.level)
  }
  target.children.push(...source.children)
  tidy(doc, [target])
  return true
}

/** Merges the card into the sibling above (-1), or the sibling below into the card (+1). */
export function merge(doc: Doc, card: Card, dir: -1 | 1): Card | null {
  const list = siblings(doc, card)
  const i = list.indexOf(card)
  const [target, source] = dir < 0 ? [list[i - 1], card] : [card, list[i + 1]]
  if (!target || !source) return null
  return absorb(doc, target, source) ? target : null
}

type Where = 'before' | 'after' | 'child'

/** Where a card can go next to `target`: the preamble takes no card before it and no children. */
function fit(target: Card, where: Where): Where {
  return target.level === 0 ? 'after' : where
}

/** Moves the card and its subtree before or after the target, or to the end of its children. */
export function place(doc: Doc, card: Card, target: Card, where: Where): boolean {
  where = fit(target, where)
  if (card === target || card.level === 0 || isInside(target, card)) return false
  const level = where === 'child' ? target.level + 1 : target.level || 1
  if (maxLevel(card) + level - card.level > maxDepth(card)) return false
  detach(doc, card)
  if (where === 'child') {
    target.children.push(card)
    card.parent = target
  } else {
    const list = siblings(doc, target)
    list.splice(list.indexOf(target) + (where === 'after' ? 1 : 0), 0, card)
    card.parent = target.parent
  }
  shift(card, level - card.level)
  tidy(doc, [card])
  return true
}

/** A new card with `text` before or after the target, or as its last child. */
export function insertCard(doc: Doc, target: Card, where: Where, text: string): Card {
  where = fit(target, where)
  const fresh = where === 'child' ? addChild(doc, target) : addSibling(doc, target, where === 'after')
  fill(fresh, text.replace(/\s+$/, ''))
  tidy(doc, [fresh])
  return fresh
}

/** Adds `text` to the end of the card's own text. */
export function appendText(card: Card, text: string) {
  const trail = trailOf(card)
  setBody(card, editText(card) + '\n\n' + text.replace(/\s+$/, '') + trail)
}

/** The label a deleted card gets. With the number the card had, as in `deleted_1_2_3`, a restore
 *  puts it back there (labels are ASCII words, so `_` stands for `.`). */
export const DELETED = 'deleted'

function deletedLabel(card: Card): string | undefined {
  return labels(card).find((l) => l === DELETED || l.startsWith(DELETED + '_'))
}

export function isDeleted(card: Card): boolean {
  return deletedLabel(card) !== undefined
}

/** The label of a folded card: it shows its title and the first lines of its text. */
export const FOLD = 'fold'

/** The label of a collapsed card: the cards under it are not shown. */
export const COLLAPSE = 'collapse'

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu

/** Words in Markdown text, as word processors count them: each Chinese or Japanese character is
 *  one word; other runs of letters and digits are one each. HTML comments and link targets are
 *  left out. */
export function words(text: string): number {
  const plain = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\]\([^)]*\)/g, ']').replace(/https?:\/\/\S+/g, ' ')
  const cjk = plain.match(CJK)?.length ?? 0
  const rest = plain.replace(CJK, ' ').match(/[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu)?.length ?? 0
  return cjk + rest
}

/** A folded card's text: the heading (if the text starts with one) and the next `n` lines that
 *  are not blank. A code fence left open is closed. `more`: the non-blank lines left out. */
export function foldText(text: string, n: number): { text: string; more: number } {
  const lines = text.split('\n')
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  if (i < lines.length && HEADING.test(lines[i])) i++
  let kept = 0
  let end = i
  for (; end < lines.length && kept < n; end++) if (lines[end].trim()) kept++
  const more = lines.slice(end).filter((l) => l.trim()).length
  const out = lines.slice(0, end)
  const fences = out.filter((l) => /^\s*(```|~~~)/.test(l)).length
  if (fences % 2) out.push('```')
  return { text: out.join('\n').replace(/\s+$/, ''), more }
}

/** Deletes softly: the card keeps its text and children, gets the label `deleted_<its number>`
 *  and moves to the end of the document as a top-level card. Only in the sections format (labels
 *  live in the marker). `at`: the number to record, when several cards go at once. Returns the
 *  card to select next, or false when it cannot. */
export function trash(doc: Doc, card: Card, at = numbers(doc).get(card)): Card | false {
  if (!card.sec) return false
  const list = siblings(doc, card)
  const i = list.indexOf(card)
  const next = list[i + 1] ?? list[i - 1] ?? card.parent ?? card
  setLabels(card, [...labels(card), at ? `${DELETED}_${at.replace(/\./g, '_')}` : DELETED])
  const last = doc.roots[doc.roots.length - 1]
  if (last !== card && !place(doc, card, last, 'after')) return false
  return next === card ? card : next
}

/** Undoes a soft delete: drops the label and puts the card back at the number it had. When the
 *  tree has changed, the nearest place: the last child of the deepest card on that path that
 *  is still there. A plain `deleted` label (no number) leaves the card where it is. */
export function restore(doc: Doc, card: Card): boolean {
  const label = deletedLabel(card)
  if (!label) return false
  setLabels(card, labels(card).filter((l) => l !== label))
  const path = label.split('_').slice(1).map(Number)
  let parent: Card | null = null
  for (const [d, n] of path.entries()) {
    const list: Card[] = (parent ? parent.children : doc.roots).filter((c) => c.level > 0 && c !== card && !isDeleted(c))
    const at: Card | undefined = list[n - 1]
    if (d === path.length - 1 && at) return place(doc, card, at, 'before')
    if (!at) {
      if (parent) return place(doc, card, parent, 'child')
      return list.length ? place(doc, card, list[list.length - 1], 'after') : true
    }
    parent = at
  }
  return parent ? place(doc, card, parent, 'child') : true
}

