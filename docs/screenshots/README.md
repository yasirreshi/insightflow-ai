# Screenshots

Every image here is produced by the end-to-end tests (`npm run e2e`), so they always match the current build. Only `window-composite.png` (shown in the main README) is committed to git; run `npm run e2e` to create the others listed below. The content shown comes from the synthetic fixtures in `tests/fixtures/`: an article page and a recorded ChatGPT-style Full Pack reply. No live provider was used.

There are three kinds of image.

## Real Chrome side panel (`sidepanel-*.png`)

Taken by `e2e/sidepanel.spec.ts` from the real Chrome side panel, which was opened with `chrome.sidePanel.open` and driven with trusted input through the DevTools protocol. The capture shows the panel's own document. The browser draws the window frame and the side-panel header itself, so those are not in the image.

| File | Shows |
|---|---|
| `sidepanel-01-empty.png` | Panel just opened, before anything is captured |
| `sidepanel-02-extracted.png` | Article captured: title, page type, "2 to check" notes, and the "What do you want?" choices with *Everything at once*, more tasks, the provider switch and *Tone & style* |
| `sidepanel-03-handoff.png` | The guide after one click on *Everything at once*: "Prompt copied and ChatGPT opened", three numbered steps, the focused paste box, the suspicious-passage notice, and *Copy & open again* / *Copy prompt* / *Show prompt* |
| `sidepanel-04-summary.png` | Summary tab after import: cards with Source / Interpretation badges and card actions |
| `sidepanel-04-analysis.png` | Analysis tab |
| `sidepanel-04-linkedin.png` | LinkedIn post with character counter and source-link toggle |
| `sidepanel-04-x.png` | X thread: numbered posts, a weighted counter on each, **Copy all** |
| `sidepanel-04-visuals.png` | Mermaid diagram rendered as SVG, and the infographic spec |
| `sidepanel-05-summary-dark.png` | Summary tab in dark mode (emulated `prefers-color-scheme: dark`) |
| `sidepanel-06-top.png` | Top of the panel with results imported: the compact "Do more with it" choices, then the results. Used for the composite below |

## Window composite (`window-composite.png`)

The article page and the real side-panel capture (`sidepanel-06-top.png`), placed side by side to show how the panel sits next to a page. This image is **assembled** from those two captures. It is not one screenshot of a Chrome window, because headless Chromium does not draw the browser frame.

## Panel page at fixed widths (`panel/*.png`)

Taken by `e2e/screenshots.spec.ts`. These load the extension's own `sidepanel.html` in a tab sized to a side-panel width, which makes width and colour scheme exact and repeatable. Each one also checks that the page never scrolls sideways.

| Files | Shows |
|---|---|
| `panel/{320,360,400,600}-{light,dark}-start.png` | Top of the panel at each width and colour scheme once results exist: the compact "Do more with it" choices above the results |
| `panel/{320,360,400,600}-{light,dark}-summary.png` | Summary tab at each width and colour scheme |
| `panel/{320,360,400,600}-{light,dark}-x.png` | X thread at each width and colour scheme |
| `panel/{320,360,400,600}-{light,dark}-visuals.png` | Visuals tab at each width and colour scheme |
| `panel/400-light-01-empty.png` | Start screen: source choices |
| `panel/400-light-02-workbench.png` | Captured document with the "What do you want?" choices |
| `panel/400-light-03-source.png` | Source text tab: extraction notes (hidden elements excluded, possible prompt-injection text) and the editable text that gets sent; metadata, outline and references sit under *Details* |
| `panel/400-light-04-controls.png` | *Tone & style*: sentiment, audience, writing style, length, technical depth, formality, objective, emoji, hashtags, engagement question, **Save as default** |
| `panel/400-light-05-handoff.png` | The three-step guide after one click |
| `panel/400-light-06-analysis.png` | Analysis tab |
| `panel/400-light-07-linkedin.png` | LinkedIn tab |
| `panel/400-light-08-library.png` | Library: search, All/Saved/Recent filter, the captured article with its outputs count, Markdown export and delete |
| `panel/400-light-09-settings.png` | Settings: default provider and My Voice first (message size limits are further down, under *Advanced*) |
