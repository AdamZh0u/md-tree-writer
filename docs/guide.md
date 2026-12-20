# Guide

Every key, the file format, the code layout and the build. The [README](../README.md) has the
short version. Try it on [examples/write-in-a-tree.md](../examples/write-in-a-tree.md).

## How the file maps to cards

Two formats; the file decides which:

- **Sections** (Lineage's format): each card starts with `<!--section: 1.2-->`. The number is the
  card's place in the tree; words after it are labels: `<!--section: 1.2 todo draft-->`. Labels
  are ASCII words (`a-z`, `0-9`, `_`), since Lineage reads only those; Lineage keeps the file
  readable but drops labels when it saves. Empty files start in this format.
- **Headings**: a file with no markers. One card is one ATX heading (`#` to `######`) and the
  lines up to the next heading; a deeper heading is a child. `#` inside code fences is not a
  heading. `⌘ ⇧ S` converts the file to sections.

Text before the first card (front matter included) is the first card. Cards you do not touch
keep their exact bytes; moving a card rewrites only its marker numbers, or in the headings format
the heading levels of its subtree.

## Use

- `Tab` goes to the card you had before (keep pressing: older ones), `⇧ Tab` back to newer;
  each card is in that list once, most recent first, like Alt-Tab. `⌥ J` / `⌥ K` are back /
  forward in plain history.
- Arrows or `h j k l` move, `Enter` edits, `Esc` (or `⌘ Enter`) saves, `⇧ Esc` discards.
- The card editor is Obsidian's own editor in Live Preview (links, embeds, your editor settings
  and hotkeys). If it ever fails to open, the card uses CodeMirror with Markdown colours
  (headings in the card colours). The view's editing keys win over Obsidian hotkeys while a card is open.
- `⌘ ↓ ↑ →` add cards; while editing, `⌘ J K L` split at the cursor. `⌘ ⇧ ←` adds a parent: a
  new card where the active one is, with it (or the picked cards) under it; left blank, it stays.
- `/` searches the cards' text (not the markers); `#todo` finds cards labelled `todo`. `t` edits the active card's labels.
- `f` toggles focus mode: each column shows only the active card, its parents or its children.
  The active card's column and those to its left also show a few cards above and below (3 by
  default); the columns to its right show only the cards under it. `⋯ 12 hidden` marks what is
  hidden.
- `z` folds the active card: it shows its title and the first lines (2 by default; a setting).
  `⋯ 5 more lines` under it unfolds it. Folds are the `fold` label, so they stay in the file.
  `⇧ Z` folds all: every card but the active one, as a view setting (the file does not change).
- `c` collapses a card: the cards under it are hidden (`▸ 12 cards under it`; click it, or `→`,
  to expand). Collapses are the `collapse` label, so they stay in the file.
- `⇧ F` focuses on the branch: the active card, the cards under it, and its parents up to the
  top (one card in each column to the left);
  `⇧ F` again or `Esc` shows the whole file. Focus mode (`f`) works inside the branch.
- `⇧ M` moves the active (or picked) cards to a card picked by name or number: `Tab` switches
  between before, after and inside (as the last child); `Enter` moves.
- `y` copies the branch (the card and the cards under it), `⇧ Y` the whole column, as plain
  Markdown: the cards' text in file order, no section markers.
- After the title, the status bar shows words: the card · its branch · its parent's branch (the
  file for a top-level card); deleted cards are left out.
  Chinese and Japanese count one word per character. A setting turns it off.
- `r` shows the tree as a ring, like a phylogenetic tree: the file in the middle, one ring per
  level, leaves around the edge. Click a card to select it, double-click to edit; wheel zooms,
  drag pans. `m` shows or hides the same ring as a minimap at the top left of the columns: a shaded
  sector marks the cards in sight. The pointer names the nearest card; click goes there, press
  and drag sweeps through cards, double-click edits. Collapsed cards show no children. It fades
  while it covers the active card.
- `p` pins the active card: it gets the `pin` label and stays shown in focus mode. Which labels
  stay shown is a setting. Pinned cards never fade and do not scroll: each sits on its column's
  top edge while its place in the column is in the upper half of the view, on the bottom edge
  otherwise, and moves across when its place passes the middle. A tall one scrolls inside.
- `⌘ ⌫` deletes softly: the card moves to the end with a label of its number, as `deleted_1_2_3`.
  `⌘ ⌫` on it again restores it to that place (or the nearest one, if the tree has changed).
- `⌘ ⇧ ⌫` deletes for good, with the cards under it. `⌘ Z` undoes both. In the headings format
  (no labels) `⌘ ⌫` deletes for good too.
- Pick several cards: `⌘`-click adds or removes one, `⇧`-click or `⇧ ↑ ↓` (`⇧ J K`) picks a run
  in the column; `Esc` clears. Delete, pin, fold, `⌥ ↑ ↓ ← →` and drag act on all picked cards;
  `⌘ ⇧ ↑` merges them into the first. Each is one undo step.
- Drag on empty space to pan; the first and last columns can scroll to the middle, also with
  centring off (the view then starts with the first column at the left).
- Right to left (a setting): the top level is on the right and children go left; `←` `→` and
  `h` `l` swap, so left goes deeper. The help panel shows the swapped keys.
- A change from outside (an agent, git, sync) keeps an open editor on its card; undo starts again,
  so it cannot put the old text back over that change.
- Front matter alone is not a card: it stays in the file and is not shown.
- `⌘ =` / `⌘ -` zoom.
- Settings: the gear in the view's header (or Settings → MD Tree Writer) sets card width, font size,
  card gap, column gap, inactive opacity, lines in a folded card, card numbers, word count, right to left, minimap (on, size, corner), focus mode and its buffer, centring, and
  scroll speed (ms; 0 turns animation off). Changes show at
  once in every open view.
- Mouse: drag a card onto another card to make it a child (the last); onto its top or bottom
  quarter to put it before or after; hold `⌥` to merge it in. A dashed line shows where it lands.
  While editing, drag selected text out onto a card the same way to split it off into a new card,
  or hold `⌥` to append it.
- Move the pointer to a card's top, bottom or right border for an arrow that adds a card there;
  `⋯` at the top right opens every card action.
- Press `?` for every key. The panel and the key handler read one table in `src/view.ts`.
- Each column has a colour; the children of different parents in one column get different
  shades of it. Levels past 6 (sections have no depth limit; headings stop at 6) take level 6's
  colour. Card numbers (1.2.1) and colours are view only; the file does not change.

## Files

```
src/
  main.ts             the plugin: the view, settings, commands, the file menu
  native-editor.ts    Obsidian's editor inside an open card (internal API; CodeMirror if it fails)
  view.ts             mount(root, file, options): the column view and its keys
  tree.ts             Markdown <-> tree in both formats, and the tree operations
  editor.ts           the card editor interface, and the fallback: CodeMirror 6
  radial.ts           the ring view and the minimap: a circular dendrogram in SVG
styles.css            all styles; colours and fonts from Obsidian's theme variables
manifest.json         the plugin manifest
tools/build.mjs       bundles dist/: main.js, manifest.json, styles.css
examples/             a file to try
```

`view.ts`, `tree.ts` and `radial.ts` use no Obsidian API: `main.ts` gives `mount` the file's text
(`value`, `change`, `onReplace`), Obsidian's Markdown renderer, the card editor and the settings.
Class names in the view start with `tv-` where Obsidian already uses the plain name (`.card`,
`.menu`).

## Develop

```sh
npm install
npm run build          # dist/
npm test               # tree tests (node)
npm run typecheck
npm run lint           # the checks of the Obsidian plugin review
npm run dev            # rebuild on save
```

Once, link the build into a vault and enable the plugin:
`ln -s "$PWD/dist" <vault>/.obsidian/plugins/md-tree-writer`. CodeMirror comes from Obsidian at
run time; only `@codemirror/lang-markdown` is bundled.
