export function createAbortError(message = 'Job aborted by user.') {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

/**
 * Runs `work`, but stops waiting for it when `signal` fires: Playwright cannot take back a call into a
 * page that is frozen.
 */
export async function untilAborted(signal, work) {
  if (signal?.aborted) throw createAbortError();
  if (!signal) return work();
  let onAbort;
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([work(), aborted]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export function randomIntInclusive(min, max) {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  return Math.floor(Math.random() * (hi - lo + 1)) + lo;
}

/**
 * Sleeps for `seconds` in 1-second ticks, emitting remaining seconds and aborting
 * immediately when `signal` fires.
 * @param {number} seconds
 * @param {AbortSignal} [signal]
 * @param {(remainingSec: number, totalDelaySec: number) => void} [onTick]
 * @param {number} [tickMs] Real length of one tick; only tests shorten it.
 */
export async function interruptibleDelay(seconds, signal, onTick, tickMs = 1000) {
  const totalDelaySec = Math.max(0, Math.round(seconds));
  if (totalDelaySec === 0) return;
  if (signal?.aborted) throw createAbortError();

  for (let remaining = totalDelaySec; remaining > 0; remaining--) {
    if (onTick) onTick(remaining, totalDelaySec);

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, tickMs);

      const onAbort = () => {
        clearTimeout(timer);
        reject(createAbortError());
      };

      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          return reject(createAbortError());
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }
}
