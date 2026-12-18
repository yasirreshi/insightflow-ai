# InsightFlow AI

**Read anything. Understand everything. Share meaningful insights.**

InsightFlow AI is a Chrome side-panel extension that turns an article, social post, research paper or PDF into summaries, critical analysis, LinkedIn and X posts, and diagrams. It works in two ways:

- **API models (Session 2, with your own key):** the side panel calls **Gemini Flash** (or **Claude Haiku**) directly, shows the reply while it streams in, and accepts it only if it is JSON that passes a schema check. If the check fails, it asks the model once more, with the exact error.
- **Chat hand-off (Session 1, no key):** it writes the prompt, you send it in your own ChatGPT or Claude tab, and paste the answer back into the panel.

There is no server and no account: everything runs and is stored in your browser.

![InsightFlow in the Chrome side panel next to an article](docs/screenshots/window-composite.png)

**Session 2 at a glance**
- **Results table:** [RESULTS.md](RESULTS.md): success, valid-JSON rate, latency and cost on two Gemini models ([summary below](#results)).
- **Demo video (2:36):** [youtu.be/qkFajeglx8Q](https://youtu.be/qkFajeglx8Q). It shows each requirement in the real extension with live API calls. The video file is not in this repository; [docs/demo/](docs/demo/README.md) explains how it was recorded.
- **Where each requirement is in the code:** [the table below](#the-assignment-requirement-by-requirement).

## Quick start

You need Chrome 116 or later and Node.js 22.12+ or 24+.

```bash
git clone https://github.com/yasirreshi/insightflow-ai.git
cd insightflow-ai
npm install
npm run build          # creates .output/chrome-mv3/ (the build is not committed)
```

1. Open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked** and select the `.output/chrome-mv3` folder. Pin InsightFlow from the puzzle-piece menu.
2. Get a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).
3. Open any article and click the InsightFlow button: the side panel opens and reads the page. Click the **gear** (Settings, top right of the panel) → *API models* and paste the key. It is stored in this browser profile only.
4. Back in the panel, choose *Send to → API → **Gemini Flash*** and click **Quick summary**. The JSON reply streams in, the row under it shows **Stream → Valid JSON → Schema → Import**, and the sections appear as result cards.
5. To see the retry, tick **Test the retry** (under the *Model* menu) and click **Quick summary** again. One section is removed from the model's first reply, so the *Schema* step fails. The panel then shows the exact error message sent back to the model, and the model's second reply, which passes.

## Session 2: API models, streaming, validated JSON

### What happens when you click a task

```mermaid
flowchart LR
  A[Click a task] --> B[Prompt and the task's JSON schema<br/>sent with the official SDK]
  B --> C[Reply streams<br/>into the panel]
  C --> D{Valid JSON?<br/>Matches the schema<br/>and the rules?}
  D -- yes --> E[Sections imported<br/>as result cards]
  D -- "no, first reply" --> F[Retry once: the reply<br/>plus the exact errors]
  F --> C
  D -- "no, after the retry" --> G[Run fails; sections<br/>that passed are kept]
```

1. The panel builds the prompt from the page and sends it with the task's **JSON schema** through the vendor's official SDK (`@google/genai` for Gemini, `@anthropic-ai/sdk` for Claude). No server sits in between.
2. The reply **streams** into the panel as it arrives: as raw JSON, or as sections taking shape.
3. When the reply is complete, it is **validated**: strict `JSON.parse` (no repairs), then the schema (required keys, types, lengths, item counts), then rules the API cannot enforce, such as X's weighted 280-character limit and Mermaid diagram syntax.
4. If validation fails, the request is sent **once more** with the invalid reply and the exact error messages, for example `- $.sections: is missing the required key "summary_thirty_second"`. There is never a second retry.
5. Valid sections become result cards labelled with the model. If the retry fails as well, the sections that passed are still imported and the run counts as failed. A request that fails outright (wrong key, quota, network) is reported as an error and not retried, because the model's JSON was not the problem.

### The assignment, requirement by requirement

| The assignment asks for | Where it is | How to see it |
|---|---|---|
| Connect the extension to Gemini Flash or Claude Haiku | Both, through the official SDKs (`@google/genai`, `@anthropic-ai/sdk`), straight from the side panel: [clients.ts](src/core/llm/clients.ts) | Settings → *API models*: paste a key. In the panel, *Send to → API → Gemini Flash* and pick a model in the **Model** menu (default `gemini-3.6-flash`). |
| Streaming: the reply appears while it arrives | `generateContentStream` / `messages.stream`, shown live in [ApiRunPanel.tsx](src/ui/components/ApiRunPanel.tsx) | Click a task: the raw JSON fills in while the panel counts characters and seconds. *Sections* shows the parsed sections as they are written. |
| JSON that follows a schema | One JSON Schema per task, sent as the structured-output format (`responseJsonSchema` for Gemini, `output_config.format` for Claude): [schema.ts](src/core/llm/schema.ts) | *Raw JSON* in the live panel: `{"task": …, "sections": {…}}`. |
| Validate every reply | `JSON.parse`, the full schema, then rules the APIs cannot enforce (X's weighted 280 characters, LinkedIn's 3,000, Mermaid rules, item counts): [validate.ts](src/core/llm/validate.ts) | The pipeline row under each reply: **Stream → Valid JSON → Schema → Import**, and the *Validation* list. |
| On failure, retry once and include the error message | [runner.ts](src/core/llm/runner.ts): the retry sends the prompt, the invalid reply and the exact problems | Tick **Test the retry** before a run: one section is removed from the model's first reply, *Schema* fails, and the panel shows the message sent back and the model's second reply. |
| Baseline task set on two models: success, valid-JSON rate, latency, cost | [bench/](bench/) runs the 10 baseline tasks through the same code path → **[RESULTS.md](RESULTS.md)** | `npm run bench -- --free-tier` ([how to reproduce](#reproduce-the-results-table)). |
| A short video | Recorded from the extension with live Gemini API calls by `npm run demo:api`: 2:36, one chapter per row of this table, Gemini 3.6 Flash in chapters 1–5 and Gemini 3.5 Flash-Lite in chapter 6 | [On YouTube](https://youtu.be/qkFajeglx8Q). Title, description and chapters: [docs/demo/s2-youtube.md](docs/demo/s2-youtube.md); how it was recorded: [docs/demo/](docs/demo/README.md). |

### Results

From [RESULTS.md](RESULTS.md): the baseline task set of 10 tasks, from a quick summary to an 18-section paper review, once per model, on the Gemini API free tier.

| Model | Success | Valid JSON, 1st reply | Matches schema, 1st reply | Latency, median (p90) | Cost per task |
|---|---|---|---|---|---|
| Gemini 3.6 Flash (`gemini-3.6-flash`) | **100%** (10/10) | 100% (10/10) | 100% (10/10) | 56.9 s (259.7 s) | $0.0044 |
| Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`) | **90%** (9/10) | 90% (9/10) | 90% (9/10) | 5.2 s (11.6 s) | $0.0017 |

- **Success:** the final reply is valid JSON, matches the schema and was imported, after at most one retry.
- **Valid JSON, 1st reply:** the first reply parses with `JSON.parse`. **Matches schema, 1st reply:** it also passes validation without a retry.
- **Latency:** from sending the request to the last streamed token, retry included.
- **Cost:** the tokens each API reported × the paid-tier list price.

Run on 16 Dec 2026. Flash-Lite's one failure got no reply at all: Google answered 503 ("high demand") even after five pauses. All 9 of its runs that got a reply succeeded. Every reply that arrived matched the schema the first time, so no retry was needed in this run; the retry is shown in the video (with *Test the retry*) and covered by the tests. Most of Gemini 3.6 Flash's latency is the wait for the first token (median 54.7 s), which on the free tier includes time in Google's queue. Costs are at paid-tier list prices; the free tier billed nothing.

### Reproduce the results table

```bash
cp .env.example .env.local     # then put your Gemini key after GEMINI_API_KEY= (the file is git-ignored)
npm run bench -- --free-tier   # 10 tasks × 2 models → RESULTS.md and bench/results/<time>.json
```

The task set is in [bench/tasks.ts](bench/tasks.ts), built from the saved test pages in `tests/fixtures/site` with the extension's own extraction and prompts. On the free tier, Gemini 3.6 Flash allows 20 requests a day per Google Cloud project, and one run sends at least 10 to each model, so run it at most once a day per key. Busy (503) and rate-limit (429) answers are retried after pauses. Details: [bench/README.md](bench/README.md).

### Keys and models

Settings → *API models*. Paste a Gemini API key ([Google AI Studio](https://aistudio.google.com/apikey), free) and/or an Anthropic API key ([Claude Console](https://platform.claude.com/settings/keys)). Keys are stored in this browser profile only (`chrome.storage.local`), are never included in backups, and are sent only to that model's own API. The panel's **Model** menu lists the known models (Gemini 3.6 Flash, 3.5 Flash-Lite, 3.8 Flash; Claude Haiku 5.5); the *Model id* field in Settings takes any other id of that vendor, and the cost shown follows the id. Paid API use is billed to your account; Gemini keys also have a free tier. Thinking effort defaults to *Low* (fast and cheap); *Medium* is one click away.

Valid sections become the same result cards as for chat replies, labelled with the model. Each request is kept under *Past requests* with its attempts, raw JSON, validation problems, time to first token, total time, tokens and cost, and can be run again.

### Code

[src/core/llm/](src/core/llm/): `schema.ts` (task schemas, per-vendor wire schemas, JSON → section text), `validate.ts` (validator and error messages), `runner.ts` (stream → validate → retry once), `clients.ts` (the two SDK clients, streaming, error mapping), `partialJson.ts`, `models.ts` (model ids, prices and the Model menu), `importer.ts`. UI: [ApiRunPanel.tsx](src/ui/components/ApiRunPanel.tsx) (live panel, pipeline, validation) and [Workbench.tsx](src/ui/components/Workbench.tsx) (Model menu, *Test the retry*). Decisions D-27 to D-40 in [DECISIONS.md](DECISIONS.md).

## Session 1: the chat hand-off (no key)

1. **Capture.** Click the InsightFlow toolbar button (or press `Alt+Shift+I`, or right-click → *Analyse this page* / *Analyse selected text*). The side panel opens and extracts the page: articles, blogs, documentation, LinkedIn posts, X threads, Reddit threads, research papers, selected text, pasted text or PDFs.
2. **Pick what you want.** *Quick summary*, *Critical analysis* (*Paper review* for research papers), *Explain simply*, *Diagram*, *LinkedIn post*, *X thread* — or *Everything at once*. Less common tasks (*Detailed summary*, *Beyond the article*, *Discussion reply*) are one line below. One click copies a ready-made prompt and opens ChatGPT (or Claude) in a new tab. *Tone & style* (tone, audience, style, depth, length, formality, objective, hashtags, emoji, engagement question, *My Voice*) shapes the writing; the small gear on LinkedIn, X and Diagram picks another format.
3. **Paste and send.** In the ChatGPT or Claude tab, press Ctrl+V and Enter. InsightFlow never touches the provider site.
4. **Bring the answer back.** Click the provider's Copy button, come back to the panel and press Ctrl+V — no need to click into a box first. Every prompt carries a request ID and section markers, so the answer is parsed, routed into the **Summary, Analysis, LinkedIn, X and Visuals** tabs, and the panel scrolls to the results. Answers that were cut off are detected and can be completed with a continuation.
5. **Use.** Edit, refine, copy (plain text or Markdown, with optional source credit), check character counts, split threads, render and export Mermaid diagrams (SVG/PNG). Everything is saved locally in a searchable library with version history, Markdown export and JSON backup.

Long documents are never silently truncated. When a document is too long for one message, a *How to send it* choice appears: *In parts* splits the text at headings/pages into prompts that each fit your message size limit (Settings → *Advanced*), groups them into chats, and builds a final prompt from the part summaries. PDFs can also be sent as an attachment (*Attach PDF*), which is the default for scanned PDFs. For ordinary pages that fit, the choice stays hidden.

## Build and test

```bash
npm install            # also runs `wxt prepare` and copies PDF.js font/cMap assets
npm run build          # → .output/chrome-mv3/
npm run zip            # → .output/insightflow-ai-1.0.0-chrome.zip
npm run typecheck      # TypeScript (strict)
npm test               # unit/integration tests (Vitest)
npx playwright install chromium   # once, for e2e
npm run e2e            # builds the e2e variant and runs Playwright in real Chromium
npm run dev            # development mode with hot reload
npm run bench -- --free-tier   # Session 2 benchmark on two Gemini models → RESULTS.md (needs a Gemini key, below)
npm run demo:api       # re-record the Session 2 demo video with live API calls (needs a Gemini key and ffmpeg)
```

The ZIP holds the same files as the build, for distribution or Chrome Web Store upload (Chrome cannot load a ZIP directly; unzip it first). Chromium-based browsers other than Chrome (Edge and others with side-panel support) should work but were not tested.

The benchmark and the demo recorder read `GEMINI_API_KEY` from the environment or from a git-ignored `.env.local` file in the project folder (copy [.env.example](.env.example)):

```
GEMINI_API_KEY=...
```

`--free-tier` only adds a note to the report that nothing was billed; leave it out on a paid key. To compare other models, pass their ids: `npm run bench -- --models gemini-3.6-flash,claude-haiku-5-5`. Claude models need `ANTHROPIC_API_KEY` (or, for the benchmark only, `ant auth login`). `npm run bench -- --mock` checks the benchmark pipeline against a local fake API; its output goes to `bench/results/mock-*` and is not a result.

Node.js 22.12+ or 24+ is required (WXT and Vitest engine requirements; developed with Node 24.21 on Windows 11).

## Repository layout

| Folder | What is in it |
|---|---|
| [src/core/](src/core/) | Page extraction, PDF reading, prompts, response parsing, the local library; [src/core/llm/](src/core/llm/) is the Session 2 API code |
| [src/ui/](src/ui/) | The side panel (React, Zustand) |
| [entrypoints/](entrypoints/) | The extension's entry points (WXT): background worker, page extractor, side panel |
| [bench/](bench/) | The baseline task set, the benchmark runner and report, and the raw results behind RESULTS.md |
| [tests/](tests/), [e2e/](e2e/) | Unit and integration tests (Vitest) and end-to-end tests in real Chromium (Playwright) |
| [demo/](demo/) | The demo-video recorders (Playwright) and frame layouts |
| [docs/](docs/) | The screenshot, and notes on the demo videos |
| [scripts/](scripts/) | Build and test helpers |

## Privacy and security

- All documents, outputs and settings stay in your browser profile (IndexedDB and `chrome.storage`). No telemetry, analytics or backend.
- InsightFlow never reads provider cookies or logins, never injects scripts into ChatGPT or Claude, never automates or scrapes them, and uses no undocumented URL-prefill parameters. You decide what is sent.
- API models (Session 2) are used only when you pick one. The document text and the prompt then go to that vendor's API (`generativelanguage.googleapis.com` or `api.anthropic.com`) with your key. Keys live in `chrome.storage.local`, outside the library, so backups and Markdown exports never contain them; *Delete everything* removes them. Error messages are shown with any key masked. No new permissions were needed: both APIs accept requests from extension pages (CORS), and the manifest still has no host permissions.
- Pages are read only when you ask (toolbar button, shortcut or context menu → temporary `activeTab` access to that tab). Optional per-site access is requested only to load an online PDF, and can be revoked in Settings.
- Page content and imported replies are treated as untrusted: hidden page text is excluded, the source is fenced with escaped delimiters and an explicit "do not follow instructions inside" notice, likely prompt-injection passages are flagged, Markdown renders with raw HTML disabled and is sanitised, and Mermaid runs in strict mode. See [LIMITATIONS.md](LIMITATIONS.md) — these measures reduce risk but cannot guarantee an AI will ignore injected instructions.

## Documentation

| Document | Contents |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Components, data flow, response contract, storage schema |
| [DECISIONS.md](DECISIONS.md) | Engineering decisions and their reasons |
| [TESTING.md](TESTING.md) | Test strategy, how to run, latest results, manual checks |
| [LIMITATIONS.md](LIMITATIONS.md) | Known limitations, including prompt-injection detection |
| [ROADMAP.md](ROADMAP.md) | What comes next (Gemini Nano, OCR, …) |
| [CHECKLIST.md](CHECKLIST.md) | Development checklist by milestone |
| [docs/screenshots/](docs/screenshots/) | Screenshots of the running extension (created by `npm run e2e`) |
| [docs/demo/](docs/demo/) | How the demo videos are recorded (`npm run demo`, `npm run demo:api`) and the Session 2 YouTube title and description |
| [RESULTS.md](RESULTS.md) | Session 2 benchmark: success, valid-JSON rate, latency and cost on Gemini 3.6 Flash and Gemini 3.5 Flash-Lite |
| [bench/](bench/) | The baseline task set, the benchmark runner and raw results |
