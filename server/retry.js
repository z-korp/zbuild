// Retries for the chain side (server/fhevmGrimoire.js, server/sepoliaChain.js).

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run `fn` until it resolves, at most `tries` times, waiting `delayMs` (doubling) in between.
 * Only for steps that are safe to repeat: the relayer cannot decrypt a handle until it has seen
 * the transaction that made it public, and RPC calls fail transiently. `policy(err)` (the chain's
 * `retryPolicy`) may stop early on an error that retrying cannot fix (a revert, a bad config), or
 * set the delay the server asked for (a rate limit's Retry-After).
 * `onRetry(err, attempt, delayMs)` hears each failure that is tried again (for the relay's log).
 * @param {{ tries?: number, delayMs?: number, wait?: (ms: number) => Promise<void>,
 *   policy?: (err: unknown) => { retry: boolean, delayMs?: number },
 *   onRetry?: (err: unknown, attempt: number, delayMs: number) => void }} [options]
 */
export async function retry(fn, { tries = 5, delayMs = 2000, wait = sleep, policy = () => ({ retry: true }), onRetry = () => {} } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const next = policy(err);
      if (attempt >= tries || !next.retry) throw err;
      const ms = next.delayMs ?? delayMs * 2 ** (attempt - 1);
      onRetry(err, attempt, ms);
      await wait(ms);
    }
  }
}
