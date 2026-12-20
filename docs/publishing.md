# Publishing

How the plugin gets into Obsidian's community plugin directory. Checked December 2026.

## Steps

Status: 0.1.0 released and submitted (2026-12-20). The review bot asked for changes; 0.1.1
and 0.1.2 answer them. The bot finds more than `npm run lint` does (it flagged `SettingTab.update`,
a 1.13 API, and `createDocumentFragment`): read its report on the plugin page after each release.

1. Make the repository public. Root needs `README.md`, `LICENSE` and `manifest.json` (done).
2. Build: `npm run build`.
3. Make a GitHub release whose tag is the manifest version, with three assets:
   `gh release create 0.1.0 dist/main.js manifest.json styles.css`. The tag is the version
   exactly: `0.1.0`, no `v`.
4. Submit at community.obsidian.md: sign in, link GitHub, add the plugin.
5. Answer the review: run `npm run lint` (the same rules as the review bot,
   `eslint-plugin-obsidianmd`), fix, bump the version, and release again. Later releases need
   only steps 2 and 3.

Manifest rules: `id` unique and without "obsidian"; `description` at most 250 characters, an
action, ending with a period; `minAppVersion` the oldest version you tested.

### Guideline checks

| Item | Status |
|---|---|
| No `innerHTML` | done: the view builds DOM nodes; Markdown goes through Obsidian's renderer |
| No injected `<style>` | done: all CSS is in `styles.css` |
| Internal API for the native editor | kept, with the CodeMirror fallback; say so in the submission |
| UI text in sentence case | check every label before submitting |
| No default hotkeys | done: commands have none |
| Review bot lint | done: `npm run lint` has no errors and no warnings |
| `minAppVersion` | 1.5.1, for `Modal.setTitle`; tested only on 1.16 |

## How users find it in Obsidian

After the plugin passes review, it is in `community-plugins.json` of `obsidianmd/obsidian-releases`
and in Settings → Community plugins → Browse, and on obsidian.md/plugins. That list holds only
the **name**, **author**, **description** and repository of each plugin, so search can match only
those. Our description carries the words people search for: tree, cards, columns, outline,
Markdown. Keep the name distinct: "Tree View" (a file explorer plugin) is
already taken; hence the name "MD Tree Writer".
