import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView, drawSelection, keymap } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/** The editor inside an open card. The view needs only these; each host may give its own
 *  (Obsidian: its native editor), and CodeMirror is the default. */
export type CardEditor = {
  readonly dom: HTMLElement
  readonly value: string
  setValue(text: string): void
  selection(): { from: number; to: number }
  select(at: number): void
  focus(): void
  hasFocus(): boolean
  destroy(): void
}

export type EditorInit = {
  doc: Document
  text: string
  onChange(text: string): void
  onBlur(): void
  /** Keys the view handles while a card is open, as `mod+alt+shift+key` (`mod` is Cmd on macOS,
   *  Ctrl elsewhere). An editor whose host has its own hotkeys keeps them from those. */
  keys: string[]
}

export type EditorFactory = (init: EditorInit) => CardEditor

const mono = 'var(--font-monospace, ui-monospace, monospace)'
const muted = 'var(--text-muted)'

/** Markdown colours from the view's theme: headings take the level colours of the cards. */
const style = HighlightStyle.define([
  { tag: t.heading1, color: 'var(--l1)', fontWeight: '650', fontSize: '1.25em' },
  { tag: t.heading2, color: 'var(--l2)', fontWeight: '650', fontSize: '1.15em' },
  { tag: t.heading3, color: 'var(--l3)', fontWeight: '650', fontSize: '1.05em' },
  { tag: t.heading4, color: 'var(--l4)', fontWeight: '650' },
  { tag: t.heading5, color: 'var(--l5)', fontWeight: '650' },
  { tag: t.heading6, color: 'var(--l6)', fontWeight: '650' },
  { tag: t.strong, fontWeight: '650' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--text-accent)' },
  { tag: t.url, color: muted, textDecoration: 'underline' },
  { tag: t.monospace, fontFamily: mono, fontSize: '.9em' },
  { tag: t.quote, color: muted, fontStyle: 'italic' },
  { tag: [t.processingInstruction, t.contentSeparator, t.meta, t.comment], color: muted }
])

const theme = EditorView.theme({
  '&': { background: 'transparent', color: 'inherit', fontSize: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.55', overflow: 'visible' },
  '.cm-content': { padding: '10px 14px 10px 13px', minHeight: '60px', caretColor: 'var(--lv)' },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--lv)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
    background: 'color-mix(in srgb, var(--lv) 25%, transparent)'
  }
})

export const codeMirrorEditor: EditorFactory = (init) => {
  const view = new EditorView({
    root: init.doc,
    state: EditorState.create({
      doc: init.text,
      extensions: [
        history(),
        drawSelection(),
        closeBrackets(),
        EditorView.lineWrapping,
        markdown({ base: markdownLanguage }),
        syntaxHighlighting(style),
        keymap.of([...closeBracketsKeymap, ...markdownKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
        theme,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) init.onChange(u.state.doc.toString())
        }),
        EditorView.domEventHandlers({
          blur: () => {
            init.onBlur()
            return false
          }
        })
      ]
    })
  })
  return {
    dom: view.dom,
    get value() {
      return view.state.doc.toString()
    },
    setValue(text) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
    },
    selection() {
      const r = view.state.selection.main
      return { from: r.from, to: r.to }
    },
    select(at) {
      const pos = Math.max(0, Math.min(at, view.state.doc.length))
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
    },
    focus: () => view.focus(),
    hasFocus: () => view.hasFocus,
    destroy: () => view.destroy()
  }
}
