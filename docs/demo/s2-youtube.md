# YouTube upload text (Session 2 demo)

Video: s2-api-demo.mp4 (2:36) · Thumbnail: s2-thumbnail.png

## Title

InsightFlow AI (Session 2): Gemini Flash in a Chrome extension — streaming, schema-validated JSON, one retry

## Description

InsightFlow AI is a Chrome side panel that turns the page you are reading into summaries, analysis, posts and diagrams. For Session 2 it calls Gemini Flash directly through the Gemini API (Google's official Gen AI SDK, @google/genai). Each chapter shows one requirement of the assignment:

1. Connect to Gemini Flash: an API key in Settings, the SDK called from the side panel, the model chosen in the panel (Gemini 3.5 Flash-Lite, gemini-3.5-flash-lite).
2. Streaming: the reply appears while it arrives. The captions give the real timing; a stream shorter than a few seconds is shown slowed down so it can be seen, and the caption says by how much.
3. JSON that follows a schema: every task sends a JSON schema (responseJsonSchema); the reply must be one object that follows it.
4. Every reply is validated: JSON.parse, the schema, and rules the API cannot enforce (X's 280-character limit, Mermaid syntax), before anything is imported.
5. When validation fails, the request is retried once, and the retry carries the exact error message. The failure is triggered with the panel's "Test the retry" switch, which removes one section from the first reply; the model, the stream, the validator and the retry are real.
6. A second model (Gemini 3.8 Flash, gemini-3.8-flash), and the benchmark: the baseline task set on two models, with success, valid-JSON rate, latency and cost (RESULTS.md in the repository).

Recorded from the extension with live Gemini API calls on the free tier, so nothing was billed; the costs shown are paid-tier list prices. Long waits for the first token are shortened, and the captions say so. 7 requests were refused by the free tier as busy or rate-limited (503 or 429) and started again; they are still listed under Past requests in the panel.

Chapters:
0:00 Intro: the assignment
0:11 1. Connect to Gemini Flash (key, SDK, model)
0:27 2. The reply streams in
0:41 3. JSON that follows a schema
0:53 4. Every reply is validated
1:09 5. Validation fails: one retry, with the error message
1:50 6. A second model: Gemini 3.8 Flash
2:13 Results: the baseline task set on two models

Code and results table: <add your repository URL>
