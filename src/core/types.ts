/**
 * InsightFlow common document model and shared domain types.
 * Pure TypeScript: no React, no Chrome APIs.
 */

export type SourceKind =
  | 'article'
  | 'blog'
  | 'linkedin'
  | 'x'
  | 'reddit'
  | 'docs'
  | 'paper-html'
  | 'paper-pdf'
  | 'pdf'
  | 'selection'
  | 'manual';

export const SOURCE_KIND_LABEL: Record<SourceKind, string> = {
  article: 'Article',
  blog: 'Blog post',
  linkedin: 'LinkedIn',
  x: 'X post',
  reddit: 'Reddit',
  docs: 'Documentation',
  'paper-html': 'Research paper',
  'paper-pdf': 'Research paper (PDF)',
  pdf: 'PDF',
  selection: 'Selected text',
  manual: 'Pasted text',
};

export type Block =
  | { type: 'heading'; level: number; text: string; page?: number }
  | { type: 'paragraph'; text: string; page?: number }
  | { type: 'list'; ordered: boolean; items: string[]; page?: number }
  | { type: 'table'; rows: string[][]; caption?: string; page?: number }
  | { type: 'figure'; caption: string; page?: number }
  | { type: 'quote'; text: string; page?: number }
  | { type: 'code'; text: string; page?: number }
  | { type: 'post'; author?: string; time?: string; text: string; role?: 'main' | 'thread' | 'reply' }
  | { type: 'page'; page: number };

export interface InjectionFinding {
  rule: string;
  snippet: string;
  index: number;
}

export interface ExtractionInfo {
  method: string;
  confidence: number; // 0..1
  warnings: string[];
  extractedAt: string;
  suspicious: InjectionFinding[];
}

export interface PdfInfo {
  fileName?: string;
  pageCount: number;
  emptyPages: number[];
  likelyScanned: boolean;
  fileSize?: number;
}

export interface SourceDocument {
  id: string;
  kind: SourceKind;
  title: string;
  authors: string[];
  publishedAt?: string;
  url?: string;
  siteName?: string;
  description?: string;
  language?: string;
  blocks: Block[];
  headings: string[];
  tables: number;
  figureCaptions: string[];
  references: string[];
  /** Canonical serialisation sent to providers. Editable by the user. */
  text: string;
  /** The text exactly as extracted (kept so edits can be reverted). */
  originalText: string;
  wordCount: number;
  extraction: ExtractionInfo;
  pdf?: PdfInfo;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string;
  saved: boolean;
  tags: string[];
  textVersions: { text: string; at: string; note: string }[];
}

/** Result returned by the in-page extractor (before ids/hashes are assigned). */
export interface ExtractedContent {
  kind: SourceKind;
  title: string;
  authors: string[];
  publishedAt?: string;
  url?: string;
  siteName?: string;
  description?: string;
  language?: string;
  blocks: Block[];
  references: string[];
  method: string;
  confidence: number;
  warnings: string[];
  /** Set when the page is a PDF rendered by Chrome's viewer. */
  pdfUrl?: string;
}

/** Chat providers used by copy-and-paste hand-off (S1). */
export type HandoffProviderId = 'chatgpt' | 'claude';
/** Models called directly through their APIs, with streaming and JSON output (S2). */
export type ApiProviderId = 'gemini-flash' | 'claude-haiku';
export type ProviderId = HandoffProviderId | ApiProviderId;

export const API_PROVIDER_IDS: ApiProviderId[] = ['gemini-flash', 'claude-haiku'];
export const ALL_PROVIDER_IDS: ProviderId[] = ['chatgpt', 'claude', 'gemini-flash', 'claude-haiku'];

export function isApiProvider(p: ProviderId | undefined): p is ApiProviderId {
  return p === 'gemini-flash' || p === 'claude-haiku';
}

export type TabId = 'source' | 'summary' | 'analysis' | 'linkedin' | 'x' | 'visuals';

export type TaskId =
  | 'quick'
  | 'full-pack'
  | 'research-pack'
  | 'summarise'
  | 'analyse'
  | 'explain'
  | 'beyond'
  | 'linkedin'
  | 'x'
  | 'discuss'
  | 'visual'
  | 'refine'
  | 'visual-fix'
  | 'part'
  | 'synthesis';

export type ProcessingMode = 'paste' | 'parts' | 'attach';

export type JobStatus = 'pending' | 'imported' | 'partial' | 'failed';

export interface Job {
  id: string;
  docId: string;
  task: TaskId;
  taskLabel: string;
  provider: ProviderId;
  mode: ProcessingMode;
  expectedSections: string[];
  prompt: string;
  promptChars: number;
  promptTokens: number;
  createdAt: string;
  status: JobStatus;
  /** Raw responses (initial + continuations), preserved verbatim. */
  raw: string[];
  importedAt?: string;
  warnings: string[];
  /** For refine / fix-up jobs: output being refined. */
  targetOutputId?: string;
  /** For long-document part jobs. */
  partIndex?: number;
  partCount?: number;
  /** For synthesis jobs: the task whose sections are produced. */
  synthesisOf?: TaskId;
  chatNumber?: number;
  /** Groups the part jobs (and synthesis job) of one long-document run. */
  runId?: string;
  /** Options the job was created with (diagram type, formats, …). */
  options?: TaskOptions;
  /** Set for jobs run through an API model: every attempt, its validation result, timing and cost. */
  api?: ApiRunRecord;
}

/** Token counts reported by the provider for one API call. */
export interface ApiUsage {
  inputTokens: number;
  /** All billed output tokens, including thinking tokens. */
  outputTokens: number;
  /** The part of outputTokens spent on thinking (0 when the provider does not report it). */
  thinkingTokens: number;
}

export interface ValidationIssue {
  /** JSON path such as `$.sections.x_thread[2]`. */
  path: string;
  message: string;
}

export interface ApiAttempt {
  /** 1 for the first request, 2 for the retry. */
  n: number;
  /** The reply text exactly as streamed (as changed by the retry test, when `altered` is set). */
  raw: string;
  /** JSON.parse succeeded. */
  jsonValid: boolean;
  /** Parsed and passed every schema and content check. */
  valid: boolean;
  issues: ValidationIssue[];
  /** Milliseconds from sending the request to the first streamed character. */
  ttftMs: number | null;
  /** Milliseconds from sending the request to the end of the stream. */
  totalMs: number;
  usage: ApiUsage;
  costUsd: number;
  stopReason: string;
  /** Provider or network error, when the call itself failed. */
  error?: string;
  /** Set when the "Test the retry" switch changed this reply before validation: what was changed. */
  altered?: string;
}

export interface ApiRunRecord {
  model: string;
  effort: ApiEffort;
  attempts: ApiAttempt[];
  /** The final reply passed validation. */
  valid: boolean;
  totalMs: number;
  costUsd: number;
  usage: ApiUsage;
}

export type ApiEffort = 'low' | 'medium';

export interface ApiSettings {
  /** Model id sent to each API (editable, so a newer model can be used without an update). */
  models: Record<ApiProviderId, string>;
  /** Thinking effort: Claude `output_config.effort`, Gemini `thinkingLevel`. */
  effort: ApiEffort;
}

export type OutputVersionSource = 'import' | 'edit' | 'refine' | 'restore';

export interface OutputVersion {
  content: string;
  at: string;
  source: OutputVersionSource;
  provider?: ProviderId;
  /** API model id that wrote this version (API runs only). */
  model?: string;
  jobId?: string;
}

export interface Output {
  id: string;
  docId: string;
  sectionId: string;
  title: string;
  tab: TabId;
  group: string;
  versions: OutputVersion[];
  current: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderBudget {
  /** Advisory maximum characters for a single prompt. */
  promptChars: number;
  /** Advisory cumulative tokens for one conversation (prompts + replies). */
  conversationTokens: number;
}

export type Sentiment = 'critical' | 'neutral' | 'positive' | 'explanatory' | 'contrarian' | 'curious';
export type Audience = 'general' | 'engineers' | 'aiml' | 'researchers' | 'executives' | 'students' | 'custom';
export type WritingStyle = 'analytical' | 'storytelling' | 'punchy' | 'academic' | 'conversational' | 'my-voice';
export type Length = 'short' | 'medium' | 'long';
export type Formality = 'casual' | 'balanced' | 'formal';
export type Objective = 'inform' | 'educate' | 'discussion' | 'persuade' | 'opinion' | 'promote-learning';
export type EmojiLevel = 'none' | 'minimal' | 'moderate';

export interface CommControls {
  sentiment: Sentiment;
  audience: Audience;
  customAudience: string;
  style: WritingStyle;
  depth: number; // 1..5
  length: Length;
  formality: Formality;
  objective: Objective;
  hashtags: boolean;
  hashtagCount: number;
  emoji: EmojiLevel;
  engagementQuestion: boolean;
}

export interface VoiceProfile {
  description: string;
  samples: string[];
}

export interface Settings {
  defaultProvider: ProviderId;
  budgets: Record<ProviderId, ProviderBudget>;
  controls: CommControls;
  voice: VoiceProfile;
  attribution: boolean;
  autoSaveDocuments: boolean;
  api: ApiSettings;
}

export type LinkedInFormat = 'post' | 'article' | 'comment';
export type XFormat = 'post' | 'thread' | 'reply';
export type DiagramType =
  | 'concept_map'
  | 'architecture'
  | 'aiml_architecture'
  | 'dataflow'
  | 'methodology'
  | 'flowchart'
  | 'timeline'
  | 'mindmap';

export interface TaskOptions {
  linkedinFormat?: LinkedInFormat;
  xFormat?: XFormat;
  diagram?: DiagramType;
  /** Text being replied to (LinkedIn comment, X reply, discussion response). */
  replyTo?: string;
  /** Free-form extra instruction from the user. */
  extra?: string;
}
