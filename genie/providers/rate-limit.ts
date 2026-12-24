import { setTimeout as sleep } from "node:timers/promises";

export function retryAfterMs(value: string | null, now = Date.now()): number | null {
  if (!value?.trim()) return null;
  if (/^\d+(?:\.\d+)?$/.test(value.trim())) return Math.ceil(Number(value) * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : null;
}

/** Retries only explicit inference rejections, never a commerce request or streamed body. */
export async function withRateLimitRetry(
  request: () => Promise<Response>,
  signal: AbortSignal,
  options: { retries?: number; maxDelayMs?: number; wait?: (ms: number, signal: AbortSignal) => Promise<void>; jitter?: () => number } = {},
): Promise<Response> {
  const retries = options.retries ?? 2;
  const maxDelay = options.maxDelayMs ?? 15_000;
  const wait = options.wait ?? ((ms, signal) => sleep(ms, undefined, { signal }));
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const response = await request();
    if (response.status !== 429 || attempt >= retries) return response;
    const header = retryAfterMs(response.headers.get("retry-after"));
    const delay = Math.max(1000, header ?? (2000 * 2 ** attempt + Math.floor((options.jitter ?? Math.random)() * 500)));
    // A long quota reset should be handled by the caller, not by an unbounded HTTP request.
    if (delay > maxDelay) return response;
    await response.body?.cancel().catch(() => undefined);
    await wait(delay, signal);
  }
}
