// Generates synthetic PDF fixtures used by unit and e2e tests (see TESTING.md).
// They are synthetic because real papers cannot be redistributed in the repository.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = 'tests/fixtures/pdf';
mkdirSync(OUT, { recursive: true });

function wrap(text, font, size, width) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && cur) {
      lines.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

async function twoColumnPaper() {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Sparse Mixture Adapters for Low-Resource Translation');
  pdf.setAuthor('Amara Nwosu; Kenji Watanabe');
  const times = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const W = 612, H = 792, M = 54, GUT = 24;
  const colW = (W - 2 * M - GUT) / 2;
  const leftX = M, rightX = M + colW + GUT;

  const header = (page, n) => {
    page.drawText('Example Proceedings on Language Technology 2026', { x: M, y: H - 30, size: 8, font: times, color: rgb(0.4, 0.4, 0.4) });
    page.drawText(String(n), { x: W / 2, y: 30, size: 9, font: times });
  };
  const column = (page, x, y, blocks) => {
    for (const b of blocks) {
      if (b.h) {
        y -= 8;
        page.drawText(b.h, { x, y, size: 12, font: bold });
        y -= 16;
        continue;
      }
      const size = b.size ?? 10;
      for (const line of wrap(b.p, times, size, colW)) {
        page.drawText(line, { x, y, size, font: times });
        y -= size * 1.25;
      }
      y -= 6;
    }
    return y;
  };

  // Page 1: full-width title block, then two columns.
  const p1 = pdf.addPage([W, H]);
  header(p1, 1);
  p1.drawText('Sparse Mixture Adapters for Low-Resource Translation', { x: M + 20, y: H - 80, size: 18, font: bold });
  p1.drawText('Amara Nwosu, Kenji Watanabe and Lucía Fernández'.replace('í', 'i'), { x: M + 120, y: H - 104, size: 11, font: times });
  p1.drawText('Abstract', { x: W / 2 - 25, y: H - 134, size: 12, font: bold });
  let y = H - 152;
  const abstract = 'We propose Sparse Mixture Adapters, a parameter-efficient method that routes each token to two of eight small adapter experts. On six low-resource language pairs the method improves BLEU by 2.3 points on average over standard adapters while training 1.8% of the parameters of full fine-tuning.';
  for (const line of wrap(abstract, times, 10, W - 2 * M)) {
    p1.drawText(line, { x: M, y, size: 10, font: times });
    y -= 12.5;
  }
  const top = y - 16;
  column(p1, leftX, top, [
    { h: '1 Introduction' },
    { p: 'INTRO-START Low-resource translation suffers from limited parallel data. Full fine-tuning of large multilingual models overfits quickly, while a single adapter lacks the capacity to capture diverse phenomena across languages. We hypothesise that sparse routing over several small adapters provides capacity where it is needed without overfitting. Our contributions are a routing scheme, a load-balancing objective and an evaluation on six language pairs, which together show consistent gains for low-resource trans-' },
    { p: 'lation tasks. INTRO-END' },
    { p: 'Figure 1: Router selects two of eight adapters per token.' },
  ]);
  column(p1, rightX, top, [
    { h: '2 Method' },
    { p: 'METHOD-START Each transformer layer receives eight bottleneck adapters of dimension 64. A learned router scores the adapters for every token and selects the top two. Outputs are combined with the normalised router weights. We add a load-balancing loss with weight 0.01 so that adapters receive similar amounts of traffic during training. METHOD-END' },
  ]);

  // Page 2: experiments and limitations in two columns.
  const p2 = pdf.addPage([W, H]);
  header(p2, 2);
  column(p2, leftX, H - 70, [
    { h: '3 Experiments' },
    { p: 'EXP-START We evaluate on six language pairs from a public benchmark with between 8,000 and 60,000 training sentences each. Baselines are full fine-tuning, low-rank adaptation and single adapters. All models share the same tokenizer and are trained for 20 epochs with early stopping on the development set. EXP-END' },
    { p: 'Table 1: Average BLEU on six pairs.' },
  ]);
  column(p2, rightX, H - 70, [
    { h: '4 Limitations' },
    { p: 'LIMIT-START We only evaluate on six pairs and do not test languages written in non-Latin scripts. Routing adds a small inference cost that we do not measure on edge devices. LIMIT-END' },
    { h: '5 Conclusion' },
    { p: 'Sparse routing over small adapters is a simple and effective way to add capacity for low-resource translation.' },
  ]);

  // Page 3: references, single column.
  const p3 = pdf.addPage([W, H]);
  header(p3, 3);
  p3.drawText('References', { x: M, y: H - 70, size: 12, font: bold });
  y = H - 92;
  for (const r of [
    '[1] Houlsby, N. et al. Parameter-Efficient Transfer Learning for NLP. ICML 2019.',
    '[2] Shazeer, N. et al. Outrageously Large Neural Networks: The Sparsely-Gated Mixture-of-Experts Layer. ICLR 2017.',
    '[3] Hu, E. et al. LoRA: Low-Rank Adaptation of Large Language Models. ICLR 2022.',
  ]) {
    p3.drawText(r, { x: M, y, size: 9.5, font: times });
    y -= 14;
  }
  writeFileSync(`${OUT}/paper-2col.pdf`, await pdf.save());
}

async function longDocument(pages = 40) {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Operations Handbook (synthetic long document)');
  const times = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 60;
  for (let n = 1; n <= pages; n++) {
    const page = pdf.addPage([W, H]);
    page.drawText(`Section ${n}: Operating procedure ${n}`, { x: M, y: H - 70, size: 15, font: bold });
    let y = H - 96;
    for (let para = 1; para <= 4; para++) {
      const text = `Paragraph ${n}.${para}. This procedure describes step ${para} of operating area ${n}. Teams should record the outcome, check the dashboard for anomalies, and escalate to the on-call engineer when the error budget for area ${n} drops below the agreed threshold. Every action must be logged with a timestamp and the name of the responsible person. MARK-${n}-${para}`;
      for (const line of wrap(text, times, 10.5, W - 2 * M)) {
        page.drawText(line, { x: M, y, size: 10.5, font: times });
        y -= 14;
      }
      y -= 10;
    }
  }
  writeFileSync(`${OUT}/long.pdf`, await pdf.save());
}

async function scanned() {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 2; i++) {
    const page = pdf.addPage([612, 792]);
    page.drawRectangle({ x: 60, y: 100, width: 490, height: 600, color: rgb(0.85, 0.85, 0.85) });
  }
  writeFileSync(`${OUT}/scanned.pdf`, await pdf.save());
}

await twoColumnPaper();
await longDocument();
await scanned();
console.log('PDF fixtures written to', OUT);
