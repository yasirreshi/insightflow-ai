# Benchmark: structured JSON on two Gemini models

`npm run bench` runs the **baseline task set** on two API models through the extension's own code path (prompt builder → official SDK, streaming → JSON schema validation → one retry with the errors) and writes:

- `bench/results/<start time>.json`: every run, with attempts, validation issues, time to first text, total time, tokens and cost;
- `RESULTS.md` (project root): the results table.

By default the two models are **Gemini 3.6 Flash** (`gemini-3.6-flash`, the extension's default) and **Gemini 3.5 Flash-Lite** (`gemini-3.5-flash-lite`), the same two the demo video uses. Both are on the Gemini API free tier, so one free key from [Google AI Studio](https://aistudio.google.com/apikey) is enough. Any Gemini or Claude model id can be passed instead (DECISIONS.md, D-36 and D-37).

## The task set (`tasks.ts`)

Ten requests, built from the saved test pages in `tests/fixtures/site/` with the same extraction and prompts the side panel uses. Together they cover every section shape in the schema.

| Task id | What it asks for | Sections |
|---|---|---|
| `article-quick` | Quick summary | 3 |
| `article-analyse` | Critical analysis | 8 |
| `article-explain` | Explain simply | 6 |
| `article-linkedin` | LinkedIn post (≤ 3,000 characters) | 1 |
| `article-x-thread` | X thread (≤ 280 weighted characters per post) | 1 |
| `article-visual` | Mermaid diagram, infographic brief, image prompt | 3 |
| `article-full-pack` | Everything at once | 11 |
| `paper-research-pack` | Paper review of an HTML research paper | 18 |
| `reddit-discuss` | Reply to a Reddit thread | 2 |
| `news-summarise` | Detailed summary of a short news page | 7 |

## Running it

```
cp .env.example .env.local      # then fill in GEMINI_API_KEY
npm run bench -- --free-tier    # both Gemini models, every task once (20 requests); notes in RESULTS.md that nothing was billed
npm run bench                   # the same on a paid key (RESULTS.md then reports the cost as billed)
npm run bench -- --repeat 3     # three runs per task and model, for steadier latency figures
npm run bench -- --models gemini-3.6-flash,gemini-3.8-flash --tasks article-quick,article-x-thread
npm run bench -- --models gemini-3.6-flash,claude-haiku-5-5   # Gemini against Claude (needs ANTHROPIC_API_KEY or `ant auth login`)
npm run bench -- --effort medium
npx tsx bench/report.ts bench/results/<file>.json   # re-render RESULTS.md from saved results
```

On the free tier the per-minute limits are low, and at busy times Google answers with 503 "high demand". A request that ends with a 429, a 5xx or a network error ("fetch failed") is run again after a pause of 20 s, then 45 s, 90 s, 3 min and 5 min; the report says how often that happened, and a run that still has no reply after the five pauses is reported as "got no reply". The waits are not counted in the latency figures, but time a request spends queued at Google before it answers is, so free-tier latency varies a lot with demand.

The free tier also has a **daily** limit per model. On 15 Dec 2026 the API reported it as 20 requests per day for `gemini-3.8-flash` (which is why it is no longer the default) (quota `GenerateRequestsPerDayPerProjectPerModel-FreeTier`; it resets at midnight Pacific time). One benchmark run uses at least 10 requests per model, more with retries, so run it at most once a day per key, and record the demo video on a model that still has requests left (`DEMO_FIRST_MODEL`, see `docs/demo/README.md`). A run refused for quota is reported as "got no reply", separately from replies that failed validation.

`npm run bench -- --mock` answers every request from a local fake API, to check the pipeline without keys or cost. Its files are named `mock-*`, are git-ignored, and never replace RESULTS.md.

Only the result file that RESULTS.md was built from is committed (`bench/results/` is otherwise git-ignored), so the table can always be traced back to its raw runs.

## Definitions

- **Success**: the final reply is valid JSON, matches the task's schema including InsightFlow's own checks, and every section was imported, after at most one retry.
- **Valid JSON, 1st reply**: the first reply parses. **Matches schema, 1st reply**: it also passes validation without a retry.
- **Latency**: request start to last streamed token, summed over attempts, measured in the client. **First token**: until the first answer text arrives.
- **Cost**: reported input and output tokens (thinking included) × the paid-tier list price of that model id in `src/core/llm/models.ts`. On the free tier nothing is billed; the column then shows what the same tokens would cost on a paid key.
