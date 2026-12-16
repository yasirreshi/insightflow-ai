import React from 'react';
import { useApp } from '../store';
import type { Audience, CommControls, EmojiLevel, Formality, Length, Objective, Sentiment, WritingStyle } from '../../core/types';
import { Button, Collapsible, Field, Select, Toggle, inputClass } from './ui';

const SENTIMENTS: { value: Sentiment; label: string }[] = [
  { value: 'critical', label: 'Critical' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'positive', label: 'Positive / appreciative' },
  { value: 'explanatory', label: 'Explanatory' },
  { value: 'contrarian', label: 'Contrarian' },
  { value: 'curious', label: 'Curious / question-driven' },
];
const AUDIENCES: { value: Audience; label: string }[] = [
  { value: 'general', label: 'General professionals' },
  { value: 'engineers', label: 'Engineers' },
  { value: 'aiml', label: 'AI/ML practitioners' },
  { value: 'researchers', label: 'Researchers' },
  { value: 'executives', label: 'Executives' },
  { value: 'students', label: 'Students' },
  { value: 'custom', label: 'Custom…' },
];
const STYLES: { value: WritingStyle; label: string }[] = [
  { value: 'analytical', label: 'Analytical' },
  { value: 'storytelling', label: 'Storytelling' },
  { value: 'punchy', label: 'Punchy' },
  { value: 'academic', label: 'Academic' },
  { value: 'conversational', label: 'Conversational' },
  { value: 'my-voice', label: 'My Voice' },
];
const LENGTHS: { value: Length; label: string }[] = [
  { value: 'short', label: 'Short' },
  { value: 'medium', label: 'Medium' },
  { value: 'long', label: 'Long' },
];
const FORMALITY: { value: Formality; label: string }[] = [
  { value: 'casual', label: 'Casual' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'formal', label: 'Formal' },
];
const OBJECTIVES: { value: Objective; label: string }[] = [
  { value: 'inform', label: 'Inform' },
  { value: 'educate', label: 'Educate' },
  { value: 'discussion', label: 'Spark discussion' },
  { value: 'persuade', label: 'Persuade' },
  { value: 'opinion', label: 'Share an opinion' },
  { value: 'promote-learning', label: 'Encourage reading the source' },
];
const EMOJI: { value: EmojiLevel; label: string }[] = [
  { value: 'none', label: 'No emoji' },
  { value: 'minimal', label: 'Minimal' },
  { value: 'moderate', label: 'Moderate' },
];
const DEPTH = ['Non-technical', 'Light', 'Moderate', 'Technical', 'Expert'];

function summary(c: CommControls): string {
  const a = c.audience === 'custom' ? c.customAudience || 'custom audience' : AUDIENCES.find((x) => x.value === c.audience)?.label;
  return [SENTIMENTS.find((x) => x.value === c.sentiment)?.label.split(' ')[0], a, STYLES.find((x) => x.value === c.style)?.label, c.length].join(' · ');
}

export function ControlsPanel() {
  const { controls, setControls, settings, updateSettings, setView, toast } = useApp();
  const voiceMissing = controls.style === 'my-voice' && !settings.voice.description.trim() && !settings.voice.samples.some((s) => s.trim());
  return (
    <Collapsible
      testId="controls"
      title={
        <span className="flex min-w-0 flex-col">
          <span>Tone &amp; style</span>
          <span className="truncate text-[11px] font-normal text-slate-500">{summary(controls)}</span>
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-x-2 gap-y-3">
        <Field label="Sentiment">{(id) => <Select id={id} value={controls.sentiment} onChange={(v) => setControls({ sentiment: v })} options={SENTIMENTS} />}</Field>
        <Field label="Audience">{(id) => <Select id={id} value={controls.audience} onChange={(v) => setControls({ audience: v })} options={AUDIENCES} />}</Field>
        {controls.audience === 'custom' && (
          <div className="col-span-2">
            <Field label="Custom audience">{(id) => <input id={id} className={inputClass} value={controls.customAudience} onChange={(e) => setControls({ customAudience: e.target.value })} placeholder="e.g. hospital CIOs evaluating AI scribes" />}</Field>
          </div>
        )}
        <Field label="Writing style">{(id) => <Select id={id} value={controls.style} onChange={(v) => setControls({ style: v })} options={STYLES} />}</Field>
        <Field label="Length">{(id) => <Select id={id} value={controls.length} onChange={(v) => setControls({ length: v })} options={LENGTHS} />}</Field>
        {voiceMissing && (
          <div className="col-span-2 rounded-lg bg-amber-50 p-2 text-[12px] text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            My Voice has no description or samples yet.{' '}
            <button type="button" className="font-semibold underline" onClick={() => setView('settings')}>
              Set up My Voice
            </button>
          </div>
        )}
        <div className="col-span-2">
          <Field label={`Technical depth: ${DEPTH[controls.depth - 1]}`}>
            {(id) => <input id={id} type="range" min={1} max={5} step={1} value={controls.depth} onChange={(e) => setControls({ depth: Number(e.target.value) })} className="w-full accent-indigo-600" />}
          </Field>
        </div>
        <Field label="Formality">{(id) => <Select id={id} value={controls.formality} onChange={(v) => setControls({ formality: v })} options={FORMALITY} />}</Field>
        <Field label="Objective">{(id) => <Select id={id} value={controls.objective} onChange={(v) => setControls({ objective: v })} options={OBJECTIVES} />}</Field>
        <Field label="Emoji">{(id) => <Select id={id} value={controls.emoji} onChange={(v) => setControls({ emoji: v })} options={EMOJI} />}</Field>
        <Field label="Hashtags">
          {(id) => (
            <div className="flex items-center gap-2">
              <Toggle id={id} checked={controls.hashtags} onChange={(v) => setControls({ hashtags: v })} label="" />
              {controls.hashtags && (
                <input aria-label="Number of hashtags" type="number" min={1} max={10} value={controls.hashtagCount} onChange={(e) => setControls({ hashtagCount: Math.max(1, Math.min(10, Number(e.target.value) || 1)) })} className={`${inputClass} w-16`} />
              )}
            </div>
          )}
        </Field>
        <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
          <Toggle checked={controls.engagementQuestion} onChange={(v) => setControls({ engagementQuestion: v })} label="End with an engagement question" />
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await updateSettings({ ...settings, controls });
              toast('success', 'Saved as your default controls.');
            }}
          >
            Save as default
          </Button>
        </div>
      </div>
    </Collapsible>
  );
}
