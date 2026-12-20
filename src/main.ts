import {
  App,
  Component,
  Keymap,
  MarkdownRenderer,
  MarkdownView,
  Modal,
  Plugin,
  PluginSettingTab,
  Setting,
  type SettingDefinition,
  type SettingDefinitionItem,
  TextFileView,
  requireApiVersion,
  TFile,
  WorkspaceLeaf
} from 'obsidian'
import { codeMirrorEditor, type EditorFactory } from './editor'
import { CORNERS, DEFAULTS, mount, type Corner, type Settings, type View } from './view'
import { nativeEditor } from './native-editor'

const VIEW = 'md-tree-writer'

/** A Markdown file shown as card columns. The core view does the work; this class gives it the
 *  file text, saves what it changes, and passes on changes made outside (another pane, sync, git). */
class TreeView extends TextFileView {
  private view: View | null = null
  private replace = new Set<(text: string) => void>()
  private md = new Component()

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: TreeWriterPlugin
  ) {
    super(leaf)
  }

  /** Applies changed settings to the open view. */
  apply(settings: Settings) {
    this.view?.setSettings(settings)
  }

  getViewType() {
    return VIEW
  }

  getDisplayText() {
    return this.file?.basename ?? 'MD Tree Writer'
  }

  getIcon() {
    return 'list-tree'
  }

  async onOpen() {
    this.addAction('settings', 'MD Tree Writer settings', () => new SettingsModal(this.app, this.plugin).open())
    this.addAction('file-text', 'Open as Markdown', () => openAs(this.leaf, 'markdown'))
    this.registerEvent(this.app.workspace.on('css-change', () => this.view?.setDark(isDark())))
    this.registerDomEvent(this.contentEl, 'click', (e) => {
      const link = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.internal-link')
      if (!link) return
      e.preventDefault()
      const href = link.dataset.href ?? link.getAttr('href') ?? ''
      void this.app.workspace.openLinkText(href, this.file?.path ?? '', Keymap.isModEvent(e))
    })
  }

  async onClose() {
    this.unmount()
  }

  getViewData() {
    return this.data
  }

  setViewData(data: string, clear: boolean) {
    if (clear || !this.view) return this.remount()
    // The file changed outside this view. Obsidian has set this.data already, merged with edits
    // not yet saved; the view only needs the new text.
    for (const h of this.replace) h(data)
  }

  clear() {
    this.unmount()
  }

  private unmount() {
    this.view?.dispose()
    this.view = null
    this.replace.clear()
    this.md.unload()
    this.md = new Component()
  }

  private remount() {
    this.unmount()
    this.md.load()
    const read = () => this.data
    const root = this.contentEl.createDiv()
    this.view = mount(
      root,
      {
        get value() {
          return read()
        },
        readOnly: false,
        change: (text) => {
          this.data = text
          this.requestSave()
        },
        onReplace: (handler) => {
          this.replace.add(handler)
          return { dispose: () => this.replace.delete(handler) }
        }
      },
      {
        markdown: (el, text) => MarkdownRenderer.render(this.app, text, el, this.file?.path ?? '', this.md),
        editor: this.editor(),
        settings: this.plugin.settings,
        onSettings: (next) => void this.plugin.update(next)
      }
    )
    this.view.setDark(isDark())
    this.view.focus()
  }

  /** Obsidian's editor in cards when it works; else, or if it fails to open, CodeMirror. */
  private editor(): EditorFactory {
    const native = nativeEditor(this.app, this.md, () => this.file)
    if (!native) return codeMirrorEditor
    return (init) => {
      try {
        return native(init)
      } catch (err) {
        console.warn('md-tree-writer: native editor failed, using CodeMirror', err)
        return codeMirrorEditor(init)
      }
    }
  }
}

const isDark = () => activeDocument.body.classList.contains('theme-dark')

function openAs(leaf: WorkspaceLeaf, type: 'markdown' | typeof VIEW) {
  const file = (leaf.view as { file?: TFile | null }).file
  if (!file) return
  void leaf.setViewState({ type, state: { file: file.path }, active: true })
}

type NumKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings]
type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]
type Field =
  | { type: 'slider'; key: NumKey; name: string; desc: string; min: number; max: number; step: number }
  | { type: 'toggle'; key: BoolKey; name: string; desc: string }
  | { type: 'dropdown'; key: 'minimapCorner'; name: string; desc: string; options: Record<string, string> }
  | { type: 'text'; key: 'keep'; name: string; desc: string }

/** The settings, in groups. One list for both forms: the view's settings button and Obsidian's settings. */
const FIELDS: { heading: string; items: Field[] }[] = [
  {
    heading: 'Cards',
    items: [
      { type: 'slider', key: 'cardWidth', name: 'Card width', desc: 'Width of one column, in pixels.', min: 240, max: 900, step: 10 },
      { type: 'slider', key: 'fontSize', name: 'Font size', desc: 'In pixels.', min: 10, max: 24, step: 1 },
      { type: 'slider', key: 'cardGap', name: 'Gap between cards', desc: 'In pixels.', min: 0, max: 40, step: 1 },
      { type: 'slider', key: 'columnGap', name: 'Gap between columns', desc: 'In pixels.', min: 0, max: 120, step: 2 },
      { type: 'slider', key: 'inactiveOpacity', name: 'Inactive card opacity', desc: 'Cards off the active branch, in percent.', min: 5, max: 100, step: 5 },
      { type: 'slider', key: 'foldLines', name: 'Lines in a folded card', desc: 'Lines a folded card shows below its title. Z folds and unfolds a card.', min: 0, max: 20, step: 1 },
      { type: 'toggle', key: 'numbers', name: 'Card numbers', desc: 'Show 1.2.1 on each card. View only; the file does not change.' },
      { type: 'toggle', key: 'rtl', name: 'Right to left', desc: 'Columns run from right to left: the top level on the right. ← and → swap.' },
      { type: 'toggle', key: 'wordCount', name: 'Word count', desc: "Show the words of the active card, its branch and its parent's branch in the status bar." }
    ]
  },
  {
    heading: 'Minimap',
    items: [
      { type: 'toggle', key: 'minimap', name: 'Minimap', desc: 'Show the tree as a small ring in a corner. Click a card in it to go there. Key: m.' },
      { type: 'slider', key: 'minimapSize', name: 'Minimap size', desc: 'Width and height, in pixels.', min: 120, max: 400, step: 10 },
      {
        type: 'dropdown',
        key: 'minimapCorner',
        name: 'Minimap corner',
        desc: 'Where the minimap sits on the columns.',
        options: Object.fromEntries(CORNERS.map((k) => [k, k.replace('-', ' ')]))
      }
    ]
  },
  {
    heading: 'Focus',
    items: [
      { type: 'toggle', key: 'foldAll', name: 'Fold all', desc: 'Every card but the active one shows its title and first lines. The file does not change. Key: shift+z.' },
      { type: 'toggle', key: 'focus', name: 'Focus mode', desc: 'Show only the active card, its parents, its children and a few cards around them. Key: f.' },
      { type: 'slider', key: 'buffer', name: 'Cards around the focus', desc: 'How many cards to keep above and below the active card and its parents.', min: 0, max: 20, step: 1 },
      { type: 'text', key: 'keep', name: 'Labels that stay shown', desc: 'Cards with any of these labels stay shown in focus mode. The first is what p adds. Space between.' },
      { type: 'toggle', key: 'centerH', name: 'Center the active column', desc: 'Off: scroll only as far as it takes to show it.' }
    ]
  },
  {
    heading: 'Motion',
    items: [{ type: 'slider', key: 'speed', name: 'Scroll speed', desc: 'Milliseconds a scroll takes when the selection moves. 0: no animation.', min: 0, max: 1000, step: 25 }]
  }
]

/** The settings as Obsidian's declarative definitions (Obsidian 1.13 and later: they show in settings search). */
function settingDefinitions(plugin: TreeWriterPlugin, redraw: () => void): SettingDefinitionItem[] {
  return [
    ...FIELDS.map(
      (g): SettingDefinitionItem => ({
        type: 'group',
        heading: g.heading,
        items: g.items.map(({ name, desc, ...control }) => ({ name, desc, control: { ...control, defaultValue: DEFAULTS[control.key] } }) as SettingDefinition)
      })
    ),
    { name: 'Reset to defaults', action: () => void plugin.update(DEFAULTS).then(redraw) }
  ]
}

/** The settings as a form drawn into `el`: the view's settings button, and Obsidian before 1.13. */
function settingsForm(el: HTMLElement, plugin: TreeWriterPlugin) {
  const s = plugin.settings
  const set = (next: Partial<Settings>) => void plugin.update(next)
  for (const g of FIELDS) {
    new Setting(el).setName(g.heading).setHeading()
    for (const f of g.items) {
      const row = new Setting(el).setName(f.name).setDesc(f.desc)
      if (f.type === 'slider') row.addSlider((c) => c.setLimits(f.min, f.max, f.step).setValue(s[f.key]).onChange((v) => set({ [f.key]: v })))
      else if (f.type === 'toggle') row.addToggle((c) => c.setValue(s[f.key]).onChange((v) => set({ [f.key]: v })))
      else if (f.type === 'dropdown') row.addDropdown((c) => c.addOptions(f.options).setValue(s[f.key]).onChange((v) => set({ [f.key]: v as Corner })))
      else row.addText((c) => c.setValue(s[f.key]).onChange((v) => set({ [f.key]: v })))
    }
  }
  new Setting(el).addButton((b) =>
    b.setButtonText('Reset to defaults').onClick(async () => {
      await plugin.update(DEFAULTS)
      el.empty()
      settingsForm(el, plugin)
    })
  )
}

class SettingsModal extends Modal {
  constructor(
    app: App,
    private plugin: TreeWriterPlugin
  ) {
    super(app)
  }

  onOpen() {
    this.setTitle('MD Tree Writer')
    settingsForm(this.contentEl, this.plugin)
  }

  onClose() {
    this.contentEl.empty()
  }
}

class SettingsTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: TreeWriterPlugin
  ) {
    super(app, plugin)
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    // Obsidian calls this only on 1.13 and later, where update() exists.
    return settingDefinitions(this.plugin, () => requireApiVersion('1.13.0') && this.update())
  }

  // Writes through the plugin, so open views follow the change.
  setControlValue(key: string, value: unknown) {
    return this.plugin.update({ [key]: value })
  }

  // Obsidian 1.13 and later draws the definitions; older versions call this.
  display() {
    if (requireApiVersion('1.13.0')) return super.display()
    this.containerEl.empty()
    settingsForm(this.containerEl, this.plugin)
  }
}

export default class TreeWriterPlugin extends Plugin {
  settings: Settings = { ...DEFAULTS }

  /** Stores changed settings and shows them in every open MD Tree Writer. */
  async update(next: Partial<Settings>) {
    this.settings = { ...this.settings, ...next }
    // After a plugin reload a leaf can still hold a view of the old class until it is opened again.
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW)) if (leaf.view instanceof TreeView) leaf.view.apply(this.settings)
    await this.saveData(this.settings)
  }

  async onload() {
    this.settings = { ...DEFAULTS, ...((await this.loadData()) as Partial<Settings> | null) }
    this.addSettingTab(new SettingsTab(this.app, this))
    this.registerView(VIEW, (leaf) => new TreeView(leaf, this))

    this.addCommand({
      id: 'toggle',
      name: 'Toggle between Markdown and tree view',
      checkCallback: (checking) => {
        const leaf = this.app.workspace.getMostRecentLeaf()
        const type = leaf?.view.getViewType()
        if (!leaf || (type !== 'markdown' && type !== VIEW)) return false
        if (!checking) openAs(leaf, type === VIEW ? 'markdown' : VIEW)
        return true
      }
    })

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file, _source, leaf) => {
        if (!(file instanceof TFile) || file.extension !== 'md') return
        menu.addItem((item) =>
          item
            .setTitle('Open in MD Tree Writer')
            .setIcon('list-tree')
            .onClick(() => {
              const target = leaf && leaf.view instanceof MarkdownView ? leaf : this.app.workspace.getLeaf('tab')
              void target.setViewState({ type: VIEW, state: { file: file.path }, active: true })
            })
        )
      })
    )

    // A button in the header of every Markdown view.
    const added = new WeakSet<MarkdownView>()
    const addButtons = () => {
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        const view = leaf.view as MarkdownView
        if (added.has(view)) continue
        added.add(view)
        view.addAction('list-tree', 'Open in MD Tree Writer', () => openAs(leaf, VIEW))
      }
    }
    this.app.workspace.onLayoutReady(addButtons)
    this.registerEvent(this.app.workspace.on('layout-change', addButtons))
  }
}
