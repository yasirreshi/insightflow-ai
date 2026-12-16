// Runs Vitest with a normalised working directory.
//
// On Windows, a terminal can start with a lower-case drive letter (c:\…). Vitest then loads two
// copies of itself (one per path spelling) and every test file fails with
// "Cannot read properties of undefined (reading 'config')". Starting Vitest from the upper-case
// spelling of the same folder avoids that. On other systems this is a plain pass-through.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const upperDrive = (p) => p.replace(/^[a-z](?=:)/, (d) => d.toUpperCase());
const require = createRequire(import.meta.url);
const pkg = require.resolve('vitest/package.json');
// Both the folder and Vitest's own entry file must use the same drive-letter spelling.
const cli = upperDrive(join(dirname(pkg), require(pkg).bin.vitest));
const cwd = upperDrive(process.cwd());

const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(result.status ?? 1);
