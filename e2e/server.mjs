// Minimal static server for e2e fixtures: /<name>.html from tests/fixtures/site, /pdf/<name>.pdf from tests/fixtures/pdf.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '../../tests/fixtures');
const port = Number(process.env.E2E_PORT ?? 4517);
const TYPES = { '.html': 'text/html; charset=utf-8', '.pdf': 'application/pdf', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname === '/health') return void res.end('ok');
  const rel = url.pathname.startsWith('/pdf/') ? url.pathname : `/site${url.pathname}`;
  const file = normalize(join(root, decodeURIComponent(rel)));
  if (!file.startsWith(root + sep)) return void res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`fixtures on http://localhost:${port}`));
