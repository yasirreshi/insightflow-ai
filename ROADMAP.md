# Roadmap

Ordered by expected value. None of these are implemented in the MVP.

## Next

1. **Verify against the live providers.** Run the manual checks in [TESTING.md](TESTING.md) with real ChatGPT and Claude accounts. Add any reply format variations to `tests/fixtures/responses/` as new recorded fixtures (with personal content removed).
2. **Chrome Web Store release.** Write a store listing and a privacy-practices declaration (no data collection), and prepare screenshots at store sizes. Explain each permission in the review notes; DECISIONS.md D-04 to D-07 already state the reasons.
3. **Accessibility audit.** The UI uses semantic roles, labels and keyboard-operable controls, but it has not been tested with a screen reader or audited against WCAG 2.2 AA.
4. **More site adapters.** Medium and Substack (paywall-aware), Hacker News threads, GitHub READMEs and issues, YouTube transcripts (when shown on the page), and arXiv abstract pages linked to their PDFs.

## On-device AI (Gemini Nano)

The `LocalModelProvider` interface in `src/core/providers/providers.ts` is reserved for Chrome's built-in AI. An implementation should:

- feature-detect the current Prompt API (`LanguageModel.availability()`) and handle the download states;
- budget with `contextWindow`, `contextUsage` and `measureContextUsage()` — not deprecated aliases — and use the existing Parts and synthesis pipeline when a document does not fit;
- reuse the response contract, so local replies go through the same parser and importer;
- stay optional, never replacing the user's choice of ChatGPT or Claude.

Good first uses are quick local tasks (30-second summary, X post length tightening, tag suggestions), where a small model is adequate and the reply never leaves the device.

## Later

- **OCR for scanned PDFs**, using a locally bundled WASM engine (for example Tesseract) with per-page progress and cancellation. No remote code.
- **Image generation hand-off** for infographic and image-prompt specs (copy the spec and open an image tool, mirroring the text hand-off).
- **Library sync** through a user-chosen file or folder (File System Access API), so the extension never needs an account or server.
- **Optional API-key providers** for users who prefer direct API calls. They would be off by default, keys would be stored locally, and the request would be shown before sending.
- **Exports** to Obsidian and Notion-compatible Markdown with front matter, and to DOCX.
- **Internationalisation** of the UI, plus an output-language setting (prompts currently do not specify a language, so the model usually answers in the language of the prompt).
- **Firefox and Safari ports.** Their side-bar APIs differ; WXT supports both targets.
- **Persisted search index** for very large libraries.
