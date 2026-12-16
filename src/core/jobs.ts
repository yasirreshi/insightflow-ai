import { isApiProvider, type Job, type ProcessingMode, type ProviderId, type Settings, type SourceDocument, type TaskId, type TaskOptions } from './types';
import { jsonTaskKey } from './llm/schema';
import { providerName } from './providers/providers';
import { buildPrompt, type PartContext, type RefineTarget } from './prompts/builder';
import { taskLabel } from './prompts/tasks';
import { planConversations, segmentText, type ChatPlan, type Segment } from './segmentation/segment';
import { estimateTokens } from './util/tokens';
import { newJobId, newNonce, newId } from './util/ids';

export interface JobRequest {
  doc: SourceDocument;
  task: TaskId;
  provider: ProviderId;
  mode: ProcessingMode;
  settings: Settings;
  controls: Settings['controls'];
  options?: TaskOptions;
  refine?: { target: RefineTarget & { outputId: string }; instruction: string; sameChat: boolean };
  fix?: { target: RefineTarget & { outputId: string }; error: string };
  part?: PartContext & { runId: string; synthesisOf: TaskId; chatNumber: number };
  synthesis?: { of: TaskId; parts: { index: number; content: string }[]; runId: string };
  jobId?: string;
  now?: Date;
}

/** Build the prompt and the pending Job record for a request. */
export function prepareJob(req: JobRequest): Job {
  const id = req.jobId ?? newJobId();
  const options = req.options ?? {};
  const built = buildPrompt({
    jobId: id,
    nonce: newNonce(),
    task: req.task,
    doc: req.doc,
    controls: req.controls,
    voice: req.settings.voice,
    options,
    mode: req.mode,
    attribution: req.settings.attribution,
    part: req.part,
    synthesis: req.synthesis ? { of: req.synthesis.of, parts: req.synthesis.parts } : undefined,
    refine: req.refine ? { target: req.refine.target, instruction: req.refine.instruction, sameChat: req.refine.sameChat } : undefined,
    fix: req.fix ? { target: req.fix.target, error: req.fix.error } : undefined,
    // API models reply in JSON (validated against a schema); chat hand-off uses the text markers.
    format: isApiProvider(req.provider) ? 'json' : 'markers',
    jsonTask: jsonTaskKey(req.task, req.synthesis?.of),
  });
  return {
    id,
    docId: req.doc.id,
    task: req.task,
    taskLabel: built.taskLabel || taskLabel(req.task, options),
    provider: req.provider,
    mode: req.part ? 'parts' : req.mode,
    expectedSections: built.sections,
    prompt: built.prompt,
    promptChars: built.prompt.length,
    promptTokens: estimateTokens(built.prompt),
    createdAt: (req.now ?? new Date()).toISOString(),
    status: 'pending',
    raw: [],
    warnings: [],
    targetOutputId: req.refine?.target.outputId ?? req.fix?.target.outputId,
    partIndex: req.part?.index,
    partCount: req.part?.count,
    synthesisOf: req.part?.synthesisOf ?? req.synthesis?.of,
    chatNumber: req.part?.chatNumber,
    runId: req.part?.runId ?? req.synthesis?.runId,
    options,
  };
}

export interface PartsPlan {
  runId: string;
  segments: Segment[];
  maxChars: number;
  overheadChars: number;
  chats: ChatPlan[];
  /** Total characters across parts — always equals the document length (nothing dropped). */
  coveredChars: number;
}

/** Plan a long-document run: split losslessly into parts that each fit the prompt budget. */
export function planParts(req: Omit<JobRequest, 'part' | 'synthesis'>): PartsPlan {
  const budget = req.settings.budgets[req.provider];
  const probe = prepareJob({ ...req, task: 'part', part: { index: 99, count: 99, text: '', runId: 'probe', synthesisOf: req.task, chatNumber: 1, pageRange: 'pages 999–999', firstHeading: '' } });
  const overheadChars = probe.promptChars + 200;
  const maxChars = budget.promptChars - overheadChars;
  if (maxChars < 1000) {
    throw new Error(`The ${providerName(req.provider)} prompt budget (${budget.promptChars.toLocaleString()} characters) is too small to split this document. Increase it in Settings.`);
  }
  const segments = segmentText(req.doc.text, maxChars);
  const chats = planConversations(segments.map((s) => s.tokens + estimateTokens(' '.repeat(overheadChars))), budget);
  return { runId: newId('run'), segments, maxChars, overheadChars, chats, coveredChars: segments.reduce((n, s) => n + s.chars, 0) };
}

export function chatForPart(plan: PartsPlan, index: number): number {
  return plan.chats.find((c) => c.parts.includes(index))?.chat ?? 1;
}
