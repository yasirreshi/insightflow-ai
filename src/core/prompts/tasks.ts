import type { DiagramType, SourceKind, TaskId, TaskOptions } from '../types';
import { DIAGRAM_SECTION, DIAGRAM_LABEL } from './sections';

export interface TaskDef {
  id: TaskId;
  label: string;
  description: string;
  /** Goal statement placed at the top of the prompt. */
  goal: string;
}

export const TASKS: Record<TaskId, TaskDef> = {
  quick: {
    id: 'quick',
    label: 'Quick summary',
    description: 'The gist, the key findings and the takeaways — a short reply.',
    goal: 'Give a fast, high-signal summary: the gist in a few sentences, the key findings and the practical takeaways. Keep it short and concrete.',
  },
  'full-pack': {
    id: 'full-pack',
    label: 'Everything',
    description: 'Summary, analysis, LinkedIn post, X thread and a diagram in one long reply.',
    goal: 'Produce a complete reading pack: a quick summary and findings, a critical analysis with your own independent perspective, a LinkedIn post, an X thread, a concept diagram and an infographic brief.',
  },
  'research-pack': {
    id: 'research-pack',
    label: 'Paper review',
    description: 'Peer-review style breakdown of the paper, with a methodology diagram.',
    goal: 'Review this research paper like a careful peer reviewer: problem, motivation, hypothesis, novelty, related work, method, architecture, data, setup, metrics, results, limitations and future work, plus strengths, weaknesses and a methodology diagram.',
  },
  summarise: { id: 'summarise', label: 'Detailed summary', description: 'Summaries at several depths, section by section, plus applications.', goal: 'Summarise the source at several depths and extract its key findings, takeaways and practical applications.' },
  analyse: { id: 'analyse', label: 'Critical analysis', description: 'Strengths, weaknesses, hidden assumptions and counterarguments.', goal: 'Critically evaluate the source as a rigorous, fair-minded expert reviewer.' },
  explain: { id: 'explain', label: 'Explain simply', description: 'Plain-language explanation with analogies and examples.', goal: 'Explain the central concepts of the source so the audience genuinely understands them.' },
  beyond: { id: 'beyond', label: 'Beyond the article', description: 'Implications, related ideas and what to explore next.', goal: 'Go beyond the source: implications, related concepts, alternative interpretations and directions worth exploring. Clearly label everything that is your own thinking.' },
  linkedin: { id: 'linkedin', label: 'LinkedIn post', description: 'A ready-to-post LinkedIn post (or article or comment).', goal: 'Write LinkedIn content that shares a meaningful, original insight drawn from the source.' },
  x: { id: 'x', label: 'X thread', description: 'A thread where every post fits 280 characters (or a single post or reply).', goal: 'Write X content that shares a meaningful, original insight drawn from the source.' },
  discuss: { id: 'discuss', label: 'Discussion reply', description: 'A thoughtful reply for forums, Reddit or comment threads.', goal: 'Write a thoughtful discussion response that adds substance to the conversation about the source.' },
  visual: { id: 'visual', label: 'Diagram', description: 'A diagram of the key ideas, an infographic brief and an image prompt.', goal: 'Turn the source’s key ideas into a clear technical/conceptual diagram, an infographic brief and an image-generation prompt.' },
  refine: { id: 'refine', label: 'Refine', description: 'Improve an existing output.', goal: 'Revise an existing output according to the user’s instructions.' },
  'visual-fix': { id: 'visual-fix', label: 'Fix diagram', description: 'Repair Mermaid code that failed to render.', goal: 'Repair Mermaid diagram code that failed to render, keeping its meaning.' },
  part: { id: 'part', label: 'Document part', description: 'Summarise one part of a long document.', goal: 'Summarise one part of a long document so the parts can later be combined without losing information.' },
  synthesis: { id: 'synthesis', label: 'Synthesis', description: 'Combine part summaries into the final outputs.', goal: 'Combine the part summaries of a long document into final outputs about the whole document.' },
};

export const SECONDARY_TASKS: TaskId[] = ['quick', 'summarise', 'analyse', 'explain', 'beyond', 'linkedin', 'x', 'discuss', 'visual'];

export function isPaperKind(kind: SourceKind): boolean {
  return kind === 'paper-html' || kind === 'paper-pdf';
}

export function defaultDiagram(kind: SourceKind): DiagramType {
  return isPaperKind(kind) ? 'methodology' : 'concept_map';
}

const RESEARCH = [
  'research.problem', 'research.motivation', 'research.hypothesis', 'research.novelty', 'research.related_work',
  'research.methodology', 'research.architecture', 'research.dataset', 'research.setup', 'research.metrics',
  'research.results', 'research.limitations', 'research.future',
];

/** The ordered section ids a task requests. */
export function taskSections(task: TaskId, opts: TaskOptions = {}, kind: SourceKind = 'article', targetSection?: string): string[] {
  const diagram = DIAGRAM_SECTION[opts.diagram ?? defaultDiagram(kind)]!;
  switch (task) {
    case 'full-pack':
      return [
        'summary.thirty_second', 'summary.key_findings', 'summary.takeaways',
        'analysis.strengths', 'analysis.weaknesses', 'analysis.counterarguments', 'beyond.implications',
        'linkedin.post', 'x.thread', diagram, 'visual.infographic_spec',
      ];
    case 'research-pack':
      return ['summary.thirty_second', 'summary.key_findings', ...RESEARCH, 'analysis.strengths', 'analysis.weaknesses', 'visual.methodology'];
    case 'quick':
      return ['summary.thirty_second', 'summary.key_findings', 'summary.takeaways'];
    case 'summarise':
      return ['summary.thirty_second', 'summary.executive', 'summary.detailed', 'summary.sections', 'summary.key_findings', 'summary.takeaways', 'summary.applications'];
    case 'analyse':
      return ['analysis.strengths', 'analysis.weaknesses', 'analysis.assumptions', 'analysis.unsupported_claims', 'analysis.missing_evidence', 'analysis.counterarguments', 'analysis.implications', 'analysis.questions'];
    case 'explain':
      return ['explain.beginner', 'explain.technical', 'explain.intuition', 'explain.examples', 'explain.analogies', 'explain.breakdown'];
    case 'beyond':
      return ['beyond.implications', 'beyond.questions', 'beyond.related_concepts', 'beyond.alternatives', 'beyond.research_directions'];
    case 'linkedin':
      return [`linkedin.${opts.linkedinFormat ?? 'post'}`];
    case 'x':
      return [`x.${opts.xFormat ?? 'thread'}`];
    case 'discuss':
      return ['discuss.response', 'discuss.short'];
    case 'visual':
      return [diagram, 'visual.infographic_spec', 'visual.image_prompt'];
    case 'part':
      return ['part.summary', 'part.findings'];
    case 'refine':
    case 'visual-fix':
      return targetSection ? [targetSection] : [];
    case 'synthesis':
      return [];
  }
}

export function taskLabel(task: TaskId, opts: TaskOptions = {}): string {
  const base = TASKS[task].label;
  if (task === 'linkedin') return `LinkedIn ${opts.linkedinFormat ?? 'post'}`;
  if (task === 'x') return `X ${opts.xFormat ?? 'thread'}`;
  if (task === 'visual' && opts.diagram) return `Diagram · ${DIAGRAM_LABEL[opts.diagram]}`;
  return base;
}
