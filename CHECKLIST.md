# Development checklist

`[x]` means implemented **and** verified by the named automated tests. `[~]` means implemented, with the caveats given. `[ ]` means not done. Unit test files are in `tests/unit/`, e2e specs in `e2e/`.

## Stage 1 — Foundation

- [x] WXT + React 19 + TypeScript strict + Tailwind v4 + Manifest V3 project — `npm run typecheck`, `npm run build`
- [x] Least-privilege manifest: activeTab, scripting, sidePanel, storage, contextMenus, unlimitedStorage; optional per-origin hosts — `production.spec.ts`
- [x] Background worker: toolbar action, `Alt+Shift+I`, two context-menu items, side panel opened inside the gesture — code path after the gesture: `sidepanel.spec.ts` (toolbar and context-menu flows)
- [x] Side panel shell: header (logo, save, library, settings), light/dark theme — `screenshots.spec.ts`
- [x] Icons generated (`scripts/make-icons.mjs`); PDF.js assets bundled locally (`scripts/copy-pdfjs-assets.mjs`)
- [x] Vitest and Playwright configured; local fixture server; provider sites stubbed and DNS-blocked in tests

## Stage 2 — Vertical slice (gate for later stages)

- [x] Open a webpage → extract the article → show the source in the panel — `vertical-slice.spec.ts`
- [x] Select ChatGPT → one click on *Everything at once* (Full Pack) copies the prompt and opens ChatGPT (clipboard and URL verified) — `vertical-slice.spec.ts`
- [x] Import a recorded reply → parse sections → Summary, Analysis, LinkedIn, X and Visuals populated — `vertical-slice.spec.ts`
- [x] Edit and copy outputs (plain, Markdown, with source credit, thread copy) — `vertical-slice.spec.ts`
- [x] Repeat with Claude (bold-wrapped markers and preamble; Ctrl+V anywhere in the panel imports) — `vertical-slice.spec.ts`
- [x] Same flow in the **real Chrome side panel** with trusted clicks (clipboard written from the side panel) — `sidepanel.spec.ts`

## Stage 3 — Extraction and PDF intelligence (Modules A and B)

- [x] Articles via Readability on an inert copy; DOM fallback; JSON-LD, citation, Open Graph and Dublin Core metadata — `extraction.test.ts`, `sources.spec.ts`
- [x] Hidden content excluded (computed style, off-screen, clip, size, `sr-only`) — `extraction.test.ts`, `vertical-slice.spec.ts`
- [x] LinkedIn, X and Reddit adapters with fallback warnings — `adapters.test.ts`, `sources.spec.ts`
- [x] HTML research papers, documentation; tables, figure captions, references — `extraction.test.ts`, `sources.spec.ts`
- [x] Selected text (including inputs and textareas); no selection → whole page with a warning — `extraction.test.ts`, `sources.spec.ts`, `sidepanel.spec.ts`
- [x] Paste text; editable extracted text with revert — `sources.spec.ts`, `controls.spec.ts`
- [x] Confidence badge and warnings (short, paywall, layout fallback, hidden removed) — `sources.spec.ts`
- [x] Restricted pages give a clear message; no paywall or login bypass — `sources.spec.ts`, `production.spec.ts`
- [x] PDF import (file input, Chrome PDF viewer → per-origin access, `credentials: 'omit'` fetch) — `pdf.spec.ts`, `sources.spec.ts`, `production.spec.ts`
- [x] Page-by-page extraction with progress and cancellation; page markers — `pdf.test.ts`
- [x] Two-column reading order, header/footer removal, headings, captions, tables, references, dehyphenation — `layout.test.ts`, `pdf.test.ts`, `pdf.spec.ts`
- [x] Scanned-PDF detection → Attach mode — `pdf.test.ts`, `pdf.spec.ts`
- [x] Paste, Attach and Parts modes; lossless segmentation; cumulative conversation plan; synthesis — `segment.test.ts`, `pdf.spec.ts`
- [x] No silent truncation (every part marker present across part prompts) — `pdf.spec.ts`, `segment.test.ts`

## Stage 4 — Providers, analysis, social (Modules C, D and E)

- [x] ChatGPT and Claude hand-off adapters; advisory editable budgets; budget meter — `settings.test.ts`, `pdf.spec.ts`
- [x] Multiple pending jobs; job cards; general import box matched by job ID — `library.test.ts`, `outputs.spec.ts`
- [x] Everything (Full Pack), Paper review (Research Pack), Quick summary and the eight other tasks with all required sections — `prompt.test.ts` (task coverage, Quick summary), `outputs.spec.ts`
- [x] Evidence tags `[S]`/`[I]` rendered as badges, removed in plain copies — `markdown.test.ts`, `text.test.ts`, `vertical-slice.spec.ts`
- [x] LinkedIn post, article and comment; X post, thread and reply; discussion responses (replying-to text fenced as untrusted) — `prompt.test.ts` (task coverage), `controls.spec.ts`
- [x] Tone & style controls (sentiment, audience including custom, style, depth, length, formality, objective, hashtags, emoji, engagement question), My Voice, save as default — `prompt.test.ts`, `controls.spec.ts`
- [x] Character counters (X weighted, LinkedIn); thread parse, split, renumber; source attribution — `social.test.ts`, `vertical-slice.spec.ts`, `outputs.spec.ts`
- [x] "Never invent statistics or quotes" rule in every prompt — `prompt.test.ts`
- [~] Gemini Nano: interface reserved only (out of MVP by design) — see ROADMAP.md

## Stage 5 — Visuals (Module F)

- [x] Eight diagram types via Mermaid (concept map, architecture, AI/ML architecture, data flow, methodology, flowchart, timeline, mind map) — `prompt.test.ts` (task coverage); concept map and methodology rendered in `vertical-slice.spec.ts`, `outputs.spec.ts`
- [x] Strict rendering, edit, re-render, save as version, full-size view, SVG and PNG export, copy code — `outputs.spec.ts`, `controls.spec.ts`
- [x] Fix-up prompt on render failure (including user-edited code) → fixed reply renders — `outputs.spec.ts`
- [x] Infographic and image-prompt specifications with the nine required fields — `prompt.test.ts` (task coverage), `vertical-slice.spec.ts`

## Stage 6 — Response contract and library (Modules G and H)

- [x] Job ID, section and END markers in every prompt; tolerant parser; forgery-resistant — `parser.test.ts`, `security.test.ts`
- [x] Unknown, missing, duplicate and empty sections; heading fallback; prompt-pasted detection — `parser.test.ts`, `outputs.spec.ts`
- [x] Truncation detection and continuation — `parser.test.ts`, `library.test.ts`, `outputs.spec.ts`
- [x] Raw reply preserved, editable, re-parse — `library.test.ts`, `outputs.spec.ts`
- [x] Refine (same chat or new chat) identifies the output by type and content → new version — `prompt.test.ts`, `outputs.spec.ts`
- [x] IndexedDB library: save, tags, search, All/Saved/Recent, version history and restore, delete — `library.test.ts`, `library.spec.ts`
- [x] Markdown export; JSON backup and restore (merge and replace); wipe — `library.test.ts`, `library.spec.ts`
- [x] Duplicate detection (same content → reopen; same URL changed → offer the copy with outputs) — `library.test.ts`, `sources.spec.ts`, `controls.spec.ts`
- [x] Persistence across a full browser restart (same profile) — `library.spec.ts`

## Stage 7 — Hardening and delivery

- [x] Prompt security: untrusted fencing, delimiter escaping, invisible-character stripping, heuristic detection, sanitised rendering — `security.test.ts`, `markdown.test.ts`, `vertical-slice.spec.ts`
- [x] Responsive 320–600 px, light and dark, no horizontal overflow — `screenshots.spec.ts`
- [x] Accessible names on icon buttons; confirm buttons announce their armed state — `library.spec.ts`
- [x] Production build has no host permissions, no `eval`/`new Function`, no remote code — `production.spec.ts`, bundle scan in TESTING.md
- [x] README, ARCHITECTURE, DECISIONS, TESTING, LIMITATIONS, ROADMAP, this checklist
- [x] Screenshots of the running extension (`docs/screenshots/`)
- [x] Unpacked build `.output/chrome-mv3/` and ZIP `.output/insightflow-ai-1.0.0-chrome.zip`
- [ ] Manual verification with live ChatGPT and Claude accounts, the real toolbar and shortcut, and real-world sites and PDFs — see TESTING.md, "Manual tests still required"

## Simplification (after user feedback: "hard to use")

- [x] "What do you want?" grid: six plain-language goals plus *Everything at once*; less common tasks as one line of links — `vertical-slice.spec.ts`, `outputs.spec.ts`, `controls.spec.ts`
- [x] One click copies the prompt and opens the provider; same-chat refine and diagram fixes copy only — `vertical-slice.spec.ts`, `outputs.spec.ts`, `sidepanel.spec.ts` (trusted click in the real side panel)
- [x] Three-step guide with the paste box focused; Ctrl+V anywhere in the panel imports; non-answers are held for checking — `vertical-slice.spec.ts` (Claude), `controls.spec.ts`
- [x] Results scroll into view after import; empty tabs hidden; source text is the last tab — `vertical-slice.spec.ts`, `controls.spec.ts`
- [x] Send mode shown only for long documents and PDFs; technical details and rare card actions moved under *Details* / *More* — `pdf.spec.ts`, `vertical-slice.spec.ts`
- [x] Quick summary task (three sections) — `prompt.test.ts`
- [x] Layout checked at 320, 360, 400 and 600 px, light and dark — `screenshots.spec.ts`

## Second usability pass (D-26)

- [x] Clicking around the guide (the dimmed area) keeps it open; step 3 says to click in the panel before Ctrl+V — `controls.spec.ts`
- [x] An answer pasted while another request's guide is open is imported into its own request — `controls.spec.ts`
- [x] Waiting card: no request ID; *Paste answer* reopens the guide with its paste box focused — `controls.spec.ts`
- [x] With results, the choices shrink and the results are on the first screen after reopening (380 × 800); past requests listed below the results — `controls.spec.ts`
- [x] "N to check" pill shows the source text warnings in view — `controls.spec.ts`
- [x] Size limits under Settings → Advanced — `pdf.spec.ts`
- [x] Demo video recorded from the running extension (`npm run demo` → `docs/demo/`)

## Defects found and fixed during e2e testing

| Defect | Fix |
| --- | --- |
| Thread "Number posts" toggle had no effect on shown or copied posts | Numbering applied at display time, with room reserved (D-17) |
| Copying a summary added a source footer by default | Credit defaults to social cards only (D-18) |
| Stripping `[S]` before punctuation left "claim ." | Tag removal handles trailing tags |
| Infographic labels on separate lines rendered as one paragraph | markdown-it `breaks: true` (D-16) |
| Fix-up prompt used the stored diagram, not the user's failing edit | The failing code is passed to the fix prompt |
| "Full size" diagram toggle did not enlarge the SVG | Width set from the SVG's viewBox |
| Changed-page banner offered a newer empty copy instead of the copy with outputs | Ranking prefers copies with outputs (D-22) |
| Output cards in a group appeared in arbitrary order | Catalogue order (D-24) |
| Armed confirm button kept its old accessible name | `aria-label` includes the confirmation text |
| Selected tab could scroll out of view in narrow panels | Active tab scrolled into view |
| Settings "granted sites" listed manifest hosts in test builds | Filtered by the manifest's own `host_permissions` |
| `npm test` failed from a lower-case Windows drive path | `scripts/vitest.mjs` launcher |
| Library said "0 documents · Your library is empty" until IndexedDB answered | "Loading your library…" until the first load completes; asserted in `screenshots.spec.ts` |
| Dialogs pulled focus back to their first control whenever the panel re-rendered (e.g. after a copy or a toast) | Focus is set once when a dialog opens; asserted in `controls.spec.ts` |
| Screenshots caught tab and button colours mid-transition (looked disabled after a theme switch) | Screenshots wait for CSS transitions; `sidepanel.spec.ts` asserts a dark→light switch restores the light colours |
| In dark mode, hovering *Everything at once* or the "N to check" pill turned it light with near-invisible text (found in the demo recording) | Dark hover colours added; `controls.spec.ts` checks text contrast above 4.5:1 while hovered (fails without the fix) |
| After choosing a new source, the *New source* drawer stayed open above the new document | The drawer closes when a new document opens; `controls.spec.ts` |
