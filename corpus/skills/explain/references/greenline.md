# explain: the practice's mechanics

This page holds where explain's work lands in the workspace and the commands its refresh reads, which `SKILL.md` names by their nouns. Read it with `SKILL.md` when the work lands in the workspace.

## Where its work lands

The change that writes or refreshes the atlas has its record at `ledger/<id>.md`, its `## start` section naming explain and the pages. The atlas lives in the visual home, `visuals/`, one file for each page, so two branches that drew different pages merge whole:

- `atlas/layers.json`, the layers in order from the entry points to the foundations.
- `atlas/pages/<name>.json`, each subsystem's title, layer, one-line summary, the files it covers (a trailing `/` for a directory), the date it was read and the subsystems it calls.
- `atlas/refreshes/<change>.json`, each refresh with its change, whether it was whole, the pages it rewrote, the version of the practice it ran under, the one `greenline --version` prints, and its cost.
- `subsystems/<name>.md`, each subsystem's page.
- `subsystems/<name>/<slug>.svg`, `.html` or `.md`, each journey, with its manifest `<slug>.visual.json` beside it in the form `WORK.md` beside the skills gives ("Durable visuals"), its `skill` `explain` or `diagram-design` and its `form` `journey`, and its `brief`, the six fields of the brief written first at `pictures/<slug>.brief.md` in the change's working folder, which the fresh agent copies into the manifest.
- `documents/<path>.json`, one file for each of the repository's own documents at its own path: its `author`, `practice` or `owner`, the `files` it covers and the `change` that kept it, null for discovery's; the hooks name the change that writes a listed document.

```json
{
  "schema": "greenline.atlas-page/v1",
  "title": "The HTTP layer",
  "layer": "entry",
  "summary": "Hands each request to its handler and writes the answer.",
  "files": ["src/http/"],
  "read": "2026-10-25",
  "calls": []
}
```

The others take the same form: `{ "schema": "greenline.atlas-layers/v1", "layers": [...] }`, `{ "schema": "greenline.atlas-refresh/v1", "change", "whole", "pages", "greenline", "cost" }` and `{ "schema": "greenline.document/v1", "author", "files", "change" }`. greenline writes `content` and `drawn` into a page, a manifest and a document at the next command after it is drawn: the content of the files it covers and of its own drawing, as the code's HEAD holds them. Never write them by hand.

## Drift and the refresh

A page is current while the content it names is the tree's, whoever drew it and on whichever branch; `greenline status` reports one whose covered files changed since it was drawn (GL0603), and a listed document that drifted the same way (GL0607). The files a page's refresh re-reads are its covered files that differ from the content it names. Before a page is redrawn, `greenline status` takes a current one that another twin of the store holds, says so on its `reuse:` line, and no agent redraws it. A page a merge of two branches' records marked `redraw` is owed until it is drawn again. The close's refresh rewrites the page and writes its refresh with its cost, and the record's `refreshes` line names the agent apart, counted nowhere, with its pages and its cost: `{ by: explain, pages: "http, map", cost: "one agent, four minutes" }`. Done waits until the touched pages are refreshed, or the owner's words "leave the pages" stand in the close section; a refresh of its own change records its cost in its front matter's `agents` and `rounds`.
