import { dirname } from 'node:path';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {stageFileWrite,stageFileRemoval} from './file-transaction-context.mjs';

// All mutations of a file share a queue. A failed operation does not poison it.
const pending = new Map();

export function queueFileOperation(file, operation) {
  const task = (pending.get(file) || Promise.resolve()).catch(() => {}).then(operation);
  pending.set(file, task);
  const cleanup = () => { if (pending.get(file) === task) pending.delete(file); };
  task.then(cleanup, cleanup);
  return task;
}

export async function waitForFile(file) {
  await pending.get(file);
}

export async function flushFileWrites() {
  while (pending.size) await Promise.allSettled([...pending.values()]);
}

export function writeAtomic(file, data, { validateExisting } = {}) {
  // Capture bytes now, before waiting for an earlier save.
  const bytes = typeof data === 'string' ? data : Buffer.from(data);
  if(stageFileWrite(file,bytes,{validateExisting}))return Promise.resolve();
  return queueFileOperation(file, async () => {
    if (validateExisting) {
      try {
        validateExisting(await readFile(file, 'utf8'));
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    await mkdir(dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, 'wx');
      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close();
      handle = null;
      // A reader sees either the previous complete file or the new complete file.
      const replaceStarted = performance.now();
      const replaceDeadline = replaceStarted + 2000;
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(temporary, file);
          break;
        } catch (err) {
          // A scanner/reader can deny delete-sharing longer than the old 300ms
          // retry window. Keep the complete old file in place throughout; never
          // unlink it or fall back to an in-place copy. A monotonic deadline
          // bounds permanent permission errors as well as persistent locks.
          const remaining = replaceDeadline - performance.now();
          if (process.platform !== 'win32' || remaining <= 0 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) {
            err.atomicReplace = {attempts:attempt+1,elapsedMs:Math.round(performance.now()-replaceStarted)};
            throw err;
          }
          // Vary intervals so repeated saves/readers do not stay in lockstep.
          await delay(Math.min(remaining,20+attempt%5*15+Math.floor(Math.random()*15)));
        }
      }
    } finally {
      if (handle) await handle.close().catch(() => {});
      await rm(temporary, { force: true }).catch(() => {});
    }
  });
}

export function removeAtomic(file) {
  if(stageFileRemoval(file))return Promise.resolve();
  return queueFileOperation(file,()=>rm(file,{force:true}));
}
