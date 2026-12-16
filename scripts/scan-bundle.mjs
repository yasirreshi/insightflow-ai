// Scans a built extension for code the MV3 Content Security Policy would block or that loads remote
// code, and prints its permissions. Exit code 1 if anything is found.
//   node scripts/scan-bundle.mjs [.output/chrome-mv3]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const dir = process.argv[2] ?? '.output/chrome-mv3';
const files = [];
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dir);

const CHECKS = {
  eval: /(?<![\w$.])eval\s*\(/g,
  newFunction: /new\s+Function\s*\(/g,
  remoteScript: /<script[^>]+src\s*=\s*["']https?:/gi,
  importScriptsRemote: /importScripts\(\s*["']https?:/g,
};
const counts = Object.fromEntries(Object.keys(CHECKS).map((k) => [k, 0]));
const where = [];
let bytes = 0;
for (const f of files) {
  bytes += statSync(f).size;
  if (!/\.(m?js|html)$/.test(f)) continue;
  const text = readFileSync(f, 'utf8');
  for (const [k, re] of Object.entries(CHECKS)) {
    const n = text.match(re)?.length ?? 0;
    if (n) {
      counts[k] += n;
      where.push(`${k}: ${relative(dir, f)} (${n})`);
    }
  }
}
const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const lines = [
  `scanned: ${dir.replace(/\\/g, '/')}`,
  `files: ${files.length}, bytes: ${bytes} (${(bytes / 1e6).toFixed(2)} MB)`,
  ...Object.entries(counts).map(([k, v]) => `${k}: ${v}`),
  ...where.map((w) => `  ${w}`),
  `manifest_version: ${m.manifest_version}, version: ${m.version}`,
  `permissions: ${JSON.stringify(m.permissions ?? [])}`,
  `host_permissions: ${JSON.stringify(m.host_permissions ?? [])}`,
  `optional_host_permissions: ${JSON.stringify(m.optional_host_permissions ?? [])}`,
  `content_security_policy: ${m.content_security_policy ? JSON.stringify(m.content_security_policy) : '"(default MV3)"'}`,
  `content_scripts: ${JSON.stringify(m.content_scripts ?? [])}`,
];
console.log(lines.join('\n'));
process.exit(Object.values(counts).some(Boolean) ? 1 : 0);
