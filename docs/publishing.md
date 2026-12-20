# Publishing

How the plugin gets into Obsidian's community plugin directory. Checked December 2026.

## Steps

Status: steps 1–3 done for 0.1.0 (2026-12-20); step 4 waits for the submission.

1. Make the repository public. Root needs `README.md`, `LICENSE` and `manifest.json` (done).
2. Build: `npm run build`.
3. Make a GitHub release whose tag is the manifest version, with three assets:
   `gh release create 0.1.0 dist/main.js manifest.json styles.css`. The tag is the version
   exactly: `0.1.0`, no `v`.
4. Submit at community.obsidian.md: sign in, link GitHub, add the plugin.
5. Answer the review. Later releases need only steps 2 and 3.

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

## How users find it in Obsidian

After the plugin passes review, it is in `community-plugins.json` of `obsidianmd/obsidian-releases`
and in Settings → Community plugins → Browse, and on obsidian.md/plugins. That list holds only
the **name**, **author**, **description** and repository of each plugin, so search can match only
those. Our description carries the words people search for: tree, cards, columns, outline,
Gingko, Lineage, Markdown. Keep the name distinct: "Tree View" (a file explorer plugin) is
already taken; hence the name "MD Tree Writer".
