import type { TabId } from '../types';

export type SectionKind = 'markdown' | 'social' | 'thread' | 'mermaid' | 'spec';

export interface SectionDef {
  id: string;
  title: string;
  tab: TabId;
  group: string;
  kind: SectionKind;
  /** Instruction given to the model for this section. */
  instruction: string;
  /** Whether [S]/[I] evidence tags are requested. */
  evidence?: boolean;
  /** Platform limit for counters (characters). */
  limit?: { platform: 'linkedin-post' | 'linkedin-comment' | 'linkedin-article' | 'x' | 'discussion'; max: number };
}

const S = (d: SectionDef) => d;

export const SECTIONS: SectionDef[] = [
  // ---- Summary
  S({ id: 'summary.thirty_second', title: '30-second summary', tab: 'summary', group: 'Summary', kind: 'markdown', evidence: false, instruction: '2–3 plain sentences a busy reader can absorb in 30 seconds: what the source is about and its single most important point.' }),
  S({ id: 'summary.executive', title: 'Executive summary', tab: 'summary', group: 'Summary', kind: 'markdown', evidence: true, instruction: 'One short paragraph and 3–5 bullets covering context, main argument, evidence and conclusion, for a decision-maker.' }),
  S({ id: 'summary.detailed', title: 'Detailed summary', tab: 'summary', group: 'Summary', kind: 'markdown', evidence: true, instruction: 'A thorough summary (4–8 paragraphs) that follows the source’s structure and preserves important nuance, caveats and numbers exactly as stated.' }),
  S({ id: 'summary.sections', title: 'Section-by-section summary', tab: 'summary', group: 'Summary', kind: 'markdown', evidence: false, instruction: 'For each major section or heading of the source, a `### Heading` line followed by 1–3 bullets. Use the source’s own headings; cite page numbers like (p. 3) when page markers are present.' }),
  S({ id: 'summary.key_findings', title: 'Key findings', tab: 'summary', group: 'Summary', kind: 'markdown', evidence: true, instruction: '5–8 bullets: the most important findings, claims or results. Quote numbers exactly as written in the source.' }),
  S({ id: 'summary.takeaways', title: 'Takeaways', tab: 'summary', group: 'Summary', kind: 'markdown', evidence: true, instruction: '3–6 bullets: what a reader should remember or do differently after reading.' }),
  S({ id: 'summary.applications', title: 'Practical applications', tab: 'summary', group: 'Summary', kind: 'markdown', evidence: true, instruction: '3–6 bullets: concrete ways the ideas could be applied, and by whom.' }),

  // ---- Research paper analysis
  S({ id: 'research.problem', title: 'Research problem', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'The precise problem or research question the paper addresses.' }),
  S({ id: 'research.motivation', title: 'Motivation', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'Why the problem matters and the gap in prior work the authors identify.' }),
  S({ id: 'research.hypothesis', title: 'Hypothesis', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'The central hypothesis or claim being tested. If not stated explicitly, say so and give the implied hypothesis marked [I].' }),
  S({ id: 'research.novelty', title: 'Novelty', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'What is new compared with prior work, according to the authors; note any novelty claims that are not demonstrated.' }),
  S({ id: 'research.related_work', title: 'Related work', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'The main lines of prior work the paper positions itself against, as described in the source.' }),
  S({ id: 'research.methodology', title: 'Methodology', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'The approach, step by step.' }),
  S({ id: 'research.architecture', title: 'Architecture', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'System or model architecture and its components. Write "Not applicable" if the paper has none.' }),
  S({ id: 'research.dataset', title: 'Dataset', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'Datasets, sample sizes, sources and preprocessing as reported.' }),
  S({ id: 'research.setup', title: 'Experimental setup', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'Baselines, hyperparameters, hardware, controls and procedure as reported.' }),
  S({ id: 'research.metrics', title: 'Evaluation metrics', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'Metrics used and why they fit (or do not fit) the claims.' }),
  S({ id: 'research.results', title: 'Results', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'Main quantitative and qualitative results with numbers exactly as reported and page references where available.' }),
  S({ id: 'research.limitations', title: 'Limitations', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'Limitations stated by the authors [S] and additional limitations you identify [I].' }),
  S({ id: 'research.future', title: 'Future research', tab: 'analysis', group: 'Research', kind: 'markdown', evidence: true, instruction: 'Future work proposed by the authors [S] and promising directions you suggest [I].' }),

  // ---- Critical analysis
  S({ id: 'analysis.strengths', title: 'Strengths', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: '3–6 bullets on what the source does well: evidence quality, reasoning, clarity, originality.' }),
  S({ id: 'analysis.weaknesses', title: 'Weaknesses', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: '3–6 bullets on gaps, flawed reasoning, overreach or poor evidence.' }),
  S({ id: 'analysis.assumptions', title: 'Hidden assumptions', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: 'Unstated premises the argument depends on.' }),
  S({ id: 'analysis.unsupported_claims', title: 'Unsupported claims', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: 'Claims made without adequate evidence in the source. Quote or closely paraphrase each claim.' }),
  S({ id: 'analysis.missing_evidence', title: 'Missing evidence', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: 'Evidence, data or comparisons that would be needed to support the conclusions.' }),
  S({ id: 'analysis.counterarguments', title: 'Counterarguments', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: 'The strongest counterarguments or alternative explanations a thoughtful critic would raise.' }),
  S({ id: 'analysis.implications', title: 'Practical implications', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: 'What follows in practice if the source is right, and if it is wrong.' }),
  S({ id: 'analysis.questions', title: 'Unanswered questions', tab: 'analysis', group: 'Critical analysis', kind: 'markdown', evidence: true, instruction: 'Important questions the source leaves open.' }),

  // ---- Concept explanation
  S({ id: 'explain.beginner', title: 'Beginner explanation', tab: 'analysis', group: 'Explanation', kind: 'markdown', evidence: false, instruction: 'Explain the core idea to a smart newcomer with no jargon (define any unavoidable term).' }),
  S({ id: 'explain.technical', title: 'Technical explanation', tab: 'analysis', group: 'Explanation', kind: 'markdown', evidence: true, instruction: 'A precise explanation for practitioners, including mechanisms and terminology.' }),
  S({ id: 'explain.intuition', title: 'Underlying intuition', tab: 'analysis', group: 'Explanation', kind: 'markdown', evidence: false, instruction: 'The key intuition — why it works or why it matters — in a few sentences.' }),
  S({ id: 'explain.examples', title: 'Examples', tab: 'analysis', group: 'Explanation', kind: 'markdown', evidence: true, instruction: '2–4 concrete examples; use the source’s own examples first, then label your own [I].' }),
  S({ id: 'explain.analogies', title: 'Analogies', tab: 'analysis', group: 'Explanation', kind: 'markdown', evidence: false, instruction: '2–3 analogies, each with a note on where the analogy breaks down.' }),
  S({ id: 'explain.breakdown', title: 'Conceptual breakdown', tab: 'analysis', group: 'Explanation', kind: 'markdown', evidence: true, instruction: 'Break the main concept into its components and show how they relate (nested bullets).' }),

  // ---- Beyond the article
  S({ id: 'beyond.implications', title: 'Further implications', tab: 'analysis', group: 'Beyond the article', kind: 'markdown', evidence: true, instruction: 'Second-order consequences and implications beyond what the source discusses.' }),
  S({ id: 'beyond.questions', title: 'Open questions', tab: 'analysis', group: 'Beyond the article', kind: 'markdown', evidence: true, instruction: 'Questions worth investigating next.' }),
  S({ id: 'beyond.related_concepts', title: 'Related concepts', tab: 'analysis', group: 'Beyond the article', kind: 'markdown', evidence: true, instruction: 'Related ideas, fields or well-known works a reader should connect this to, each with one line on the connection.' }),
  S({ id: 'beyond.alternatives', title: 'Alternative interpretations', tab: 'analysis', group: 'Beyond the article', kind: 'markdown', evidence: true, instruction: 'Other reasonable ways to interpret the evidence or argument.' }),
  S({ id: 'beyond.research_directions', title: 'Research directions', tab: 'analysis', group: 'Beyond the article', kind: 'markdown', evidence: true, instruction: 'Specific, testable research or exploration directions.' }),

  // ---- Discussion
  S({ id: 'discuss.response', title: 'Discussion response', tab: 'analysis', group: 'Discussion', kind: 'social', limit: { platform: 'discussion', max: 10000 }, instruction: 'A thoughtful reply suitable for a forum, Reddit, Hacker News or a comment thread. Plain text, no Markdown headings.' }),
  S({ id: 'discuss.short', title: 'Short reply', tab: 'analysis', group: 'Discussion', kind: 'social', limit: { platform: 'discussion', max: 10000 }, instruction: 'A 1–3 sentence version of the same reply.' }),

  // ---- LinkedIn
  S({ id: 'linkedin.post', title: 'LinkedIn post', tab: 'linkedin', group: 'LinkedIn', kind: 'social', limit: { platform: 'linkedin-post', max: 3000 }, instruction: 'A LinkedIn post (plain text, no Markdown symbols, short paragraphs, under 3,000 characters). Strong first line; add your own perspective, not just a summary; credit the source by name.' }),
  S({ id: 'linkedin.article', title: 'LinkedIn article', tab: 'linkedin', group: 'LinkedIn', kind: 'markdown', limit: { platform: 'linkedin-article', max: 110000 }, instruction: 'A long-form LinkedIn article: a headline (under 100 characters) as a `#` heading, then 600–1,200 words with `##` subheadings, an original perspective and a clear conclusion. Credit the source by name.' }),
  S({ id: 'linkedin.comment', title: 'LinkedIn comment', tab: 'linkedin', group: 'LinkedIn', kind: 'social', limit: { platform: 'linkedin-comment', max: 1250 }, instruction: 'A LinkedIn comment (plain text, under 1,250 characters) that adds value: a specific insight, question or respectful challenge — not generic praise.' }),

  // ---- X
  S({ id: 'x.post', title: 'X post', tab: 'x', group: 'X', kind: 'social', limit: { platform: 'x', max: 280 }, instruction: 'A single X post of at most 280 characters (URLs count as 23). Plain text.' }),
  S({ id: 'x.thread', title: 'X thread', tab: 'x', group: 'X', kind: 'thread', limit: { platform: 'x', max: 280 }, instruction: 'An X thread of 4–8 posts. Put each post on its own line starting with "1/", "2/", … and keep every post at most 280 characters. The first post must hook the reader; the last should credit the source by name.' }),
  S({ id: 'x.reply', title: 'X reply', tab: 'x', group: 'X', kind: 'social', limit: { platform: 'x', max: 280 }, instruction: 'A reply of at most 280 characters that adds a specific point, question or respectful counterpoint.' }),

  // ---- Visuals
  S({ id: 'visual.concept_map', title: 'Concept map', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `flowchart LR` concept map of the main concepts and their labelled relationships (8–16 nodes).' }),
  S({ id: 'visual.architecture', title: 'Technical architecture', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `flowchart TB` architecture diagram using `subgraph` blocks for layers or components and labelled edges for interactions.' }),
  S({ id: 'visual.aiml_architecture', title: 'AI/ML architecture', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `flowchart LR` of the model/ML pipeline: inputs, preprocessing, model components, training signals, outputs and evaluation.' }),
  S({ id: 'visual.dataflow', title: 'Data flow', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `flowchart LR` data-flow diagram: sources, transformations, stores and consumers, with edges labelled by the data that moves.' }),
  S({ id: 'visual.methodology', title: 'Research methodology', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `flowchart TB` showing the research methodology from question to data, method, experiments, evaluation and conclusions.' }),
  S({ id: 'visual.flowchart', title: 'Process flowchart', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `flowchart TD` of the main process, with decision nodes `{...}` where the source describes choices.' }),
  S({ id: 'visual.timeline', title: 'Timeline', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `timeline` of dated events in the source. If the source has no dates, use ordered stages instead.' }),
  S({ id: 'visual.mindmap', title: 'Mind map', tab: 'visuals', group: 'Diagrams', kind: 'mermaid', instruction: 'A Mermaid `mindmap` with the central topic at the root and 3–6 branches, two levels deep.' }),
  S({ id: 'visual.infographic_spec', title: 'Infographic specification', tab: 'visuals', group: 'Image & infographic', kind: 'spec', instruction: 'A structured infographic brief with these bold labels in order: **Purpose**, **Audience**, **Layout**, **Panels** (numbered, each with its content), **Exact on-image text** (every string in quotes, numbers exactly as in the source), **Visual metaphor**, **Style**, **Colour palette** (3–5 hex codes), **Aspect ratio**.' }),
  S({ id: 'visual.image_prompt', title: 'Image-generation prompt', tab: 'visuals', group: 'Image & infographic', kind: 'spec', instruction: 'A single ready-to-paste prompt for an image model describing one illustrative image, followed by a line starting "Avoid:" listing things to exclude (e.g. garbled text, logos, real people).' }),

  // ---- Long-document parts
  S({ id: 'part.summary', title: 'Part summary', tab: 'summary', group: 'Document parts', kind: 'markdown', evidence: true, instruction: 'A dense summary of this part only, preserving numbers, definitions and page references.' }),
  S({ id: 'part.findings', title: 'Part key points', tab: 'summary', group: 'Document parts', kind: 'markdown', evidence: true, instruction: 'Bullets of the key claims, results and definitions in this part, with page references when page markers are present.' }),
];

const BY_ID = new Map(SECTIONS.map((s) => [s.id, s]));

/** Section ids may carry suffixes: `#2` for a duplicate in one reply, `@3` for long-document part 3. */
export function baseSectionId(id: string): string {
  return id.replace(/[#@]\d+$/, '');
}

export function getSection(id: string): SectionDef | undefined {
  return BY_ID.get(baseSectionId(id));
}

const ORDER = new Map(SECTIONS.map((s, i) => [s.id, i]));

/**
 * Display order for stored section ids: catalogue order, then part number ("@n"), then duplicate
 * number ("#n"). Unknown sections sort last, alphabetically.
 */
export function compareSectionIds(a: string, b: string): number {
  const key = (id: string): [number, number, number, string] => {
    const base = baseSectionId(id);
    const suffix = id.slice(base.length);
    const part = suffix.startsWith('@') ? Number(suffix.slice(1)) : 0;
    const dup = suffix.startsWith('#') ? Number(suffix.slice(1)) : 0;
    return [ORDER.get(base) ?? Number.MAX_SAFE_INTEGER, part, dup, base];
  };
  const [x, y] = [key(a), key(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3].localeCompare(y[3]);
}

const TAB_BY_PREFIX: Record<string, TabId> = {
  summary: 'summary',
  part: 'summary',
  research: 'analysis',
  analysis: 'analysis',
  explain: 'analysis',
  beyond: 'analysis',
  discuss: 'analysis',
  linkedin: 'linkedin',
  x: 'x',
  visual: 'visuals',
};

/** Route a section id to a tab. Unknown ids are preserved and routed by prefix, else to Analysis › Other. */
export function routeSection(id: string): { tab: TabId; group: string; title: string; kind: SectionKind } {
  const def = getSection(id);
  if (def) {
    const dup = /#(\d+)$/.exec(id);
    const part = /@(\d+)$/.exec(id);
    const title = dup ? `${def.title} (${dup[1]})` : part ? `${def.title} · part ${part[1]}` : def.title;
    return { tab: def.tab, group: def.group, title, kind: def.kind };
  }
  const prefix = id.split('.')[0] ?? '';
  const tab = TAB_BY_PREFIX[prefix] ?? 'analysis';
  const pretty = id
    .replace(/^[a-z]+\./, '')
    .replace(/[._-]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
  return { tab, group: 'Other sections', title: pretty || id, kind: tab === 'visuals' ? 'mermaid' : 'markdown' };
}

export const DIAGRAM_SECTION: Record<string, string> = {
  concept_map: 'visual.concept_map',
  architecture: 'visual.architecture',
  aiml_architecture: 'visual.aiml_architecture',
  dataflow: 'visual.dataflow',
  methodology: 'visual.methodology',
  flowchart: 'visual.flowchart',
  timeline: 'visual.timeline',
  mindmap: 'visual.mindmap',
};

export const DIAGRAM_LABEL: Record<string, string> = {
  concept_map: 'Concept map',
  architecture: 'Technical architecture',
  aiml_architecture: 'AI/ML architecture',
  dataflow: 'Data flow',
  methodology: 'Research methodology',
  flowchart: 'Process flowchart',
  timeline: 'Timeline',
  mindmap: 'Mind map',
};
