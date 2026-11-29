// The pace of the quick lane (lot M3): the module never guesses a pace, it waits what the site answers.
// Pure over an injected `sleep` and clock: no Foundry global.

import { STATUS, SYNC_STATUS } from "../constants.js";
import { SITE_STATUS, MAX_TICKET_POLLS } from "./constants.js";

/** Used only when a `QUEUED` answer carries no `pollAfterMs` (the contract's example value). */
export const DEFAULT_TICKET_POLL_MS = 2000;
const MAX_ATTEMPTS = 6;

/**
 * `call(fn)` runs one request of the quick lane and settles it:
 * - waits first until the pace of the previous answer allows a call (`retryAfterMs` of an answer that served bodies or
 *   wrote, kept as the earliest time of the next call);
 * - a `QUEUED` answer (202) is a ticket: it is polled, each time after `pollAfterMs`, until the route's own final
 *   answer comes (a `TICKET_NOT_FOUND` means the site restarted: the request is asked again, once);
 * - a 429 is waited out (`retryAfterMs`) and asked again, a few times; an answer without a wait is returned as it is.
 * The result is always an `atlasRequest` result (`{ ok, status, http, body, retryAfterMs }`).
 */
export function createTransport({ sleep, now = () => Date.now(), api }) {
  let notBefore = 0;
  const wait = (ms, signal) => (ms > 0 ? sleep(ms, signal) : undefined);

  async function pollTicket(first, signal) {
    let result = first;
    for (let polls = 0; result.status === SYNC_STATUS.QUEUED; polls++) {
      if (polls >= MAX_TICKET_POLLS) return { ok: false, status: SITE_STATUS.TICKET_TIMEOUT, http: 0, body: {}, retryAfterMs: 0 };
      await wait(Number(result.body?.pollAfterMs) > 0 ? result.body.pollAfterMs : DEFAULT_TICKET_POLL_MS, signal);
      result = await api.ticket(first.body.ticket, { signal });
    }
    return result;
  }

  async function call(fn, { paced = true, signal } = {}) {
    let askedAgain = false, result;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (paced) await wait(notBefore - now(), signal);
      result = await fn();
      if (result.status === SYNC_STATUS.QUEUED && result.body?.ticket) result = await pollTicket(result, signal);
      if (result.status === SITE_STATUS.TICKET_NOT_FOUND && !askedAgain) { askedAgain = true; continue; }
      if (paced && result.retryAfterMs > 0) notBefore = now() + result.retryAfterMs;
      if (result.status === STATUS.TOO_MANY_REQUESTS && result.retryAfterMs > 0) continue;
      return result;
    }
    return result;
  }

  return { call, wait };
}
