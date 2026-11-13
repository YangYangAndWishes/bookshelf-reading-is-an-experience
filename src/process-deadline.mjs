// Time bounds stop an isolated operation; they never change its input, output
// resolution, compression, decoder settings or page count.
export const PROCESS_TIMEOUT_MS = 5 * 60 * 1000;

export function validateProcessTimeout(timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('解析超时设置无效');
  return timeoutMs;
}

export function processTimeoutError(label = '解析') {
  return Object.assign(new Error(`${label}进程超时，已终止本次处理，源文件未修改`), {code:'PARSE_TIMEOUT'});
}

export async function withProcessDeadline(action, {timeoutMs = PROCESS_TIMEOUT_MS, label, terminate} = {}) {
  validateProcessTimeout(timeoutMs);
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = processTimeoutError(label);
      try { terminate(error); } catch (terminationError) { error.cause = terminationError; }
      reject(error);
    }, timeoutMs);
  });
  try { return await Promise.race([Promise.resolve().then(action), deadline]); }
  finally { clearTimeout(timer); }
}

// Never crash the owner's renderer, even if Chromium were to share a process.
// Closing the dedicated WebContents still releases its frame in that case.
export function terminateRenderer(contents, ownerContents) {
  if (contents.isDestroyed()) return;
  const pid = contents.getOSProcessId();
  if (pid > 0 && (!ownerContents || ownerContents.isDestroyed() || pid !== ownerContents.getOSProcessId())) contents.forcefullyCrashRenderer();
  if (!contents.isDestroyed()) contents.close({waitForBeforeUnload:false});
}
