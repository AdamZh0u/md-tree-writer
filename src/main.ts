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
  TextFileView,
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
    this.contentEl.addClass('tv-obsidian')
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
    const self = this
    const root = this.contentEl.createDiv()
    this.view = mount(
      root,
      {
        get value() {
          return self.data
        },
        readOnly: false,
        change(text) {
          self.data = text
          self.requestSave()
        },
        onReplace(handler) {
          self.replace.add(handler)
          return { dispose: () => self.replace.delete(handler) }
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

const isDark = () => document.body.classList.contains('theme-dark')

function openAs(leaf: WorkspaceLeaf, type: 'markdown' | typeof VIEW) {
  const file = (leaf.view as { file?: TFile | null }).file
  if (!file) return
  void leaf.setViewState({ type, state: { file: file.path }, active: true })
}

/** One form for the settings, shown in the view's settings button and in Obsidian's settings. */
function settingsForm(el: HTMLElement, plugin: TreeWriterPlugin) {
  const s = plugin.settings
  const slider = (name: string, desc: string, key: keyof Settings, min: number, max: number, step: number) =>
    new Setting(el)
      .setName(name)
      .setDesc(desc)
      .addSlider((c) =>
        c
          .setLimits(min, max, step)
          .setValue(s[key] as number)
          .setDynamicTooltip()
          .onChange((v) => void plugin.update({ [key]: v }))
      )
  const toggle = (name: string, desc: string, key: keyof Settings) =>
    new Setting(el)
      .setName(name)
      .setDesc(desc)
      .addToggle((c) => c.setValue(s[key] as boolean).onChange((v) => void plugin.update({ [key]: v })))

  new Setting(el).setName('Cards').setHeading()
  slider('Card width', 'Width of one column, in pixels.', 'cardWidth', 240, 900, 10)
  slider('Font size', 'In pixels.', 'fontSize', 10, 24, 1)
  slider('Gap between cards', 'In pixels.', 'cardGap', 0, 40, 1)
  slider('Gap between columns', 'In pixels.', 'columnGap', 0, 120, 2)
  slider('Inactive card opacity', 'Cards off the active branch, in percent.', 'inactiveOpacity', 5, 100, 5)
  slider('Lines in a folded card', 'Lines a folded card shows below its title. Z folds and unfolds a card.', 'foldLines', 0, 20, 1)
  toggle('Card numbers', 'Show 1.2.1 on each card. View only; the file does not change.', 'numbers')
  toggle('Right to left', 'Columns run from right to left: the top level on the right. ← and → swap.', 'rtl')
  toggle('Word count', 'Show the words of the active card, its branch and its parent\'s branch in the status bar.', 'wordCount')
  new Setting(el).setName('Minimap').setHeading()
  toggle('Minimap', 'Show the tree as a small ring in a corner. Click a card in it to go there. Key: m.', 'minimap')
  slider('Minimap size', 'Width and height, in pixels.', 'minimapSize', 120, 400, 10)
  new Setting(el)
    .setName('Minimap corner')
    .setDesc('Where the minimap sits on the columns.')
    .addDropdown((c) =>
      c
        .addOptions(Object.fromEntries(CORNERS.map((k) => [k, k.replace('-', ' ')])))
        .setValue(s.minimapCorner)
        .onChange((v) => void plugin.update({ minimapCorner: v as Corner }))
    )
  new Setting(el).setName('Focus').setHeading()
  toggle('Fold all', 'Every card but the active one shows its title and first lines. The file does not change. Key: shift+z.', 'foldAll')
  toggle('Focus mode', 'Show only the active card, its parents, its children and a few cards around them. Key: f.', 'focus')
  slider('Cards around the focus', 'How many cards to keep above and below the active card and its parents.', 'buffer', 0, 20, 1)
  new Setting(el)
    .setName('Labels that stay shown')
    .setDesc('Cards with any of these labels stay shown in focus mode. The first is what p adds. Space between.')
    .addText((c) => c.setValue(s.keep).onChange((v) => void plugin.update({ keep: v })))
  toggle('Center the active column', 'Off: scroll only as far as it takes to show it.', 'centerH')
  new Setting(el).setName('Motion').setHeading()
  slider('Scroll speed', 'Milliseconds a scroll takes when the selection moves. 0: no animation.', 'speed', 0, 1000, 25)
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

  display() {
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
      name: 'Toggle between Markdown and MD Tree Writer',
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
