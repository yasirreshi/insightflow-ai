# Results: structured JSON output on Gemini 3.6 Flash (`gemini-3.6-flash`) and Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`)

Baseline task set: 10 tasks × 1 run per model, run on 2026-12-16 through the extension's own code path (prompt builder → official SDK with streaming → JSON Schema validation → one retry that includes the error messages). Effort/thinking level: `low`.

| Model | Success | Valid JSON, 1st reply | Matches schema, 1st reply | Retried → fixed | Latency, median (p90) | First token, median | Cost, whole set | Cost per task |
|---|---|---|---|---|---|---|---|---|
| Gemini 3.6 Flash `gemini-3.6-flash` | 100% (10/10) | 100% (10/10) | 100% (10/10) | 0 → 0 | 56.9 s (259.7 s) | 54.7 s | $0.044 | $0.0044 |
| Gemini 3.5 Flash-Lite `gemini-3.5-flash-lite` | 90% (9/10) | 90% (9/10) | 90% (9/10) | 0 → 0 | 5.2 s (11.6 s) | 2.0 s | $0.017 | $0.0017 |

- **Success**: the final reply is valid JSON, matches the task schema (including InsightFlow’s own checks: X’s weighted 280-character limit, Mermaid diagram rules, item counts, text lengths), and every section was imported, after at most one retry.
- **Valid JSON, 1st reply**: the first reply parses with `JSON.parse`. **Matches schema** also requires it to pass validation with no retry.
- **Latency**: from sending the request to the last streamed token, retry included, measured in the client. **First token**: until the first answer text streams in (thinking happens before it).
- **Cost**: tokens reported by each API × paid list price (thinking tokens are billed as output). Gemini 3.6 Flash: $0.75 / $3.75 per million input / output tokens (introductory price through 31 Dec 2026; $1.50 / $7.50 from 1 Jan 2027; [source](https://ai.google.dev/gemini-api/docs/pricing), checked 2026-12-15). Gemini 3.5 Flash-Lite: $0.30 / $2.50 per million input / output tokens (paid Standard tier, text input; [source](https://ai.google.dev/gemini-api/docs/pricing), checked 2026-12-15). **This run used the Gemini API free tier, so nothing was billed**; the cost columns show what the same tokens cost on the paid tier.
- Tokens used: Gemini 3.6 Flash 17,635 in / 8,152 out (0 thinking); Gemini 3.5 Flash-Lite 14,931 in / 5,194 out (0 thinking).
- On the free tier, a request can wait in Google’s queue before the model starts answering. That time is part of the latency and first-token figures, so they reflect the free tier’s load at the time of the run, not only the model’s speed.
- **Gemini 3.5 Flash-Lite: 1 of 10 runs got no reply.** The request failed with a busy error (503), even after five pauses, so it says nothing about the model’s output; it is counted as a failure above. Of the 9 runs that got a reply, 9 succeeded (100%).

## Per task

| Task | Sections | Gemini 3.6 Flash | Gemini 3.5 Flash-Lite |
|---|---|---|---|
| Quick summary (article) (`article-quick`) | 3 | ✓ · 56.5 s · $0.0035 | ✓ · 12.8 s · $0.0018 |
| Critical analysis, 8 sections (`article-analyse`) | 8 | ✓ · 80.1 s · $0.0041 | ✓ · 11.2 s · $0.0024 |
| Explain simply, 6 sections (`article-explain`) | 6 | ✓ · 29.8 s · $0.0042 | ✓ · 8.5 s · $0.0024 |
| LinkedIn post (≤ 3,000 chars) (`article-linkedin`) | 1 | ✓ · 41.6 s · $0.0026 | ✓ · 8.1 s · $0.0012 |
| X thread (≤ 280 per post) (`article-x-thread`) | 1 | ✓ · 48.5 s · $0.0025 | ✓ · 2.8 s · $0.0012 |
| Mermaid diagram + infographic + image prompt (`article-visual`) | 3 | ✓ · 258.0 s · $0.0046 | ✓ · 2.8 s · $0.0016 |
| Everything at once, 11 sections (`article-full-pack`) | 11 | ✓ · 37.9 s · $0.0098 | ✗ error · 0.0 s · $0 |
| Paper review, 18 sections (`paper-research-pack`) | 18 | ✓ · 200.9 s · $0.0075 | ✓ · 5.2 s · $0.0038 |
| Reply to a Reddit thread (`reddit-discuss`) | 2 | ✓ · 57.2 s · $0.0020 | ✓ · 2.9 s · $0.0012 |
| Full summary of a short news page, 7 sections (`news-summarise`) | 7 | ✓ · 274.6 s · $0.0031 | ✓ · 3.2 s · $0.0019 |

## First-reply problems and errors

- **Gemini 3.5 Flash-Lite · article-full-pack**: request error: The model is busy or unavailable right now. Wait a moment and try again. (503) got status: UNAVAILABLE. (no reply after five pauses)

## How it was run

- `npm run bench -- --models gemini-3.6-flash,gemini-3.5-flash-lite --free-tier` (see `bench/run.ts`); task set in `bench/tasks.ts`, built from the saved pages in `tests/fixtures/site` with the extension's own extraction and prompts.
- Runs are sequential, the models interleaved task by task. 8 runs got no reply at first (rate limit, busy model or network error) and were started again after a pause; only the last attempt is counted (1 still got no reply, see above). Node v24.21.0; `@anthropic-ai/sdk` 1.21.0, `@google/genai` 3.9.0.
- Raw data for every run (tokens, timings, validation issues): [`bench/results/2026-12-16T15-23-33-799Z.json`](bench/results/2026-12-16T15-23-33-799Z.json).
