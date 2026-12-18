# Demo video

The videos and their generated files are not committed to git (they are large, and they go to YouTube); this README and `s2-youtube.md` are. `npm run demo` (Session 1) and `npm run demo:api` (Session 2, below) create them again.

| File | What it is |
|---|---|
| `insightflow-ai-demo.mp4` | The demo: 2:17, 1920 × 1080, 30 fps, H.264 MP4, no audio track. Ready to upload to YouTube as is. |
| `thumbnail.png` | A 1280 × 720 custom thumbnail. |
| `chapters.txt` | Chapter timestamps, already included in the description below. |
| `recording.json` | Length, frame count, size and the on-screen captions. |

## YouTube upload text

**Title** (92 characters):

```
InsightFlow AI – Turn Any Article into a Summary, LinkedIn Post, X Thread & Diagram (Chrome)
```

**Description:**

```
InsightFlow AI is a Chrome side panel that turns articles, posts, research papers and PDFs into summaries, critical analysis, LinkedIn posts, X threads and diagrams, using your own ChatGPT or Claude account. No API keys, no server, no telemetry.

How it works
1. Open a page and click the InsightFlow toolbar button (or "Analyse page").
2. Pick what you want. One click copies a ready-made prompt and opens ChatGPT or Claude.
3. Paste and send it in your own chat, then copy the answer.
4. Back in the panel, press Ctrl+V. The answer is sorted into tabs.

Chapters
0:00 Intro and capturing a page
0:15 See exactly what gets sent
0:26 One click to ChatGPT
0:49 Bring the answer back
1:04 Analysis, posts and diagrams
1:32 Tone, style and Claude
1:50 PDFs, your library and dark mode

Privacy
• Pages are read only when you ask.
• Everything is stored locally in your browser.
• InsightFlow never logs in to, reads or types on ChatGPT or Claude.

About this video: it was recorded from the extension using a sample article and a recorded sample answer, so the ChatGPT step is described on screen rather than shown.
```

**Tags:**

```
chrome extension, chatgpt, claude, ai summarizer, article summarizer, linkedin post generator, x thread, twitter thread, research paper summary, pdf summary, productivity, side panel
```

If the extension has a public install link (Chrome Web Store or a GitHub release), add it as the first line of the description.

## What the video shows

Everything in the side panel is the real extension, driven step by step:
- capturing a page;
- the source text, with hidden-text and prompt-injection warnings;
- the one-click hand-off and the prompt;
- importing the answer with Ctrl+V;
- the Summary, Analysis, LinkedIn, X and Visuals tabs;
- Refine;
- Tone & style;
- switching to Claude;
- PDF import;
- the library;
- dark mode.

Some parts are staged:
- **The article** is the synthetic test page from `tests/fixtures/site/article.html`. The paper is `tests/fixtures/pdf/paper-2col.pdf`.
- **ChatGPT is not shown.** The step where you paste, send and copy in your own chat appears as a card that describes it. The answer that is imported is the recorded test reply `tests/fixtures/responses/chatgpt-full-pack.txt`. The video says this on screen.
- **The window is drawn.** The panel runs as a page at side-panel width, which is the same `sidepanel.html` that Chrome shows. It is placed beside the article inside a drawn browser-style frame. The cursor, highlights, keycaps and captions are added when the frames are composed.

There is no voice-over. To add music, use YouTube Studio → Editor → Audio, which offers free tracks.

## Re-recording

```
npm run demo
```

This builds the test variant of the extension, drives it through the storyboard in `demo/record-demo.spec.ts`, renders each frame in `demo/compositor.html` and encodes the result with ffmpeg. It needs `ffmpeg` on the PATH, or `FFMPEG=/path/to/ffmpeg`. It takes about 3 minutes and rewrites every file in this folder. The script stops with an error if a step fails, so a broken feature cannot silently end up in the video. It also checks that every chapter is at least 10 seconds long, which YouTube requires.

---

# Session 2 demo video (API models)

The Session 2 video walks through the assignment one requirement at a time, in the real extension with live calls to the Gemini API. A checklist bar at the top of every frame shows which requirement is on screen and which are done:

| Chapter | Requirement | What is on screen |
|---|---|---|
| 1. Connect to Gemini Flash | Connect the extension to Gemini Flash | The key field in Settings (masked), the *Gemini API* provider and the **Model** menu in the side panel. |
| 2. The reply streams in | Streaming | A Quick summary request. The live panel counts characters and seconds while the raw JSON arrives; a magnifier card on the left highlights the newest text. |
| 3. JSON that follows a schema | Structured output | The JSON schema sent with the request, side by side with the reply. |
| 4. Every reply is validated | Validation | The pipeline row (Stream → Valid JSON → Schema → Import) and the validation result for the reply. |
| 5. Validation fails: one retry, with the error message | Retry once and include the error | **Test the retry** is switched on, so one section is removed from the model's first reply. The *Schema* step fails, the exact message sent back to the model is shown, and the model's second, real reply passes. |
| 6. A second model | Two models | The Model menu switched to a second Gemini model and the same request run again, with the two runs compared. |
| Results | Results table | The benchmark table from RESULTS.md: success, valid-JSON rate, latency and cost per model. |

By default the video uses the same two models as the benchmark, Gemini 3.6 Flash and Gemini 3.5 Flash-Lite, both on the free tier (DECISIONS.md, D-36 and D-37).

**The current recording** (17 Dec 2026 UTC, 2:36; [on YouTube](https://youtu.be/qkFajeglx8Q)) uses the defaults: **Gemini 3.6 Flash** for chapters 1 to 5 and **Gemini 3.5 Flash-Lite** for chapter 6, the same two models as the benchmark in the results chapter (`npm run demo:api`). No request was refused, so nothing was restarted. Gemini 3.6 Flash waited 75 s, 95 s and 106 s for its first token (the free tier queues requests); the video shortens these waits, and the captions give the real times. `s2-recording.json` has each run's status line and metrics.

Recording needs a Gemini key (free from [Google AI Studio](https://aistudio.google.com/apikey)):

```
# .env.local in the project folder (git-ignored), or an environment variable
GEMINI_API_KEY=...
```

```
npm run bench -- --free-tier   # first, so the video can show the RESULTS.md table
npm run demo:api               # needs ffmpeg on the PATH, or FFMPEG=/path/to/ffmpeg
DEMO_FIRST_MODEL=gemini-3.8-flash npm run demo:api    # another first model from the Model menu
DEMO_SECOND_MODEL=gemini-3.8-flash npm run demo:api   # another second model
```

`demo/record-api-demo.spec.ts` drives the extension and takes screenshots of the side panel while the reply streams. `demo/compositor-s2.html` draws each frame (checklist bar, panel, explainer cards, captions, cursor), and ffmpeg encodes them. If Google answers 503 (busy) or 429 (rate limit), the request is started again after a pause; the restarts are listed in `s2-recording.json` and in the YouTube description.

It writes these files to this folder:

| File | What it is |
|---|---|
| `s2-api-demo.mp4` | The video (2:36), 1920 × 1080, 30 fps, H.264, no audio. |
| `s2-thumbnail.png` | A 1280 × 720 thumbnail. |
| `s2-chapters.txt` | Chapter timestamps (each at least 10 s, as YouTube requires). |
| `s2-youtube.md` | Title and description for YouTube, with the chapters and the repository link filled in. |
| `s2-recording.json` | Length, captions, and the status and metrics line of each live run in the video. |

Only `s2-youtube.md` and this README are committed; the video and the other generated files are git-ignored, because they can be made again with the commands above (and the video goes to YouTube).

What is shown as it happened, and what is not:
- **The retry.** A real model rarely fails on demand, so the retry is triggered with the panel's **Test the retry** switch (DECISIONS.md, D-39): it removes one section from the model's real first reply before validation. The video says so on screen. The validation error, the retry message and the model's second reply are real, and the switch is available to anyone using the extension.
- **Streaming** is shown in real time when it takes a few seconds. A stream shorter than 3.5 s (both models stream a Quick summary in one or two seconds once it starts) is shown slowed down so it can be seen arriving, and one longer than the chapter allows is sped up; either way the caption gives the real duration and the factor, and the character count of the complete reply. A wait for the first token longer than about 2 seconds is shortened, and the caption gives the real wait.
- **Costs** are shown at paid-tier list prices; on a free-tier key nothing is billed.
- As in Session 1, the article is the synthetic test page, and the window frame, cursor and captions are drawn when the frames are composed.

`DEMO_DRY_RUN=1 npm run demo:api` records the same storyboard with simulated answers into `test-results/s2-demo-dry-run/`, to check the layout without keys or cost. Its end card says *DRY RUN* and it must not be uploaded.

Upload: YouTube Studio → Create → Upload video → `s2-api-demo.mp4`; paste the title and description from `s2-youtube.md`; set the thumbnail to `s2-thumbnail.png`. Then share the link on the LMS.
