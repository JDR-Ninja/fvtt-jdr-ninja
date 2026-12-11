import { MODULE_ID, SETTINGS as ROOT_SETTINGS, DEFAULT_ORIGIN } from "../constants.js";
import { SETTINGS, STATUS, CONTRACT_VERSION } from "./constants.js";
import { atlasAccess, invalidateAtlasWork } from "./availability.js";
import { writeBody } from "./converter.js";
import { requestJson } from "../auth/http.js";
import { rememberSheetLocale } from "./sheet-locale.js";

/** The response cap of the calls that may carry an article body (one document up to 1 MiB, plus its envelope). */
export const ARTICLE_RESPONSE_BYTES = 2 * 1024 * 1024;

const pending = new Set();
export function cancelAtlasRequests() {
  invalidateAtlasWork();
  for (const controller of pending) controller.abort();
}

/** The Atlas world this Foundry world writes to (a world setting shared by its GMs), or an empty string. */
export function atlasWorldId() {
  const value = game.settings.get(MODULE_ID, SETTINGS.worldId);
  return typeof value === "string" ? value.trim() : "";
}

/** The account's token and site address, saved in this browser: the only credential, shared by every feature. */
function accountCredential() {
  return { token: String(game.settings.get(MODULE_ID, ROOT_SETTINGS.accountToken) ?? "").trim(),
    origin: game.settings.get(MODULE_ID, ROOT_SETTINGS.accountOrigin) || DEFAULT_ORIGIN };
}

/**
 * The status of a request that came back without the Atlas JSON envelope. Only a request that got no
 * usable answer at all (offline, timeout, an address that is not Atlas) is a network error; a refused
 * body (HTTP 413, e.g. the 3 MiB write cap) and any other HTTP failure (a proxy's HTML error page, a
 * crash) get their own status, so the GM is not told to check a connection that works.
 */
function statusWithoutEnvelope(result) {
  if (result.reason === "invalidClientHeader") return "INVALID_CLIENT_HEADER";
  if (result.reason === "moduleOutdated") return STATUS.MODULE_OUTDATED;
  if (result.reason === "cancelled") return STATUS.OPERATION_CANCELLED;
  if (result.reason === "unauthorized") return STATUS.INVALID_TOKEN;
  if (result.reason === "rateLimited") return STATUS.TOO_MANY_REQUESTS;
  if (result.http === 413) return STATUS.REQUEST_TOO_LARGE;
  if (result.reason === "server") return STATUS.SERVER_ERROR;
  return STATUS.NETWORK_ERROR;
}

/**
 * One request to the Atlas routes (`/api/foundry/v1/atlas` + `path`) with the account's token. Every result is
 * `{ ok, status, http, body, retryAfterMs }`: `status` is the envelope's machine code (or the module's own for a
 * request that got none), `ok` is true for `OK` only, and `retryAfterMs` is the pace the site asks for (its body's
 * `retryAfterMs`, else the `Retry-After` header, else 0). An answer whose `contractVersion` is not the one this module
 * speaks is `MODULE_OUTDATED`. `world: true` puts the chosen Atlas world in front of `path` (`/worlds/{id}`) and
 * answers `WORLD_REQUIRED` while none is chosen. `method` defaults to GET, or POST with a body. `maxResponseBytes` raises the
 * response cap of `requestJson` (1 MiB by default) for the calls that may carry an article body.
 */
export async function atlasRequest(path, { body, method, world = false, signal, maxResponseBytes } = {}) {
  const access = atlasAccess();
  if (!access.ok) return access;
  const { token, origin } = accountCredential();
  if (!token) return { ok: false, status: STATUS.INVALID_TOKEN, body: {} };
  let prefix = "";
  if (world) {
    const worldId = atlasWorldId();
    if (!worldId) return { ok: false, status: STATUS.WORLD_REQUIRED, body: {} };
    prefix = `/worlds/${encodeURIComponent(worldId)}`;
  }
  const controller = new AbortController();
  pending.add(controller);
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const result = await requestJson({
      origin, path: `/api/foundry/v1/atlas${prefix}${path}`, token, body, method, signal: controller.signal,
      ...(Number.isSafeInteger(maxResponseBytes) && maxResponseBytes > 0 ? { maxResponseBytes } : {}),
    });
    const payload = result.data ?? {};
    // The envelope's string status code wins on both successful and failed HTTP responses.
    // A generic error body's numeric `status` is an HTTP code, not an Atlas status code.
    const enveloped = typeof payload.status === "string" && payload.status && payload.status !== "error";
    const outdated = enveloped && payload.contractVersion !== undefined && payload.contractVersion !== CONTRACT_VERSION;
    const status = outdated ? STATUS.MODULE_OUTDATED
      : result.reason === "invalidClientHeader" ? "INVALID_CLIENT_HEADER"
      : result.reason === "moduleOutdated" && !enveloped ? STATUS.MODULE_OUTDATED
      : enveloped ? payload.status : statusWithoutEnvelope(result);
    const retryAfterMs = Number.isFinite(payload.retryAfterMs) ? payload.retryAfterMs : result.retryAfterMs ?? 0;
    return { ok: result.ok && status === STATUS.OK, status, http: result.http ?? 200, body: payload, retryAfterMs };
  } finally { signal?.removeEventListener("abort", abort); pending.delete(controller); }
}

/**
 * The character routes of the 0.7.0 contract. The article routes, the tickets and the jobs are built on
 * `atlasRequest` by the sync engine.
 */
export const AtlasApi = {
  /** True while an account token is saved in this browser (the Atlas connection is the account's). */
  hasAccount() { return Boolean(accountCredential().token); },
  /** Account level: answers `OK` for any valid Foundry token, with or without a plan. */
  whoami(options) { return atlasRequest("/whoami", options); },
  /** The Atlas worlds the account owns: `items` of `{ id, title, slug, languageCode, state, canSync, articleCount, campaignCount }`. */
  worlds(options) { return atlasRequest("/worlds", options); },
  campaigns(options) { return atlasRequest("/campaigns", { world: true, ...options }); },
  /** A page of a campaign's characters. Its answer also says the GM's language on the site, kept for the full sheets. */
  async characters(campaignId, { q = "", page = 1, pageSize = 50, signal } = {}) {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (q) params.set("q", q);
    const result = await atlasRequest(`/campaigns/${encodeURIComponent(campaignId)}/characters?${params}`, { world: true, signal });
    if (result.ok) await rememberSheetLocale(result.body?.sheetLocale);
    return result;
  },
  push(atlasCharacterId, payload) {
    return atlasRequest(`/characters/${encodeURIComponent(atlasCharacterId)}`, { world: true, body: writeBody(payload) });
  },
  create(campaignId, payload) {
    return atlasRequest(`/campaigns/${encodeURIComponent(campaignId)}/characters`, { world: true, body: writeBody(payload) });
  },
  /**
   * Resolves linked Atlas character ids (at most LOOKUP_BATCH per call) to their name, campaign and page addresses.
   * An id that is not a live character of the chosen world is left out of `items`.
   */
  lookup(ids) {
    return atlasRequest("/characters/lookup", { world: true, body: { contractVersion: CONTRACT_VERSION, ids } });
  },

  // The article routes, the quick lane's tickets and the bulk lane (the API contract, § Articles to § The bulk lane).
  // Every call is for the chosen Atlas world; the pace and the tickets are the sync engine's business, not this client's.

  /** The manifest: `{ items, nextCursor, hasMore, counts }`. Without `cursor` every live article; with one, only what changed (tombstones included). */
  manifest({ cursor, limit, includeSecrets = false, signal } = {}) {
    const params = new URLSearchParams({ includeSecrets: String(includeSecrets === true) });
    if (cursor) params.set("cursor", cursor);
    if (limit) params.set("limit", String(limit));
    return atlasRequest(`/articles?${params}`, { world: true, signal });
  },
  /**
   * Up to 25 article bodies (the quick lane): `{ items, deferred, notFound, retryAfterMs }`. One document may be 1 MiB
   * (an article larger than the cap travels alone), so the answer is allowed twice the default response cap.
   */
  readArticles(ids, { includeSecrets = false, signal } = {}) {
    return atlasRequest("/articles/read", { world: true, body: { ids, includeSecrets: includeSecrets === true }, signal, maxResponseBytes: ARTICLE_RESPONSE_BYTES });
  },
  /** Saves a title and a document against the expected version: `{ expectedRowVersion, title, contentDocument, secretsIncluded, clientRequestId }`. */
  saveArticle(articleId, body, { signal } = {}) {
    return atlasRequest(`/articles/${encodeURIComponent(articleId)}`, { world: true, method: "PUT", body, signal });
  },
  /** Creates an article: `{ title, contentDocument, entryType, access, secretsIncluded, clientRequestId }`. */
  createArticle(body, { signal } = {}) {
    return atlasRequest("/articles", { world: true, body, signal });
  },
  /** The answer of a quick-lane ticket: 202 `QUEUED` again, or the route's own final answer. */
  ticket(ticket, { signal } = {}) {
    // A ticket may carry the answer of an `articles/read`, so it gets the same cap.
    return atlasRequest(`/sync/tickets/${encodeURIComponent(ticket)}`, { world: true, signal, maxResponseBytes: ARTICLE_RESPONSE_BYTES });
  },
  /** Starts a bulk read of the world (`kind: "fullRead"`). */
  startJob({ kind = "fullRead", includeSecrets = false, signal } = {}) {
    return atlasRequest("/sync/jobs", { world: true, body: { kind, includeSecrets: includeSecrets === true }, signal });
  },
  /** A bulk job's status (`jobId`), or the world's live job or last ready package (`"current"`). */
  job(jobId = "current", { signal } = {}) {
    return atlasRequest(`/sync/jobs/${encodeURIComponent(jobId)}`, { world: true, signal });
  },
  cancelJob(jobId, { signal } = {}) {
    return atlasRequest(`/sync/jobs/${encodeURIComponent(jobId)}`, { world: true, method: "DELETE", signal });
  },
};
