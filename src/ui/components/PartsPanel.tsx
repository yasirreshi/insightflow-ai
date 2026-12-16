import React from 'react';
import { useApp } from '../store';
import { TASKS } from '../../core/prompts/tasks';
import { providerName } from '../../core/providers/providers';
import { Badge, Button, Icon } from './ui';

/** Long-document workflow: send each part, import each reply, then synthesise. */
export function PartsPanel() {
  const { parts, jobs, doc, copyAndOpen, copyJobPrompt, openHandoff, startSynthesis, cancelParts } = useApp();
  if (!parts || !doc) return null;
  const run = jobs.filter((j) => j.runId === parts.runId && j.task === 'part').sort((a, b) => (a.partIndex ?? 0) - (b.partIndex ?? 0));
  if (!run.length) return null;
  const done = run.filter((j) => j.status === 'imported' || j.status === 'partial').length;
  const provider = run[0]!.provider;
  const name = providerName(provider);
  const chats = new Set(run.map((j) => j.chatNumber)).size;
  const synth = jobs.find((j) => j.runId === parts.runId && j.task === 'synthesis');
  return (
    <div className="rounded-xl border border-indigo-200 p-3 dark:border-indigo-900" data-testid="parts-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold">
          {TASKS[parts.task].label} in {run.length} parts · {name}
        </p>
        <Button size="sm" variant="ghost" onClick={cancelParts}>Hide</Button>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">
        The whole document ({doc.text.length.toLocaleString()} characters) is covered — nothing is dropped. Parts are grouped into {chats} chat{chats === 1 ? '' : 's'} to stay within your conversation estimate; start a new chat where marked.
      </p>
      <ol className="mt-2 flex flex-col gap-1.5">
        {run.map((j, i) => {
          const newChat = i === 0 || j.chatNumber !== run[i - 1]!.chatNumber;
          const imported = j.status === 'imported' || j.status === 'partial';
          return (
            <li key={j.id}>
              {newChat && <p className="mt-1 mb-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">{i === 0 ? `Chat ${j.chatNumber}` : `Chat ${j.chatNumber} — start a new ${name} chat`}</p>}
              <div className="flex items-center gap-2 rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-slate-900" data-testid={`part-${j.partIndex}`}>
                <span className="text-[12px] font-medium">Part {j.partIndex}</span>
                <Badge tone={imported ? 'green' : 'slate'}>{imported ? 'imported' : `≈${j.promptTokens.toLocaleString()} tokens`}</Badge>
                <div className="ml-auto flex gap-1">
                  <Button size="sm" onClick={() => void (newChat ? copyAndOpen(j) : copyJobPrompt(j))} title={newChat ? `Copy and open a new ${name} chat` : 'Copy (paste into the same chat)'} aria-label={`Copy part ${j.partIndex} prompt`}>
                    <Icon name="copy" className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    size="sm"
                    variant={imported ? 'ghost' : 'primary'}
                    onClick={async () => {
                      // One click: show the guide, then copy the part (opening a new chat where one starts).
                      openHandoff(j.id);
                      if (!imported) await (newChat ? copyAndOpen(j) : copyJobPrompt(j));
                    }}
                    data-testid={`part-open-${j.partIndex}`}
                  >
                    {imported ? 'View' : 'Send'}
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={done < run.length} onClick={() => void startSynthesis()} data-testid="synthesise">
          <Icon name="sparkle" /> Synthesise {TASKS[parts.task].label}
        </Button>
        <span className="text-[11px] text-slate-500">
          {done}/{run.length} parts imported{synth ? ` · synthesis ${synth.status === 'pending' ? 'waiting' : synth.status}` : ''}
        </span>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">Each part’s summary also appears in Summary › Document parts. Use a new chat for the synthesis.</p>
    </div>
  );
}
