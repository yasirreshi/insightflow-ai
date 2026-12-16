import React, { useMemo, useState } from 'react';
import { useApp } from '../store';
import type { Output } from '../../core/types';
import { parseThread, splitThread, joinThread, numberPosts, NUMBERING_RESERVE } from '../../core/social/thread';
import { threadWithAttribution } from '../../core/social/attribution';
import { xLength, X_LIMIT } from '../../core/social/counter';
import { markdownToPlain } from '../../core/util/text';
import { copyText } from '../platform/clipboard';
import { Button, Icon, Toggle, cx, useCopyFeedback } from './ui';

function PostRow({ text, index, total, showIndex }: { text: string; index: number; total: number; showIndex: boolean }) {
  const [copied, flash] = useCopyFeedback();
  const len = xLength(text);
  return (
    <li className="rounded-lg border border-slate-200 p-2 dark:border-slate-700" data-testid="thread-post">
      <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{text}</p>
      <div className="mt-1 flex items-center gap-2">
        {showIndex && (
          <span className="text-[11px] text-slate-400">
            {index + 1}/{total}
          </span>
        )}
        <span className={cx('text-[11px] tabular-nums', len > X_LIMIT ? 'font-semibold text-rose-600' : len > X_LIMIT * 0.9 ? 'text-amber-600' : 'text-slate-500')} data-testid="post-counter">
          {len}/{X_LIMIT}
        </span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={async () => flash(await copyText(text))} aria-label={`Copy post ${index + 1}`}>
          <Icon name={copied ? 'check' : 'copy'} className="h-3.5 w-3.5" />
        </Button>
      </div>
    </li>
  );
}

export function ThreadView({ output, attribution }: { output: Output; attribution: boolean }) {
  const { doc, editOutput, toast } = useApp();
  const v = output.versions[output.current]!;
  const [numbering, setNumbering] = useState(true);
  const [copied, flash] = useCopyFeedback();
  // Stored posts carry no numbers; "i/N" is added here so the toggle controls what is shown and copied.
  const posts = useMemo(() => {
    const p = parseThread(markdownToPlain(v.content));
    const withSource = attribution && doc ? threadWithAttribution(p, { title: doc.title, url: doc.url }, numbering ? NUMBERING_RESERVE : 0) : p;
    return numbering ? numberPosts(withSource) : withSource;
  }, [v.content, attribution, doc, numbering]);
  const over = posts.filter((p) => xLength(p) > X_LIMIT).length;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <span className="text-slate-600 dark:text-slate-400">{posts.length} posts</span>
        {over > 0 && <span className="font-medium text-rose-600">{over} over 280</span>}
        <Toggle checked={numbering} onChange={setNumbering} label="Number posts" />
        <Button
          size="sm"
          data-testid="thread-resplit"
          title="Split long posts at sentence boundaries and renumber; saved as a new version"
          onClick={async () => {
            const next = splitThread(markdownToPlain(v.content), { numbering });
            await editOutput(output.id, joinThread(next));
            toast('success', `Thread re-split into ${next.length} posts.`);
          }}
        >
          <Icon name="split" className="h-3.5 w-3.5" /> Re-split
        </Button>
        <Button size="sm" variant="primary" className="ml-auto" data-testid="thread-copy-all" onClick={async () => flash(await copyText(joinThread(posts)))}>
          <Icon name={copied ? 'check' : 'copy'} className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy all'}
        </Button>
      </div>
      <ol className="flex flex-col gap-1.5">
        {posts.map((p, i) => (
          <PostRow key={i} text={p} index={i} total={posts.length} showIndex={!numbering} />
        ))}
      </ol>
    </div>
  );
}
