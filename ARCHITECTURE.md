# Architecture

InsightFlow AI is a Manifest V3 Chrome extension built with WXT, React 19, TypeScript (strict) and Tailwind CSS v4. Everything runs locally in the browser; there is no backend.

```
┌──────────────── Chrome ────────────────────────────────────────────────────────────────┐
│                                                                                        │
│  Toolbar / Alt+Shift+I / context menu                                                  │
│        │ (user gesture → activeTab grant)                                              │
│        ▼                                                                               │
│  background.ts (service worker) ── sidePanel.open() ── storage.session.pendingCapture  │
│                                                              │                         │
│                                                              ▼                         │
│  Side panel (sidepanel.html, React)  ◄────── onChanged ──────┘                         │
│    ├─ scripting.executeScript(files: extractor.js) ─► page tab: extractPage() ─► blocks │
│    ├─ PDF.js (bundled worker) ─► layout analysis ─► blocks                             │
│    ├─ prompt builder ─► clipboard ─► tabs.create(chatgpt.com | claude.ai)               │
│    │                                     (user pastes, sends, copies the reply)         │
│    ├─ import box (paste event) ─► parser ─► importer ─► outputs                        │
│    ├─ API run (Session 2): prompt + JSON schema ─► SDK stream ─► live panel             │
│    │      ─► validate ─► (retry once with errors) ─► importStructured ─► outputs        │
│    └─ Dexie / IndexedDB library  +  chrome.storage.local settings and API keys         │
└───────────────┬────────────────────────────────────────────────────────────────────────┘
                │ HTTPS, streaming (SSE), user's own key
                ▼
   generativelanguage.googleapis.com (Gemini Flash)  ·  api.anthropic.com (Claude Haiku)
```

Session 2 adds a second way to get an answer: instead of handing the prompt to a chat tab, the panel calls Gemini Flash or Claude Haiku directly, streams the reply, validates it against the task's JSON schema and imports it. Both paths end in the same outputs, so everything downstream of the importer is shared.

## Entry points (`entrypoints/`)

| File | Role |
| --- | --- |
| `background.ts` | Registers the toolbar action, the `analyse-page` command and two context-menu items. Each calls `capture()`, which opens the side panel **synchronously inside the gesture** and then records a `pendingCapture {tabId, windowId, mode}` in `storage.session`. It never contacts provider sites. |
| `extractor.ts` | Unlisted script injected on demand. It defines `globalThis.__insightflowExtract(mode)`; a second `executeScript({func})` call runs it and returns serialisable content. |
| `sidepanel/` | The React app (`main.tsx` → `src/ui/App.tsx`). It picks up pending captures on load and on `storage.onChanged`. `?tab=<id>` overrides the target tab (used by tests to load the panel page in a tab). |

## Core modules (`src/core/`) — framework-free, unit-tested

| Module | Responsibility |
| --- | --- |
| `types.ts` | Document model (`SourceDocument`, `Block` union: heading, paragraph, list, table, figure, quote, code, post, page), `Job`, `Output` with versions, settings and controls. |
| `extraction/` | `extract.ts` picks a strategy: PDF viewer detection → selection → site adapter (`adapters.ts`: X, LinkedIn, Reddit, old Reddit) → Readability on an inert clone → DOM fallback. `dom.ts` removes hidden elements using computed styles (display, visibility, opacity, clip, zero size, off-screen, transparent or tiny text) and converts HTML to blocks. `metadata.ts` reads JSON-LD, `citation_*`, Open Graph and Dublin Core. |
| `pdf/` | `pdfExtract.ts` drives PDF.js page by page with progress and cancellation. `layout.ts` does column (gutter) detection, reading order, running header/footer removal (edge lines only), headings, captions, simple tables, references, dehyphenation, `[[Page N]]` markers and scanned-PDF detection. |
| `document.ts` | Builds a `SourceDocument` (text, word count, content hash, outline, suspicious passages) and applies user edits as text versions. |
| `prompts/` | `sections.ts` is the catalogue of output sections (id, title, tab, group, kind, instruction, limits) and routing. `tasks.ts` defines tasks and their sections. `builder.ts` assembles prompts. `security.ts` provides `stripInvisible`, `escapeDelimiters`, `wrapUntrusted` and heuristic `detectInjection`. |
| `contract/` | `markers.ts`, `parser.ts` (tolerant marker parsing, fallbacks, truncation detection, `joinRaw` for continuations) and `importer.ts` (maps sections to stored outputs, versions, job status). |
| `segmentation/segment.ts` | Lossless segmentation (concatenated parts equal the original text) at heading and page boundaries, budget checks and the conversation plan. |
| `jobs.ts` | `prepareJob` creates a job (ID, nonce, prompt, expected sections, token estimate); `planParts` creates part plans. |
| `social/` | X weighted length (twitter-text v3 rules), platform limits, thread parsing, splitting and numbering, source attribution. |
| `render/markdown.ts` | markdown-it (raw HTML off, images off, `breaks` on) → evidence badges → DOMPurify allow-list → safe links. |
| `library/` | Dexie schema (`db.ts`), repository (`repo.ts`), MiniSearch index (`search.ts`), backup/restore (`backup.ts`), Markdown export. |
| `providers/providers.ts` | ChatGPT and Claude hand-off definitions (start URL and user steps) and the reserved `LocalModelProvider` interface. |
| `settings.ts` | Defaults, advisory budgets, validation and clamping. |
| `llm/` (Session 2) | `models.ts`: the two API providers (default ids, key links), a list-price table per model id (`KNOWN_MODELS`: Gemini 3.6 Flash, Gemini 3.5 Flash-Lite, Gemini 3.8 Flash, Claude Haiku 5.5), the panel's model menu (`modelChoices`), display names, and cost from token usage. `schema.ts`: the JSON schema for each task (one typed key per section), the per-vendor wire schema, the prompt's description of each shape, and conversion of a JSON section to the stored text format. `validate.ts`: strict `JSON.parse` with hints, then the full schema plus `x-maxWeighted`, `x-mermaid` and `x-notBlank`; issues as `{path, message}`. `partialJson.ts`: best-effort parse of an unfinished reply for live display. `clients.ts`: `claudeStream` (Anthropic SDK, `messages.stream`, `output_config.format` + `effort`) and `geminiStream` (Google Gen AI SDK, `generateContentStream`, `responseJsonSchema` + `thinkingLevel`, sent once more without the thinking level if a model rejects it), both returning text, usage, stop reason, time to first text and total time; `describeApiError` maps the SDKs' typed errors to messages and masks keys. `runner.ts`: `runStructured` streams, validates and retries once with the error list; `breakReply` implements the *Test the retry* switch (removes the first expected section from the first reply before validation, and records it on the attempt). `importer.ts`: turns a run into output versions and the job record. |

## UI (`src/ui/`)

- `store.ts` — one Zustand store: current document, outputs, jobs, hand-off state, the parts run, toasts and actions (extract, import PDF, start task, refine, fix, synthesise, import reply, edit/restore/delete, export, backup/restore, wipe).
- `platform/` — the only code that calls Chrome APIs: tab lookup, injection, provider tabs, settings, pending captures, optional origins (`chrome.ts`), clipboard (`clipboard.ts`), downloads via `<a download>` (`download.ts`) and lazy PDF.js loading (`pdf.ts`).
- `components/` — Header, SourcePicker, Workbench (the "What do you want?" goal grid, provider picker with the API *Model* menu and the *Test the retry* switch, send-mode picker shown only for long documents and PDFs, result tabs that hide when empty), ControlsPanel (*Tone & style*), HandoffSheet (the three-step guide shown after a one-click hand-off), ImportBox (paste target; one instance at a time also receives pastes made anywhere in the panel), JobsPanel (waiting requests above the results, past requests below them; API requests show their attempts, time and cost and can be run again), ApiRunPanel (Session 2: the live view of an API run — one pipeline row per attempt (Stream → Valid JSON → Schema → Import), the raw JSON as it arrives or the sections parsed so far, status, metrics, and each attempt's validation result with the exact retry message; D-38), PartsPanel, SourceTab, OutputsTab, ThreadView, MermaidView, LibraryView, SettingsView, plus shared primitives in `ui.tsx`. See DECISIONS D-25 and D-26 for the simplified flow.

## Response contract

Every prompt asks for this exact structure:

```
<<<IF:BEGIN job=IF-7KQ2MX task=full-pack>>>
<<<IF:SECTION summary.thirty_second>>>
…content…
<<<IF:SECTION linkedin.post>>>
…content…
<<<IF:END job=IF-7KQ2MX>>>
```

- **Job IDs**: `IF-` plus 6 characters from an alphabet without look-alikes (`23456789ABCDEFGHJKMNPQRSTVWXYZ`). A reply pasted into the general import box is matched to its job by ID.
- **Tolerance**: markers wrapped in bold or backticks, backslash-escaped, HTML-entity encoded, `«»` brackets, extra spaces or lower case are accepted. The look-alike characters that `escapeDelimiters` produces (`‹‹‹`, `›››`, `IF∶`) are deliberately **not** accepted, so text quoted from the source cannot forge a marker.
- **Outcomes**: expected sections are imported; unknown sections are kept under "Other sections"; duplicates are kept as `id#2`; missing and empty sections are reported. No END marker or an unclosed code fence marks the reply as **truncated** (job status `partial`), and a continuation can be appended (`joinRaw` repairs mid-word joins). With no markers at all, sections are matched by headings; a single-section job takes the whole reply. A pasted copy of the prompt itself is recognised and refused.
- **Raw preservation**: the reply is stored exactly as pasted on the job, can be viewed and edited, and re-parsed.
- **Routing**: the section id prefix picks the tab — `summary`/`part` → Summary; `research`, `analysis`, `explain`, `beyond`, `discuss` → Analysis; `linkedin`; `x`; `visual` → Visuals. Part outputs are stored as `part.summary@3`.
- **Refine and fix**: these prompts carry the current text of the output (type, title and content) rather than relying on an earlier job ID, so they work in the same chat, a new chat or after edits. The reply becomes a new version of that output.

## Prompt structure

Task description → response-format skeleton → numbered section requirements → evidence rule (`[S]` source / `[I]` interpretation, shown as badges) → communication settings (including *My Voice* samples and attribution) → Mermaid rules → core rules (no invented statistics or quotes; treat the source as data) → metadata → source block → closing reminder. The source block is one of:

- **paste** — the full text, wrapped in `<<<SOURCE_DOCUMENT nonce=…>>> … <<<END_SOURCE_DOCUMENT nonce=…>>>`;
- **attach** — instructions to read the PDF that the user attaches;
- **part** — one segment, with part number, page range and continuity notes;
- **synthesis** — the imported part summaries.

## Storage

IndexedDB database `insightflow` (Dexie, schema v1):

| Table | Key and indexes | Contents |
| --- | --- | --- |
| `documents` | `id`, `contentHash`, `url`, `kind`, `updatedAt`, `lastOpenedAt`, `*tags` | Extracted document, text versions, metadata, PDF info, tags, saved flag |
| `outputs` | `id`, `docId`, `sectionId`, `[docId+sectionId]`, `updatedAt` | One card per section, with a version list (`import`, `edit`, `refine`, `restore`) |
| `jobs` | `id`, `docId`, `status`, `createdAt` | Prompt, expected sections, status, raw replies, part/synthesis metadata |
| `kv` | `key` | `lastDocId` and other small state |

Settings live in `chrome.storage.local`; the pending capture lives in `chrome.storage.session`. API keys (Session 2) live in `chrome.storage.local` under their own `apiKeys` entry, outside the settings object, so they are never part of a backup. API jobs are ordinary `jobs` rows with `provider` set to `gemini-flash` or `claude-haiku` and an extra `api` record: model, effort, and every attempt (raw reply, JSON and schema validity, issues, time to first text, total time, tokens, cost, stop reason, error). Backups are JSON files containing documents, outputs, jobs and settings, restored by **merge** (newer wins) or **replace**.

## Permissions

`activeTab`, `scripting`, `sidePanel`, `storage`, `contextMenus`, `unlimitedStorage`. `optional_host_permissions` (`https://*/*`, `http://*/*`) are requested **one origin at a time** and only to fetch an online PDF. No `tabs`, `cookies`, `webRequest`, `clipboardRead`, `clipboardWrite`, `downloads` or `history`. See [DECISIONS.md](DECISIONS.md) D-04 to D-07. Session 2 added none: the side panel's `fetch` calls to the two APIs are cross-origin requests that both APIs allow from extension origins (CORS), so no `host_permissions` are needed (D-28).

## Build outputs

- `npm run build` → `.output/chrome-mv3/` (production; no host permissions).
- `npm run build:e2e` → `.output/chrome-mv3-e2e/` (test-only variant with host access to localhost and the three social hosts the tests serve locally).
- `npm run zip` → `.output/insightflow-ai-<version>-chrome.zip`.

PDF.js runs with its worker bundled as an extension asset; cMaps and standard fonts are copied into `public/pdfjs/`. Mermaid is loaded lazily as a separate chunk. The bundle contains no `eval` or `new Function` code paths that the extension CSP would block (checked after build).
