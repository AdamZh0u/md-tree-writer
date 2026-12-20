// Bundles the plugin into dist/: main.js, manifest.json, styles.css (the files of an Obsidian
// release). `--watch` rebuilds on save.
// Link it into a vault once: <vault>/.obsidian/plugins/md-tree-writer -> dist
import { context } from 'esbuild'
import { copyFileSync, mkdirSync } from 'node:fs'

const root = new URL('..', import.meta.url).pathname
const out = root + 'dist/'
mkdirSync(out, { recursive: true })
const copy = () => {
  copyFileSync(root + 'manifest.json', out + 'manifest.json')
  copyFileSync(root + 'styles.css', out + 'styles.css')
}
const ctx = await context({
  entryPoints: [root + 'src/main.ts'],
  bundle: true,
  format: 'cjs',
  target: 'es2022',
  platform: 'browser',
  // What Obsidian provides at runtime (its sample plugin's list); anything else, such as
  // @codemirror/lang-markdown, goes into the bundle.
  external: [
    'obsidian',
    'electron',
    '@codemirror/autocomplete',
    '@codemirror/collab',
    '@codemirror/commands',
    '@codemirror/language',
    '@codemirror/lint',
    '@codemirror/search',
    '@codemirror/state',
    '@codemirror/view',
    '@lezer/common',
    '@lezer/highlight',
    '@lezer/lr'
  ],
  outfile: out + 'main.js',
  logLevel: 'info',
  plugins: [{ name: 'copy', setup: (b) => b.onEnd(copy) }]
})
if (process.argv.includes('--watch')) await ctx.watch()
else {
  await ctx.rebuild()
  await ctx.dispose()
}
