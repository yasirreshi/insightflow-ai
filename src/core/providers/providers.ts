import { isApiProvider, type HandoffProviderId, type ProviderId } from '../types';
import { API_MODELS } from '../llm/models';

/**
 * Hand-off providers (S1). API models (S2) are described in `../llm/models.ts`.
 *
 * Hand-off is user-controlled:
 * InsightFlow copies a prompt and opens the provider's normal website; the user pastes,
 * sends, copies the reply and pastes it back. No credentials, cookies, scripts or
 * automation touch the provider site.
 */
export interface HandoffProvider {
  id: HandoffProviderId;
  kind: 'handoff';
  name: string;
  /** The provider's public start page. No undocumented prefill parameters are used. */
  url: string;
  origin: string;
  steps: string[];
  attachSteps: string[];
}

export const PROVIDERS: Record<HandoffProviderId, HandoffProvider> = {
  chatgpt: {
    id: 'chatgpt',
    kind: 'handoff',
    name: 'ChatGPT',
    url: 'https://chatgpt.com/',
    origin: 'https://chatgpt.com',
    steps: [
      'In the ChatGPT tab, click the message box and press Ctrl+V (⌘V on Mac).',
      'Press Enter to send, and wait for the full reply.',
      'Click the Copy icon under the reply, then come back here and paste it into the import box.',
    ],
    attachSteps: ['Click the + / paperclip button in ChatGPT and attach the PDF file.'],
  },
  claude: {
    id: 'claude',
    kind: 'handoff',
    name: 'Claude',
    url: 'https://claude.ai/',
    origin: 'https://claude.ai',
    steps: [
      'In the Claude tab, click the message box and press Ctrl+V (⌘V on Mac).',
      'Press Enter to send, and wait for the full reply.',
      'Click Copy under the reply, then come back here and paste it into the import box.',
    ],
    attachSteps: ['Click the + / paperclip button in Claude and attach the PDF file.'],
  },
};

export function providerName(id: ProviderId | undefined): string {
  if (!id) return 'Manual';
  return isApiProvider(id) ? API_MODELS[id].name : PROVIDERS[id].name;
}

/**
 * Reserved interface for a future on-device provider (Chrome built-in AI / Gemini Nano).
 * Not implemented in the MVP — see ROADMAP.md. A future implementation must feature-detect
 * the current Prompt API and budget with `contextWindow`, `contextUsage` and
 * `measureContextUsage()`, not deprecated aliases.
 */
export interface LocalModelProvider {
  id: 'chrome-builtin';
  kind: 'local';
  availability(): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>;
  run(prompt: string, signal?: AbortSignal): Promise<string>;
}
