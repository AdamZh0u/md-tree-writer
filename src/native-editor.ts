import { App, Component, Scope, type Modifier, type TFile } from 'obsidian'
import type { CardEditor, EditorFactory, EditorInit } from './editor'

// Obsidian's own Markdown editor, opened in a card. Obsidian has no public API for an editor
// outside a file view, so this takes the class behind embedded notes (the pattern Kanban uses).
// That class is internal and can change in any release: every step is checked, and on a failure
// the caller falls back to the bundled CodeMirror editor.

/** The internal editor: only the parts used here. */
type Native = Component & {
  app: App
  owner: Owner
  editor: { cm: CM }
  editorEl: HTMLElement
  sourceMode: boolean
  scope?: Scope
  set(text: string, clear: boolean): void
  focus(): void
  destroy(): void
  updateOptions(): void
  onUpdate(update: { docChanged: boolean }, changed: boolean): void
  onConfigChanged(key: string): void
}
type CM = {
  state: { doc: { toString(): string; length: number }; selection: { main: { from: number; to: number } } }
  hasFocus: boolean
  contentDOM: HTMLElement
  dispatch(spec: unknown): void
  focus(): void
}
type Owner = Record<string, unknown>
type NativeClass = new (app: App, el: HTMLElement, owner: Owner) => Native
/** An embedded note and the registry that makes one: only the parts used here. */
type Embed = { load(): void; unload(): void; showEditor(): void; editable: boolean; editMode?: object }
type Registry = {
  embedByExtension?: Record<string, ((ctx: { app: App; containerEl: HTMLElement; state: object }, file: null, subpath: string) => Embed | undefined) | undefined>
}

let found: NativeClass | null | undefined

/** Finds the editor class: opens an embed of an empty note, takes its editor's base class. */
function nativeClass(app: App): NativeClass | null {
  if (found !== undefined) return found
  found = null
  try {
    const registry = (app as unknown as { embedRegistry?: Registry }).embedRegistry
    const embed = registry?.embedByExtension?.md?.({ app, containerEl: createDiv(), state: {} }, null, '')
    if (!embed) return null
    embed.load()
    embed.editable = true
    embed.showEditor()
    const base = Object.getPrototypeOf(Object.getPrototypeOf(embed.editMode ?? {})) as { constructor?: unknown; buildLocalExtensions?: unknown } | null
    embed.unload()
    if (typeof base?.constructor === 'function' && typeof base.buildLocalExtensions === 'function') found = base.constructor as NativeClass
  } catch (err) {
    console.warn('md-tree-writer: no native editor, using CodeMirror', err)
  }
  return found ?? null
}

/** `mod+shift+ArrowUp` → Obsidian's modifiers and key. */
function hotkey(combo: string): { mods: Modifier[]; key: string } {
  const parts = combo.split('+')
  const key = parts.pop() || '+'
  const names: Record<string, Modifier> = { mod: 'Mod', alt: 'Alt', shift: 'Shift', ctrl: 'Ctrl' }
  return { mods: parts.map((p) => names[p]).filter(Boolean), key }
}

/** An editor factory for Obsidian's native editor in Live Preview, or null if Obsidian has none
 *  that works. `parent` owns the editors; `file` gives links and embeds their source path. */
export function nativeEditor(app: App, parent: Component, file: () => TFile | null): EditorFactory | null {
  const Base = nativeClass(app)
  if (!Base) return null

  class CardNative extends Base {
    onChange: ((text: string) => void) | null = null
    // Live Preview in cards whatever the vault's default; config changes must not reset it.
    onConfigChanged(key: string) {
      super.onConfigChanged(key)
      if (this.sourceMode) {
        this.sourceMode = false
        this.updateOptions()
      }
    }
    onUpdate(update: { docChanged: boolean }, changed: boolean) {
      super.onUpdate(update, changed)
      if (update.docChanged) this.onChange?.(this.editor.cm.state.doc.toString())
    }
  }

  return (init: EditorInit): CardEditor => {
    const dom = createDiv({ cls: 'tv-native' })
    // The owner stands in for the MarkdownView the editor expects.
    const owner: Owner = {
      app,
      get file() {
        return file()
      },
      getMode: () => 'source',
      syncScroll() {},
      onMarkdownScroll() {}
    }
    const ed = new CardNative(app, dom, owner)
    owner.editMode = ed
    owner.editor = ed.editor
    ed.sourceMode = false
    parent.addChild(ed)
    ed.set(init.text, false)
    ed.onChange = (text) => init.onChange(text)

    // The view's own keys (save, split, search…) win over Obsidian hotkeys while the card is
    // open: a match in this scope stops the search for hotkeys; returning true lets the key go
    // on to the view.
    const scope = new Scope(app.scope)
    for (const combo of init.keys) {
      const { mods, key } = hotkey(combo)
      scope.register(mods, key, () => true)
    }
    // The scope and the active editor hold while the card is open; the view closes the card when
    // the focus moves out.
    app.keymap.pushScope(scope)
    ;(app.workspace as unknown as { activeEditor: unknown }).activeEditor = owner
    const cm = ed.editor.cm
    cm.contentDOM.addEventListener('blur', () => init.onBlur())

    let gone = false
    return {
      dom,
      get value() {
        return cm.state.doc.toString()
      },
      setValue(text) {
        ed.set(text, false)
      },
      selection() {
        const { from, to } = cm.state.selection.main
        return { from, to }
      },
      select(at) {
        cm.dispatch({ selection: { anchor: Math.min(at, cm.state.doc.length) }, scrollIntoView: true })
      },
      focus() {
        cm.focus()
      },
      hasFocus() {
        return cm.hasFocus
      },
      destroy() {
        if (gone) return
        gone = true
        ed.onChange = null
        app.keymap.popScope(scope)
        const ws = app.workspace as unknown as { activeEditor: unknown }
        if (ws.activeEditor === owner) ws.activeEditor = null
        parent.removeChild(ed) // unloads it
        ed.destroy()
        dom.remove()
      }
    }
  }
}
