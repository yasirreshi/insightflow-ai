import React, { useEffect, useId, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { useApp } from '../store';
import type { Output } from '../../core/types';
import { extractMermaid } from '../../core/contract/parser';
import { isApiProvider } from '../../core/types';
import { providerName } from '../../core/providers/providers';
import { renderMarkdown } from '../../core/render/markdown';
import { safeFileName } from '../../core/library/exportMarkdown';
import { copyText } from '../platform/clipboard';
import { downloadBlob, downloadText } from '../platform/download';
import { Button, Icon, inputClass } from './ui';

type MermaidApi = typeof import('mermaid').default;
let mermaidPromise: Promise<MermaidApi> | null = null;

/** Load Mermaid lazily with strict security: no click handlers, no HTML labels, no scripts. */
function loadMermaid(): Promise<MermaidApi> {
  mermaidPromise ??= import('mermaid').then((m) => {
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    m.default.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: dark ? 'dark' : 'default',
      htmlLabels: false,
      flowchart: { htmlLabels: false },
      maxTextSize: 60000,
      fontFamily: 'ui-sans-serif, system-ui, sans-serif',
    });
    return m.default;
  });
  return mermaidPromise;
}

/** Remove directives and interaction lines before rendering untrusted diagram code. */
export function sanitiseMermaid(code: string): string {
  return code
    .replace(/%%\{[\s\S]*?\}%%/g, '')
    .split('\n')
    .filter((l) => !/^\s*(click|call)\s/i.test(l))
    .filter((l) => !/url\s*\(|@import|javascript:/i.test(l))
    .join('\n')
    .trim();
}

function svgToPng(svg: string, scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const el = doc.documentElement;
    const vb = el.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
    const w = vb?.[2] || parseFloat(el.getAttribute('width') ?? '') || 800;
    const h = vb?.[3] || parseFloat(el.getAttribute('height') ?? '') || 600;
    el.setAttribute('width', String(w));
    el.setAttribute('height', String(h));
    const blob = new Blob([new XMLSerializer().serializeToString(el)], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(w * scale);
      canvas.height = Math.ceil(h * scale);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not rasterise the diagram'));
    };
    img.src = url;
  });
}

export function MermaidView({ output }: { output: Output }) {
  const { editOutput, startFix, toast, provider } = useApp();
  const v = output.versions[output.current]!;
  const parsed = extractMermaid(v.content);
  const [code, setCode] = useState(parsed?.code ?? '');
  const [svg, setSvg] = useState('');
  const [error, setError] = useState('');
  const [failedCode, setFailedCode] = useState('');
  const [actualSize, setActualSize] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  // Mermaid emits width="100%", so "Full size" sets the SVG's own width from its viewBox and lets the box scroll.
  useEffect(() => {
    const el = boxRef.current?.querySelector('svg');
    if (!el) return;
    const natural = el.viewBox?.baseVal?.width;
    el.style.width = actualSize && natural ? `${Math.ceil(natural)}px` : '';
    el.style.maxWidth = actualSize ? 'none' : '100%';
  }, [svg, actualSize]);
  const [editing, setEditing] = useState(false);
  const rid = useId().replace(/[^a-zA-Z0-9]/g, '');

  const render = async (src: string) => {
    if (!src.trim()) {
      setSvg('');
      setError('No Mermaid code was found in this section.');
      return;
    }
    try {
      const mermaid = await loadMermaid();
      await mermaid.parse(sanitiseMermaid(src));
      const out = await mermaid.render(`if-m-${rid}-${Date.now()}`, sanitiseMermaid(src));
      const clean = DOMPurify.sanitize(out.svg, { USE_PROFILES: { svg: true, svgFilters: true }, ADD_TAGS: ['style'], FORBID_TAGS: ['foreignObject', 'script'], FORBID_ATTR: ['onclick', 'onload', 'href', 'xlink:href'] }) as string;
      setSvg(clean);
      setError('');
    } catch (e) {
      setSvg('');
      setFailedCode(src);
      setError(e instanceof Error ? e.message : String(e));
      document.querySelectorAll(`[id^="dif-m-${rid}"], #if-m-${rid}`).forEach((n) => n.remove());
    }
  };

  useEffect(() => {
    const c = extractMermaid(v.content)?.code ?? '';
    setCode(c);
    void render(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.content]);

  const base = safeFileName(output.title, 'x').replace(/\.x$/, '');
  return (
    <div className="flex flex-col gap-2" data-testid="mermaid-view">
      {svg ? (
        <div ref={boxRef} className="if-diagram overflow-x-auto rounded-lg bg-white p-2 dark:bg-slate-950" data-testid="mermaid-svg" dangerouslySetInnerHTML={{ __html: svg }} />
      ) : error ? (
        <div className="rounded-lg bg-rose-50 p-2 text-[12px] text-rose-900 dark:bg-rose-950 dark:text-rose-100" role="alert" data-testid="mermaid-error">
          <p className="font-semibold">The diagram did not render.</p>
          <p className="mt-1 font-mono text-[11px] break-words">{error.slice(0, 400)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => void startFix(output, error, failedCode.trim() ? `${parsed?.note ? `${parsed.note}\n\n` : ''}\`\`\`mermaid\n${failedCode.trim()}\n\`\`\`` : undefined)} data-testid="mermaid-fix">
              {isApiProvider(provider) ? `Fix with ${providerName(provider)}` : 'Create fix-up prompt'}
            </Button>
            <Button size="sm" onClick={() => setEditing(true)}>Edit code</Button>
          </div>
        </div>
      ) : (
        <p className="text-[12px] text-slate-500">Rendering…</p>
      )}
      {parsed?.note && <div className="if-prose text-[12px]" dangerouslySetInnerHTML={{ __html: renderMarkdown(parsed.note) }} />}
      {editing && (
        <div className="flex flex-col gap-2">
          <textarea aria-label="Mermaid code" data-testid="mermaid-code" className={`${inputClass} h-48 font-mono text-[11.5px]`} value={code} onChange={(e) => setCode(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void render(code)} data-testid="mermaid-rerender">
              <Icon name="refresh" className="h-3.5 w-3.5" /> Re-render
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                const note = parsed?.note ? `${parsed.note}\n\n` : '';
                await editOutput(output.id, `${note}\`\`\`mermaid\n${code.trim()}\n\`\`\``);
                setEditing(false);
                toast('success', 'Diagram saved as a new version.');
              }}
            >
              Save version
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setCode(parsed?.code ?? ''); setEditing(false); void render(parsed?.code ?? ''); }}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        {!editing && (
          <Button size="sm" variant="ghost" onClick={() => setEditing(true)} data-testid="mermaid-edit">
            <Icon name="edit" className="h-3.5 w-3.5" /> Edit code
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={!svg} onClick={() => setActualSize(!actualSize)} aria-pressed={actualSize} data-testid="mermaid-zoom" title="Wide diagrams: show at full size and scroll sideways">
          <Icon name="search" className="h-3.5 w-3.5" /> {actualSize ? 'Fit' : 'Full size'}
        </Button>
        <Button size="sm" variant="ghost" disabled={!svg} onClick={() => downloadText(svg, `${base}.svg`, 'image/svg+xml')} data-testid="export-svg">
          <Icon name="download" className="h-3.5 w-3.5" /> SVG
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!svg}
          data-testid="export-png"
          onClick={async () => {
            try {
              downloadBlob(await svgToPng(svg), `${base}.png`);
            } catch (e) {
              toast('error', e instanceof Error ? e.message : 'PNG export failed');
            }
          }}
        >
          <Icon name="image" className="h-3.5 w-3.5" /> PNG
        </Button>
        <Button size="sm" variant="ghost" disabled={!code} onClick={async () => { if (await copyText(code)) toast('success', 'Mermaid code copied.'); }}>
          <Icon name="copy" className="h-3.5 w-3.5" /> Code
        </Button>
      </div>
    </div>
  );
}
