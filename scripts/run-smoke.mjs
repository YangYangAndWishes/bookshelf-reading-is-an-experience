import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, relative, isAbsolute } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const electron = createRequire(import.meta.url)('electron');
const mode = process.argv.includes('--smoke-ui') ? '--smoke-ui' : '--smoke';
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, ['.', mode, ...['--force-prefers-reduced-motion','--placeholder-only','--scene-only','--reader-only','--reader-missing','--startup-only','--edge-only','--volumes-only','--theme-maker-only','--navigation-only','--organizer-only','--ipc-only','--parse-only'].filter(flag=>process.argv.includes(flag))], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', (chunk) => { output += chunk; process.stdout.write(chunk); });
child.stderr.on('data', (chunk) => process.stderr.write(chunk));
// The full UI suite also runs the scene, theme and volume suites. Keep their
// existing assertions and give the combined native-window run its own budget.
const timeout=mode==='--smoke-ui'&&!process.argv.some(flag=>flag.endsWith('-only'))?300000:180000;
const timer = setTimeout(() => { console.error('Smoke test timed out'); child.kill(); }, timeout);
const code = await new Promise((accept, reject) => {
  child.once('error', reject);
  child.once('close', (status) => accept(status ?? 1));
}).finally(() => clearTimeout(timer));
const testRoot = /^SMOKE_ROOT (.+)$/m.exec(output)?.[1].trim();
if (testRoot) {
  const target = resolve(testRoot);
  const rel = relative(resolve(root), target);
  if (!isAbsolute(rel) && !rel.startsWith('..') && /^\.smoke-run-[^\\/]+$/.test(rel)) {
    await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } else throw new Error('Refusing cleanup outside the smoke workspace');
}
process.exitCode = code;
