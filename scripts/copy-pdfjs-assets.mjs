// Copies PDF.js character maps and standard fonts into public/ so they are bundled locally
// (needed for correct text extraction from CJK and some Type1 PDFs). Nothing is fetched remotely.
import { cpSync, existsSync, mkdirSync } from 'node:fs';

const root = 'node_modules/pdfjs-dist';
mkdirSync('public/pdfjs', { recursive: true });
for (const dir of ['cmaps', 'standard_fonts']) {
  if (existsSync(`${root}/${dir}`)) cpSync(`${root}/${dir}`, `public/pdfjs/${dir}`, { recursive: true });
}
console.log('pdf.js assets copied');
