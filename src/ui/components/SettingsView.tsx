import React, { useEffect, useRef, useState } from 'react';
import { lib, useApp } from '../store';
import { ALL_PROVIDER_IDS, API_PROVIDER_IDS, type ApiEffort, type ProviderId, type Settings } from '../../core/types';
import { DEFAULT_BUDGETS } from '../../core/settings';
import { providerName } from '../../core/providers/providers';
import { API_MODELS, modelName, priceIsGuess, pricingFor } from '../../core/llm/models';
import { extensionVersion, grantedOrigins, revokeOrigin, type ApiKeys } from '../platform/chrome';
import { Button, Collapsible, ConfirmButton, Field, Icon, IconButton, Segmented, Toggle, inputClass } from './ui';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <h2 className="text-[13px] font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function SettingsView() {
  const { settings, updateSettings, setView, exportBackup, restoreBackupFile, wipeAll, toast, libraryVersion, apiKeys, setApiKeys } = useApp();
  const [draft, setDraft] = useState<Settings>(settings);
  const [keys, setKeys] = useState<ApiKeys>(apiKeys);
  const [reveal, setReveal] = useState(false);
  const [origins, setOrigins] = useState<string[]>([]);
  const [stats, setStats] = useState<{ documents: number; saved: number; outputs: number; jobs: number } | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => setDraft(settings), [settings]);
  useEffect(() => setKeys(apiKeys), [apiKeys]);
  useEffect(() => {
    void grantedOrigins().then(setOrigins).catch(() => setOrigins([]));
    void lib.stats().then(setStats);
  }, [libraryVersion]);

  const keysDirty = API_PROVIDER_IDS.some((id) => (keys[id] ?? '').trim() !== (apiKeys[id] ?? ''));
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings) || keysDirty;
  const setBudget = (p: ProviderId, key: 'promptChars' | 'conversationTokens', value: number) =>
    setDraft({ ...draft, budgets: { ...draft.budgets, [p]: { ...draft.budgets[p], [key]: value } } });

  return (
    <div className="flex flex-col gap-3 p-3" data-testid="settings">
      <div className="flex items-center gap-2">
        <IconButton label="Back" onClick={() => setView('main')}>
          <Icon name="back" />
        </IconButton>
        <h1 className="text-sm font-semibold">Settings</h1>
        <Button
          size="sm"
          variant="primary"
          className="ml-auto"
          disabled={!dirty}
          data-testid="settings-save"
          onClick={async () => {
            await updateSettings(draft);
            if (keysDirty) await setApiKeys(keys);
            toast('success', 'Settings saved.');
          }}
        >
          Save
        </Button>
      </div>

      <Section title="AI provider">
        {/* Same two rows as the panel's picker: one choice, a chat (copy & paste) or an API model. */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">Default provider</span>
          <div className="flex items-center gap-2">
            <span className="w-14 flex-none text-[11px] text-slate-500">Chat</span>
            <div className="min-w-0 flex-1">
              <Segmented<ProviderId>
                ariaLabel="Default provider"
                size="sm"
                value={draft.defaultProvider}
                onChange={(v) => setDraft({ ...draft, defaultProvider: v })}
                options={[
                  { value: 'chatgpt', label: 'ChatGPT' },
                  { value: 'claude', label: 'Claude' },
                ]}
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-14 flex-none text-[11px] text-slate-500">API</span>
            <div className="min-w-0 flex-1">
              <Segmented<ProviderId>
                ariaLabel="Default API model"
                size="sm"
                value={draft.defaultProvider}
                onChange={(v) => setDraft({ ...draft, defaultProvider: v })}
                options={[
                  { value: 'gemini-flash', label: 'Gemini Flash' },
                  { value: 'claude-haiku', label: 'Claude Haiku' },
                ]}
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">Chat: you paste the prompt into your own ChatGPT or Claude account. API: called with your key; the answer streams into the panel as validated JSON.</p>
        </div>
      </Section>

      <Section title="API models">
        <p className="text-[11px] text-slate-500" data-testid="api-keys-note">
          Used when you choose <strong>API → Gemini Flash</strong> or <strong>Claude Haiku</strong>. The answer streams into the panel as JSON, is checked against a schema and is retried once with the errors if it fails. Keys are kept only in this Chrome profile, are not included in backups, and are sent only to that model’s own API. Paid API use is billed to your account; Gemini keys also have a free tier, with lower rate limits.
        </p>
        {API_PROVIDER_IDS.map((pid) => {
          const m = API_MODELS[pid];
          return (
            <div key={pid} className="flex flex-col gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-900">
              <Field label={`${m.name} API key`} hint={`${m.keyHint}. Get one at ${m.keyUrl.replace(/^https:\/\//, '')}.`}>
                {(id) => (
                  <input
                    id={id}
                    type={reveal ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    className={`${inputClass} font-mono`}
                    value={keys[pid] ?? ''}
                    onChange={(e) => setKeys({ ...keys, [pid]: e.target.value })}
                    placeholder={pid === 'gemini-flash' ? 'AIza…' : 'sk-ant-…'}
                    data-testid={`api-key-${pid}`}
                  />
                )}
              </Field>
              <Field label="Model id">
                {(id) => <input id={id} className={`${inputClass} font-mono`} value={draft.api.models[pid]} onChange={(e) => setDraft({ ...draft, api: { ...draft.api, models: { ...draft.api.models, [pid]: e.target.value } } })} data-testid={`api-model-${pid}`} />}
              </Field>
              <p className="text-[11px] text-slate-500" data-testid={`api-price-${pid}`}>
                {priceIsGuess(pid, draft.api.models[pid])
                  ? `Unknown model id: costs are estimated with ${modelName(pid)}'s price ($${m.pricing.inputPerM.toFixed(2)} / $${m.pricing.outputPerM.toFixed(2)} per million input / output tokens).`
                  : `${modelName(pid, draft.api.models[pid])}: costs use $${pricingFor(pid, draft.api.models[pid]).inputPerM.toFixed(2)} / $${pricingFor(pid, draft.api.models[pid]).outputPerM.toFixed(2)} per million input / output tokens. ${pricingFor(pid, draft.api.models[pid]).note}`}
              </p>
            </div>
          );
        })}
        <Toggle checked={reveal} onChange={setReveal} label="Show keys" />
        <Field label="Thinking effort" hint="Low answers faster and costs less; Medium thinks longer before answering.">
          {() => <Segmented<ApiEffort> ariaLabel="Thinking effort" value={draft.api.effort} onChange={(v) => setDraft({ ...draft, api: { ...draft.api, effort: v } })} options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }]} />}
        </Field>
      </Section>

      <Section title="My Voice">
        <p className="text-[11px] text-slate-500">Used when Writing style is “My Voice”. Describe how you write and paste up to three of your own posts. They are sent as style references only.</p>
        <Field label="How I write">
          {(id) => <textarea id={id} data-testid="voice-description" className={`${inputClass} h-20`} value={draft.voice.description} onChange={(e) => setDraft({ ...draft, voice: { ...draft.voice, description: e.target.value } })} placeholder="e.g. Direct, first person, short paragraphs, practical engineering examples, light humour, no buzzwords." />}
        </Field>
        {draft.voice.samples.map((s, i) => (
          <Field key={i} label={`Sample post ${i + 1}`}>
            {(id) => (
              <textarea
                id={id}
                className={`${inputClass} h-16`}
                value={s}
                onChange={(e) => {
                  const samples = [...draft.voice.samples];
                  samples[i] = e.target.value;
                  setDraft({ ...draft, voice: { ...draft.voice, samples } });
                }}
              />
            )}
          </Field>
        ))}
      </Section>

      <Section title="Writing defaults">
        <Toggle checked={draft.attribution} onChange={(v) => setDraft({ ...draft, attribution: v })} label="Credit and link the source in social content" />
        <p className="text-[11px] text-slate-500">Communication controls (tone, audience…) can be saved as defaults from the main screen.</p>
      </Section>

      <Section title="Your data">
        {stats && (
          <p className="text-[12px] text-slate-600 dark:text-slate-400" data-testid="stats">
            {stats.documents} documents ({stats.saved} saved) · {stats.outputs} outputs · {stats.jobs} jobs — stored only in this Chrome profile. No account, no telemetry, no server.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void exportBackup()} data-testid="backup-export">
            <Icon name="download" /> Export backup (JSON)
          </Button>
          <Button onClick={() => fileRef.current?.click()} data-testid="backup-restore">
            <Icon name="upload" /> Restore backup…
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            data-testid="backup-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void restoreBackupFile(f, restoreMode);
            }}
          />
        </div>
        <Segmented
          ariaLabel="Restore mode"
          size="sm"
          value={restoreMode}
          onChange={setRestoreMode}
          options={[
            { value: 'merge', label: 'Merge (keep newer)' },
            { value: 'replace', label: 'Replace everything' },
          ]}
        />
        <ConfirmButton variant="secondary" className="self-start" confirmLabel="Click again to delete everything" onConfirm={() => void wipeAll()} data-testid="wipe">
          <Icon name="trash" /> Delete all local data
        </ConfirmButton>
      </Section>

      <Section title="Site access">
        <p className="text-[11px] text-slate-500">InsightFlow reads a tab only when you click its toolbar button, use the shortcut or the right-click menu. Sites you granted for loading online PDFs are listed here.</p>
        {origins.length ? (
          <ul className="flex flex-col gap-1">
            {origins.map((o) => (
              <li key={o} className="flex items-center gap-2 text-[12px]">
                <span className="flex-1 truncate font-mono">{o}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await revokeOrigin(o);
                    setOrigins(await grantedOrigins());
                  }}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-slate-500">No extra sites granted.</p>
        )}
      </Section>

      <Collapsible title="Advanced: message size limits" testId="settings-advanced">
        <div className="flex flex-col gap-3">
          <p className="text-[11px] text-slate-500">
            Budgets are your own estimates used for warnings and splitting long documents. InsightFlow cannot see your plan, your login state or the providers’ real limits, which change over time. If replies get cut off or prompts are rejected, lower the numbers.
          </p>
          {ALL_PROVIDER_IDS.map((p) => (
            <div key={p} className="grid grid-cols-2 gap-2">
              <Field label={`${providerName(p)}: prompt (characters)`}>
                {(id) => <input id={id} type="number" min={2000} step={1000} className={inputClass} value={draft.budgets[p].promptChars} onChange={(e) => setBudget(p, 'promptChars', Number(e.target.value))} data-testid={`budget-${p}-prompt`} />}
              </Field>
              <Field label={`${providerName(p)}: conversation (tokens)`}>
                {(id) => <input id={id} type="number" min={2000} step={1000} className={inputClass} value={draft.budgets[p].conversationTokens} onChange={(e) => setBudget(p, 'conversationTokens', Number(e.target.value))} />}
              </Field>
            </div>
          ))}
          <Button size="sm" variant="ghost" className="self-start" onClick={() => setDraft({ ...draft, budgets: DEFAULT_BUDGETS })}>
            Reset budgets to defaults
          </Button>
        </div>
      </Collapsible>

      <Section title="About">
        <p className="text-[12px] text-slate-600 dark:text-slate-400">
          InsightFlow AI {extensionVersion()} — local-first. With ChatGPT or Claude, prompts are copied to your clipboard and sent by you on chatgpt.com or claude.ai; InsightFlow never reads your provider logins, cookies or conversations, and never automates those sites. With an API model, the prompt is sent from this panel straight to Google’s or Anthropic’s API with your key; there is no InsightFlow server.
        </p>
      </Section>
    </div>
  );
}
