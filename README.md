# MD Tree Writer

[![Version](https://img.shields.io/github/manifest-json/v/AdamZh0u/md-tree-writer?label=version)](manifest.json)
[![Obsidian](https://img.shields.io/badge/Obsidian-plugin-7C3AED?logo=obsidian&logoColor=white)](#install)
[![Markdown](https://img.shields.io/badge/file-plain%20Markdown-555?logo=markdown)](#file-format)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

Write Markdown as a tree of cards: plan the outline on the left, write the text on the right.
An Obsidian plugin.

> Syntax, then, is an app that uses a tree of phrases to translate a web of thoughts into a
> string of words.
>
> — Steven Pinker, *The Sense of Style* (2014), ch. 4

![Plan in the outline on the left (claim, parts, points); write the paragraphs in the leaves on the right](docs/images/hero.png)

## Why a tree

Thoughts are a web; a text is a string of words. Writing is hard because the writer must find a
tree between the two, and keep the whole tree in mind while writing one sentence. Pinker's tree is
the tree of a sentence; the same holds for a whole text. MD Tree Writer makes that tree the place
where you write:

- **Plan in the outline.** The left columns hold the claim, its parts and the points under
  them. Change the order of ideas there, where a move is one key.
- **Write in the leaves.** The cards at the right end hold the paragraphs. Write one card at a
  time with its point in sight, so each paragraph knows what it serves.
- **Read it as a line.** The file is still one string of Markdown. Read top to bottom, it is the
  draft: the logic set in the outline keeps the language in the leaves consistent and the flow
  smooth.

The two common tools each keep one side:

| | Linear editor | Canvas (Excalidraw) | Tree of cards |
|---|---|---|---|
| Structure | in your head; the outline drifts | visible | visible: one column per level |
| Editing text | easy | text in shapes, hard to edit | each card is a small Markdown editor |
| Reorganise | cut and paste across pages | drag boxes and arrows by hand | move, merge, split cards with keys |
| Layout work | none | every box placed by hand | none: the tree places the cards |
| File | Markdown | JSON drawing | the same Markdown file |
| Becomes a draft | already is | must be rewritten | already is: read top to bottom |

## Features

- **Columns** of cards by level, coloured per level; arrows or `h j k l` to move.
- **Edit in place** in Obsidian's own editor (Live Preview, your hotkeys).
- **Split, merge, add parent**, drag and drop, move to a named card (`⇧ M`).
- **Focus**: show only the active branch (`f`), or one branch with its parents (`⇧ F`).
- **Fold and collapse**: show a card's first lines (`z`, `⇧ Z` for all), hide a subtree (`c`).
- **Labels** in the file: `pin`, `fold`, `collapse`, `todo`, any word; `#todo` searches them.
- **Soft delete** with restore to the original place; undo for everything.
- **Ring view and minimap**: the whole tree as a circular dendrogram (`r`, `m`).
- **Word count** for the card, its branch and its parent's branch.
- **Copy** a branch or a column as plain Markdown (`y`, `⇧ Y`).
- **Right to left** layout; card width, gaps, fonts and speed in settings.
- **Safe with outside changes**: agents, git and sync can write the file while you edit.

Press `?` for every key. The [guide](docs/guide.md) has the details.

### Edit a card

Obsidian's editor opens inside the card; `Esc` saves.

![Editing a card](docs/images/edit.png)

### Focus on a branch

`⇧ F` keeps one branch and its parents.

![Branch focus](docs/images/branch.png)

### Move to a named card

`⇧ M`, type part of a title, pick before, after or inside.

![Move picker](docs/images/move.png)

### Pin a card

`p` pins a card: it stays on its column's edge while you work further down, and focus mode
always shows it. The `pin` label sits in the file.

![A pinned card on the top edge of its column](docs/images/pin.png)

### Delete softly

`⌘ ⌫` moves a card to the end with a label of its old place (`deleted_2_2`), struck through.
`⌘ ⌫` on it again puts it back there; `⌘ ⇧ ⌫` deletes for good.

![A soft-deleted card at the end of the first column](docs/images/delete.png)

### Ring view

`r` shows the whole tree as a ring; `m` keeps it as a minimap beside the columns.

![Ring view](docs/images/ring.png)

## Install

Not yet in the plugin directories ([how it will be published](docs/publishing.md)).

Until then: `npm install && npm run build`, copy `dist/` to
`<vault>/.obsidian/plugins/md-tree-writer`, and enable **MD Tree Writer** in Settings → Community
plugins. Open a Markdown file with the list-tree button in its header, the file menu, or the
command "Toggle between Markdown and MD Tree Writer".

## File format

The file is the source of truth; the view changes only the cards you edit.

```markdown
<!--section: 1 pin-->
# Write in a tree

<!--section: 1.1 todo-->
Writing is hard.
```

Files with section markers use them (Lineage's format, labels after the number). Files without
use headings: one heading is one card. Example: [examples/write-in-a-tree.md](examples/write-in-a-tree.md).

## Develop

```sh
npm install
npm run build && npm run typecheck && npm test
```

The code is in `src/`, the styles in `styles.css`. See the [guide](docs/guide.md#files).

## Thanks

MD Tree Writer stands on two tools that showed how to write in a tree:

- **[Gingko Writer](https://gingkowriter.com/)** by Adriano Ferrari
  ([source](https://github.com/gingko/client)): the original tree of cards in columns, made in
  2013 to get a PhD thesis written. Its idea, a hierarchy of cards with none of them hidden, is
  the idea here.
- **[Lineage](https://github.com/ycnmhd/obsidian-lineage)** by ycnmhd: Gingko's interface inside
  Obsidian. MD Tree Writer reads and writes Lineage's section markers (`<!--section: 1.2-->`), so
  a file can move between the two plugins.

The quote is from Steven Pinker, *The Sense of Style* (2014), chapter 4, "The Web, the Tree, and
the String". No code is copied from either tool.

We hope you enjoy writing in a tree. Issues and ideas are welcome.

## License

MIT. The build bundles `@codemirror/lang-markdown` and `@lezer/markdown` (MIT).
