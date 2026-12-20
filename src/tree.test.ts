import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupTones, foldText, draftRaw, words, remove, addParent, type Card, trash, restore, isDeleted, isHidden, shownCards, editText, labels, setLabels, toSections, absorb, addAfterParent, appendText, insertCard, place, addChild, addSibling, flatten, indent, merge, move, numbers, outdent, parse, serialize, setText, split, title } from './tree'

const SAMPLE = `---
tags: [a]
---
Intro line.

# One
Body one.

\`\`\`sh
# not a heading
\`\`\`

## One.A
a

### One.A.i
deep
# Two
two
`

test('round-trips text byte for byte', () => {
  for (const t of [SAMPLE, '', '\n', '# A', '# A\n', 'no headings\n', '#hashtag\n# A\n#'])
    assert.equal(serialize(parse(t)), t)
})

test('builds the tree from headings, skipping code fences', () => {
  const doc = parse(SAMPLE)
  assert.deepEqual(doc.roots.map(title), ['---', 'One', 'Two'])
  assert.deepEqual(doc.roots[1].children.map(title), ['One.A'])
  assert.deepEqual(doc.roots[1].children[0].children.map(title), ['One.A.i'])
  assert.ok(doc.roots[1].raw.includes('# not a heading'))
})

test('indent and outdent change heading levels of the subtree', () => {
  const doc = parse('# A\n\n# B\n\n## B1\n')
  const b = doc.roots[1]
  assert.ok(indent(doc, b))
  assert.equal(serialize(doc), '# A\n\n## B\n\n### B1\n')
  assert.ok(outdent(doc, b))
  assert.equal(serialize(doc), '# A\n\n# B\n\n## B1\n')
})

test('move swaps siblings and keeps a blank line between cards', () => {
  const doc = parse('# A\ntext\n# B\nb')
  assert.ok(move(doc, doc.roots[1], -1))
  assert.equal(serialize(doc), '# B\nb\n\n# A\ntext')
  assert.equal(move(doc, doc.roots[0], -1), false)
})

test('new cards get a heading at the right level', () => {
  const doc = parse('# A\n')
  const child = addChild(doc, doc.roots[0])
  assert.ok(setText(doc, child, 'Child'))
  const sib = addSibling(doc, doc.roots[0], true)
  assert.ok(setText(doc, sib, '# B\nbody'))
  assert.equal(serialize(parse(serialize(doc))), '# A\n\n## Child\n\n# B\nbody\n')
  assert.deepEqual(flatten(parse(serialize(doc))).map(title), ['A', 'Child', 'B'])
})

test('an emptied card is removed', () => {
  const doc = parse('# A\n\n# B\n')
  assert.equal(setText(doc, doc.roots[1], '  '), false)
  assert.equal(serialize(doc), '# A\n')
})

test('numbers cards by tree position, skipping the preamble', () => {
  const doc = parse('intro\n# A\n## A1\n### x\n## A2\n# B\n')
  const nums = numbers(doc)
  assert.deepEqual(flatten(doc).map((c) => nums.get(c) ?? ''), ['', '1', '1.1', '1.1.1', '1.2', '2'])
})

test('split below keeps the first part and moves the rest under an empty heading', () => {
  const doc = parse('# A\none\n\ntwo\n')
  const text = '# A\none\n\ntwo'
  const fresh = split(doc, doc.roots[0], text, text.indexOf('two'), 'below')
  assert.equal(fresh.raw, '# \n\ntwo')
  assert.equal(serialize(doc), '# A\none\n\n# \n\ntwo\n')
})

test('split above moves the first part to a new card above', () => {
  const doc = parse('# A\n\n# B\nb1\nb2\n')
  const text = '# B\nb1\nb2'
  const here = split(doc, doc.roots[1], text, text.indexOf('b2'), 'above')
  assert.equal(here, doc.roots[2])
  assert.equal(serialize(parse(serialize(doc))), '# A\n\n# B\nb1\n\n# \n\nb2\n')
})

test('split child puts the new card first among the children', () => {
  const doc = parse('# A\nx\n## A1\n')
  const fresh = split(doc, doc.roots[0], '# A\nx', 3, 'child')
  assert.equal(doc.roots[0].children[0], fresh)
  assert.deepEqual(flatten(parse(serialize(doc))).map(title), ['A', '', 'A1'])
})

test('merge joins siblings and demotes the merged heading', () => {
  const doc = parse('# A\na\n\n# B\nb\n\n## B1\n')
  const target = merge(doc, doc.roots[1], -1)
  assert.equal(target, doc.roots[0])
  assert.equal(serialize(parse(serialize(doc))), '# A\na\n\n**B**\nb\n\n## B1\n')
  assert.equal(merge(doc, doc.roots[0], -1), null)
})

test('add after parent', () => {
  const doc = parse('# A\n## A1\n# B\n')
  const fresh = addAfterParent(doc, doc.roots[0].children[0])
  assert.equal(doc.roots[1], fresh)
  assert.equal(fresh.level, 1)
})

test('place moves a subtree anywhere and fixes its heading levels', () => {
  const doc = parse('# A\n\n## A1\n\n### x\n\n# B\n')
  const a1 = doc.roots[0].children[0]
  assert.ok(place(doc, a1, doc.roots[1], 'child'))
  assert.equal(serialize(parse(serialize(doc))), '# A\n\n# B\n\n## A1\n\n### x\n')
  assert.ok(place(doc, a1, doc.roots[0], 'before'))
  assert.equal(serialize(parse(serialize(doc))), '# A1\n\n## x\n\n# A\n\n# B\n')
})

test('place refuses a drop into its own subtree', () => {
  const doc = parse('# A\n## A1\n')
  assert.equal(place(doc, doc.roots[0], doc.roots[0].children[0], 'child'), false)
  assert.equal(place(doc, doc.roots[0], doc.roots[0], 'after'), false)
})

test('absorb merges any card into another', () => {
  const doc = parse('# A\na\n\n# B\n\n## B1\nb1\n\n### deep\n')
  const b1 = doc.roots[1].children[0]
  assert.ok(absorb(doc, doc.roots[0], b1))
  assert.equal(serialize(parse(serialize(doc))), '# A\na\n\n**B1**\nb1\n\n## deep\n\n# B\n')
})

test('insertCard and appendText put dropped text in place', () => {
  const doc = parse('intro\n\n# A\n')
  insertCard(doc, doc.roots[1], 'child', 'dropped')
  insertCard(doc, doc.roots[0], 'before', 'top') // nothing goes before the preamble
  appendText(doc.roots[2], 'more')
  assert.deepEqual(flatten(parse(serialize(doc))).map(title), ['intro', '', 'A', ''])
  assert.ok(serialize(doc).includes('# A\n\nmore'))
})

// ---- sections format

const SEC = `---
tags: [a]
---

<!--section: 1-->
# Root
intro

<!--section: 1.1 todo draft-->
child one

<!--section: 1.1.1-->
deep
<!--section: 1.2-->
**child two**

<!--section: 2-->
second root
`

test('sections: round-trips text byte for byte', () => {
  for (const t of [SEC, '<!--section: 1-->', '<!--section: 1-->\n<!--section: 2-->\n', '<!-- section: 1 -->\nx\n'])
    assert.equal(serialize(parse(t)), t)
})

test('sections: builds the tree from numbers and reads labels', () => {
  const doc = parse(SEC)
  assert.equal(doc.format, 'sections')
  assert.deepEqual(doc.roots.map(title), ['---', 'Root', 'second root'])
  const [one, two] = doc.roots[1].children
  assert.deepEqual([title(one), title(two)], ['child one', 'child two'])
  assert.deepEqual(labels(one), ['todo', 'draft'])
  assert.deepEqual(one.children.map(title), ['deep'])
  assert.equal(editText(one), 'child one')
})

test('sections: moving renumbers markers and keeps headings in the text', () => {
  const doc = parse(SEC)
  const two = doc.roots[1].children[1]
  assert.ok(indent(doc, two))
  const out = serialize(doc)
  assert.ok(out.includes('<!--section: 1.1.2-->\n**child two**'))
  assert.ok(out.includes('<!--section: 1.1 todo draft-->\nchild one'))
  assert.ok(outdent(doc, doc.roots[1].children[0]))
  assert.ok(serialize(doc).includes('<!--section: 2 todo draft-->\nchild one'))
  assert.ok(serialize(doc).includes('# Root'))
})

test('sections: new cards and edits need no heading', () => {
  const doc = parse(SEC)
  const fresh = addChild(doc, doc.roots[2])
  assert.ok(setText(doc, fresh, 'plain text'))
  assert.ok(serialize(doc).endsWith('<!--section: 2-->\nsecond root\n\n<!--section: 2.1-->\nplain text\n'))
  assert.ok(setText(doc, doc.roots[1], 'new root text'))
  assert.ok(serialize(doc).includes('<!--section: 1-->\nnew root text\n\n<!--section: 1.1'))
})

test('sections: labels are ASCII words; others are dropped', () => {
  const doc = parse(SEC)
  const card = doc.roots[2]
  assert.ok(setLabels(card, ['idea', 'idea', 'to-do', '待办', 'v2']))
  assert.ok(serialize(doc).includes('<!--section: 2 idea v2-->\nsecond root'))
  assert.equal(setLabels(parse('# A').roots[0], ['x']), false)
})

test('an empty file starts in the sections format', () => {
  assert.equal(parse('').format, 'sections')
  assert.equal(parse('# A').format, 'headings')
})

test('toSections adds a marker to each card and keeps its text', () => {
  const doc = parse('intro\n\n# A\n\n## B\nb\n')
  assert.ok(toSections(doc))
  assert.equal(serialize(doc), 'intro\n\n<!--section: 1-->\n# A\n\n<!--section: 1.1-->\n## B\nb\n')
  assert.equal(serialize(parse(serialize(doc))), serialize(doc))
})

test('a preamble of only front matter is hidden; one with text is shown', () => {
  assert.equal(isHidden(parse(SEC).roots[0]), true)
  assert.equal(isHidden(parse('---\na: 1\n---\n\n# A\n').roots[0]), true)
  assert.equal(isHidden(parse('---\na: 1\n---\nintro\n# A\n').roots[0]), false)
  assert.equal(isHidden(parse('\n\n# A\n').roots[0]), true)
  assert.deepEqual(shownCards(parse(SEC)).map(title), ['Root', 'child one', 'deep', 'child two', 'second root'])
})

test('trash labels the card and moves it, with its children, to the end', () => {
  const doc = parse(SEC)
  const one = doc.roots[1].children[0] // child one, with child "deep"
  const next = trash(doc, one)
  assert.ok(next)
  assert.equal(title(next as Card), 'child two')
  const out = serialize(doc)
  assert.ok(out.endsWith('<!--section: 3 todo draft deleted_1_1-->\nchild one\n\n<!--section: 3.1-->\ndeep\n'), out)
  assert.ok(out.includes('child one') && out.includes('deep'))
  assert.equal(trash(parse('# A\n# B\n'), parse('# A\n').roots[0]), false)
})

test('absorb keeps the source labels except its own state; refuses past heading level 6', () => {
  const doc = parse('<!--section: 1 todo-->\nA\n<!--section: 2 deleted_3 fold draft-->\nB\n')
  assert.equal(absorb(doc, doc.roots[0], doc.roots[1]), true)
  assert.deepEqual(labels(doc.roots[0]), ['todo', 'draft'])
  // G has a child; merged into F (level 6) the child would need level 7.
  const h = parse('###### F\n# G\n## G1\n')
  assert.equal(absorb(h, h.roots[0], h.roots[1]), false)
})

test('addParent puts the cards under a new card at the first one\'s place; a blank parent stays', () => {
  const doc = parse('<!--section: 1-->\nA\n<!--section: 2-->\nB\n<!--section: 3-->\nC\n')
  const fresh = addParent(doc, [doc.roots[1], doc.roots[2]])!
  assert.ok(fresh)
  assert.deepEqual(doc.roots.map(title), ['A', ''])
  assert.deepEqual(fresh.children.map(title), ['B', 'C'])
  assert.equal(setText(doc, fresh, ''), true)
  assert.equal(serialize(doc).replace(/\n+/g, '|'), '<!--section: 1-->|A|<!--section: 2-->|<!--section: 2.1-->|B|<!--section: 2.2-->|C|')
  const h = parse('# A\n## B\n')
  const p = addParent(h, [h.roots[0]])!
  assert.equal(setText(h, p, 'Top'), true)
  assert.equal(serialize(h).replace(/\n+/g, '|'), '# Top|## A|### B|')
})

test('remove and place ignore a card from another parse', () => {
  const a = parse(SEC)
  const b = parse(SEC)
  const before = serialize(a)
  assert.equal(remove(a, b.roots[1]), null)
  assert.equal(serialize(a), before)
})

test('words counts CJK characters one each and other words by runs', () => {
  assert.equal(words('Hello, world'), 2)
  assert.equal(words('# 引言 Intro'), 3)
  assert.equal(words("don't [see this](http://a.b/c) <!--section: 1.2-->"), 3)
  assert.equal(words('数据 2019–2023'), 4)
})

test('restore puts a trashed card back at its number, or the nearest place', () => {
  const doc = parse(SEC)
  const before = serialize(doc)
  const one = doc.roots[1].children[0]
  trash(doc, one)
  assert.equal(isDeleted(one), true)
  assert.equal(restore(doc, one), true)
  assert.equal(serialize(doc).replace(/\n+/g, '\n'), before.replace(/\n+/g, '\n')) // tidy may add a blank line
  // Its parent gone: it goes after the last card at the top.
  const doc2 = parse(SEC)
  const card = doc2.roots[1].children[0]
  trash(doc2, card)
  setLabels(card, labels(card).map((l) => l.replace('deleted_1_1', 'deleted_9_1')))
  restore(doc2, card)
  assert.equal(numbers(doc2).get(card), '3')
  assert.equal(isDeleted(card), false)
})

test('draftRaw keeps the section marker and trailing lines while typing', () => {
  const doc = parse(SEC)
  const one = doc.roots[1].children[0]
  assert.equal(draftRaw(one, 'typing'), '<!--section: 1.1 todo draft-->\ntyping\n')
  assert.equal(draftRaw(parse('# A\n\n# B').roots[0], '# A2'), '# A2\n')
})

test('foldText keeps the heading and the first n lines', () => {
  const text = '## Title\n\nOne\n\nTwo\nThree\n- four'
  assert.deepEqual(foldText(text, 2), { text: '## Title\n\nOne\n\nTwo', more: 2 })
  assert.deepEqual(foldText(text, 0), { text: '## Title', more: 4 })
  assert.deepEqual(foldText(text, 9), { text, more: 0 })
  assert.deepEqual(foldText('Plain first\nsecond', 1), { text: 'Plain first', more: 1 })
  assert.deepEqual(foldText('# T\n```\ncode\nmore', 2), { text: '# T\n```\ncode\n```', more: 1 })
})

test('groupTones: one tone per sibling group, 0.5 for the first group of a column', () => {
  const doc = parse('# A\n## A1\n## A2\n# B\n## B1\n')
  const t = groupTones(doc)
  const [a, b] = doc.roots
  assert.equal(t.get(a), 0.5)
  assert.equal(t.get(b), 0.5)
  assert.equal(t.get(a.children[0]), t.get(a.children[1]))
  assert.equal(t.get(a.children[0]), 0.5)
  assert.notEqual(t.get(b.children[0]), 0.5)
})
