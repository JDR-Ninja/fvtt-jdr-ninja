// The Atlas article sync engine (lot M3). It plans what a sync would do, runs it, follows a bulk import and reports,
// and it exposes plain data for the window to render: no UI, and no Foundry global in this file.
// Everything it needs from Foundry goes through an adapter (see `adapter.js` for its shape, `foundry-adapter.js` for
// the real one), so the tests run in plain Node with a fake.
//
// The public API is documented on the object `createSyncEngine` returns, at the bottom of this file.

import { AtlasApi } from "../api.js";
import { waitFor } from "../../auth/http.js";
import { uuid7 } from "../../util/ids.js";
import { hashText } from "../../util/hash.js";
import { STATUS, SYNC_STATUS, SETTINGS } from "../constants.js";
import { articleToJournal, journalToArticle, fingerprintArticle } from "../lore/index.js";
import {
  ACCESS, ACTION, CREATE_BATCH, DEFAULT_ENTRY_TYPE, DEFAULT_POLL_MS, HISTORY_LIMIT, JOB_STATE, MAX_POLL_FAILURES, MAX_POLL_MS,
  IMPORT_SECONDS_PER_ARTICLE, PACKAGE_FORMAT, READ_BATCH, RESULT, SITE_DEPENDENT, SITE_STATUS, STATE
} from "./constants.js";
import { linkForWorld, makeLink } from "./link.js";
import { createTransport } from "./transport.js";
import { foundryOnlyRow, isExcluded, linkedRow, needsAction, normalizeExclusions, siteOnlyRow, summarize, countByState } from "./states.js";
import { docHasGmSecret, journalIdFor, nameKey, ownershipFor } from "./visibility.js";
import { buildReport } from "./report.js";
import { assertAdapter } from "./adapter.js";

/** Statuses that are about one row: the run goes on with the next. Any other failure stops the whole run. */
const ROW_STATUSES = new Set([
  SYNC_STATUS.ARTICLE_CONFLICT, SYNC_STATUS.ARTICLE_NOT_FOUND, STATUS.SECRET_NOT_ALLOWED, STATUS.VALIDATION_FAILED, STATUS.TOO_LARGE,
  STATUS.REQUEST_TOO_LARGE, STATUS.LIMIT_REACHED, SITE_STATUS.FIRST_SYNC_REQUIRED
]);
const ACTIVE_JOB_STATES = new Set([JOB_STATE.queued, JOB_STATE.running, JOB_STATE.ready, JOB_STATE.applying]);
const LOCAL_ACTIONS = new Set([ACTION.unlink, ACTION.deleteJournal, ACTION.exclude]);
const RECEIVE_ACTIONS = new Set([ACTION.receive, ACTION.keepSite, ACTION.receiveAgain]);
const SEND_ACTIONS = new Set([ACTION.send, ACTION.keepFoundry]);

/** A package that cannot be read, or that is not for this world. `cause` is the error underneath (a failed download, a Foundry write). */
export class PackageError extends Error {
  constructor(code, detail, cause) {
    super(detail ? `${code}: ${detail}` : code, cause === undefined ? undefined : { cause });
    this.name = "PackageError"; this.code = code; this.detail = detail ?? null;
  }
}

/** What went wrong underneath a package failure, in one short line for the diagnostic report (null when nothing more is known). */
export function packageFailureDetail(error) {
  const text = error instanceof PackageError ? error.detail : error?.message;
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line ? line.slice(0, 200) : null;
}

/** Splits streamed text chunks into lines. */
async function* linesOf(chunks) {
  let rest = "";
  for await (const chunk of chunks) {
    rest += chunk;
    let at;
    while ((at = rest.indexOf("\n")) >= 0) { yield rest.slice(0, at); rest = rest.slice(at + 1); }
  }
  if (rest.length) yield rest;
}

const stripBody = item => { const { contentDocument, ...rest } = item; return rest; };

export function createSyncEngine({ adapter, api = AtlasApi, sleep = waitFor, now = () => Date.now(), newRequestId = () => uuid7() }) {
  assertAdapter(adapter);
  const transport = createTransport({ sleep, now, api });
  const listeners = new Set();
  const iso = () => new Date(now()).toISOString();

  /** What the engine remembers between two calls of one session (nothing of it is saved with the world, except `state`). */
  const mem = {
    site: new Map(),            // entryId -> what the site last said (manifest item, no body)
    deleted: new Set(),         // entryIds the site said are gone (tombstone, or absent from a full read)
    fullLoaded: false,          // the whole manifest of this world is in `site`
    counts: null,               // the manifest's counts
    pendingCursor: null,        // the cursor of the last manifest, saved once nothing depends on it
    state: {},                  // the sync state saved with the Foundry world (cursor, known ids, history, ...)
    rows: [],                   // every row of the last plan
    job: null,                  // the bulk job being followed
    following: null,           // the promise of the follow loop
    running: false,             // a « Synchroniser » is running
    worlds: new Map(),          // the account's worlds, by id
    worldFacts: null,           // the chosen world's entry of `worlds`
    lastError: null,
    fpCache: new Map()
  };

  // ── settings and saved state ────────────────────────────────────────────────

  const setting = key => adapter.settings.get(key);
  const worldId = () => String(setting(SETTINGS.worldId) ?? "").trim();
  const includeSecrets = () => setting(SETTINGS.includeSecrets) === true;
  const exclusions = () => normalizeExclusions(setting(SETTINGS.exclusions));
  const newArticleAccess = () => setting(SETTINGS.newArticleAccess) || ACCESS.draft;
  const emit = () => { for (const listener of listeners) { try { listener(); } catch { /* a listener must not stop the engine */ } } };

  const loadState = () => { mem.state = adapter.syncState.load(worldId()) ?? {}; return mem.state; };
  async function saveState(patch) {
    mem.state = { ...mem.state, ...patch };
    await adapter.syncState.save(worldId(), mem.state);
  }
  const knownSet = () => new Set(mem.state.knownIds ?? []);
  const firstImportDone = () => Boolean(mem.state.firstImportAtUtc);

  function remember(error) { mem.lastError = { atUtc: iso(), ...error }; }
  async function addHistory(entry) {
    const history = [{ id: newRequestId(), atUtc: iso(), ...entry }, ...(mem.state.history ?? [])].slice(0, HISTORY_LIMIT);
    await saveState({ history });
  }

  // ── reading journals ────────────────────────────────────────────────────────

  /** The conversion context for the journals as they stand, plus the articles whose journals this operation will create. */
  function makeCtx(journals, planned = new Map()) {
    const world = worldId();
    const entryByJournal = new Map(), journalByEntry = new Map(), titleByJournal = new Map();
    for (const journal of journals) {
      titleByJournal.set(journal.id, journal.name);
      const link = linkForWorld(journal, world);
      if (link) { entryByJournal.set(journal.id, link.atlasEntryId); journalByEntry.set(link.atlasEntryId, journal.id); }
    }
    for (const [entryId, journalId] of planned) { entryByJournal.set(journalId, entryId); journalByEntry.set(entryId, journalId); }
    const ctx = {
      journalIdOfEntry: entryId => journalByEntry.get(entryId) ?? null,
      entryIdOfJournal: journalId => entryByJournal.get(journalId) ?? null,
      titleOfJournal: journalId => titleByJournal.get(journalId),
      includeSecrets: includeSecrets()
    };
    if (adapter.parseHtml) ctx.parseHtml = adapter.parseHtml;
    ctx.mapKey = hashText([...journalByEntry.keys()].sort().join(","));
    return ctx;
  }

  /** `journalToArticle` of a snapshot, cached on what the journal says (never on a date: a page edit does not move the journal's own). */
  function readJournal(journal, ctx) {
    const raw = hashText([journal.name, ...(journal.pages ?? []).map(p => `${p.type}|${p.name}|${p.sort}|${p.text?.format}|${p.text?.content ?? ""}`)].join("\u0001"));
    const key = `${raw}|${ctx.mapKey}|${ctx.includeSecrets}`;
    const hit = mem.fpCache.get(journal.id);
    if (hit?.key === key) return hit.article;
    const article = journalToArticle({ name: journal.name, pages: journal.pages ?? [] }, ctx);
    mem.fpCache.set(journal.id, { key, article });
    return article;
  }

  const liveJournals = () => adapter.journals.list();

  // ── the manifest ────────────────────────────────────────────────────────────

  /**
   * Reads the manifest, paged: the whole world (`cursor` null) or what changed since `cursor`. Fills `mem.site`, the
   * tombstones and the cursor to keep. Returns the failing result, or `{ ok: true }`.
   */
  async function loadManifest({ cursor = null, signal } = {}) {
    const items = [];
    let page = cursor, counts = null, last = null;
    for (;;) {
      const res = await transport.call(() => api.manifest({ cursor: page, includeSecrets: includeSecrets(), signal }), { paced: false, signal });
      if (!res.ok) return res;
      items.push(...(res.body.items ?? []));
      counts = res.body.counts ?? counts;
      last = res.body.nextCursor ?? last;
      if (!res.body.hasMore || !res.body.nextCursor) break;
      page = res.body.nextCursor;
    }
    const full = cursor === null;
    if (full) { mem.site.clear(); mem.deleted.clear(); }
    for (const item of items) {
      if (item.deleted) { mem.site.delete(item.id); mem.deleted.add(item.id); }
      else { mem.site.set(item.id, stripBody(item)); mem.deleted.delete(item.id); }
    }
    if (full) {
      mem.fullLoaded = true;
      for (const journal of liveJournals()) {
        const link = linkForWorld(journal, worldId());
        if (link && !mem.site.has(link.atlasEntryId)) mem.deleted.add(link.atlasEntryId);
      }
    }
    if (counts) mem.counts = counts;
    mem.pendingCursor = last;
    return { ok: true, status: STATUS.OK };
  }

  // ── the plan ────────────────────────────────────────────────────────────────

  function buildRows() {
    const world = worldId(), ex = exclusions(), journals = liveJournals(), known = knownSet();
    const ctx = makeCtx(journals), done = firstImportDone();
    const folderById = new Map((adapter.folders.list(world) ?? []).map(folder => [folder.id, folder]));
    const rows = [], linked = new Set();
    for (const journal of journals) {
      const link = linkForWorld(journal, world);
      if (!link) {
        if (journal.link) continue; // linked to another Atlas world: not ours to show
        const folder = folderById.get(journal.folderId);
        if (!folder && !journal.send) continue;
        const row = foundryOnlyRow({ journal, read: readJournal(journal, ctx), entryType: folder?.entryType ?? null, newAccess: newArticleAccess(), firstImportDone: done });
        if (row) rows.push(row);
        continue;
      }
      linked.add(link.atlasEntryId);
      rows.push(linkedRow({ journal, link, item: mem.site.get(link.atlasEntryId) ?? null, gone: mem.deleted.has(link.atlasEntryId), read: readJournal(journal, ctx), exclusions: ex }));
    }
    if (done) for (const item of mem.site.values()) if (!linked.has(item.id)) rows.push(siteOnlyRow({ item, known: known.has(item.id), exclusions: ex }));
    rows.sort((a, b) => a.order - b.order || String(a.title).localeCompare(String(b.title)));
    mem.rows = rows;
    return rows;
  }

  async function maybeAdvanceCursor(rows) {
    if (!mem.pendingCursor) return;
    const waiting = rows.some(r => SITE_DEPENDENT.has(r.state) && !(r.state === STATE.both && r.link?.baseRowVersion == null));
    if (waiting) return;
    const cursor = mem.pendingCursor;
    mem.pendingCursor = null;
    await saveState({ cursor });
  }

  /** The journals of the world not linked to an article whose name is an article's title (names compared without case or accents). */
  function findDuplicates() {
    const world = worldId(), ex = exclusions();
    const byName = new Map();
    for (const journal of liveJournals()) {
      if (journal.link) continue;
      const key = nameKey(journal.name);
      if (key) (byName.get(key) ?? byName.set(key, []).get(key)).push(journal);
    }
    const out = [];
    for (const item of mem.site.values()) {
      if (item.included === false || isExcluded(item.id, item.entryType, ex)) continue;
      const matches = byName.get(nameKey(item.title));
      if (!matches?.length) continue;
      const candidates = matches.map(journal => ({ journalId: journal.id, folderName: journal.folderName ?? null }));
      out.push({ entryId: item.id, title: item.title, entryType: item.entryType, candidates, defaultChoice: { mode: "link", journalId: candidates[0].journalId }, worldId: world });
    }
    return out;
  }

  function firstImportSummary() {
    const counts = mem.counts ?? { articles: mem.site.size, drafts: 0, gmSecrets: 0 };
    const title = mem.worldFacts?.title ?? worldId();
    const toImport = Math.max(0, (counts.articles ?? 0) - (includeSecrets() ? 0 : (counts.gmSecrets ?? 0)));
    // Only what the summary shows before the job answers with the site's own figure (`startImport` returns that one).
    const estimatedSeconds = toImport > 0 ? Math.ceil(toImport * IMPORT_SECONDS_PER_ARTICLE) : null;
    return {
      worldId: worldId(), worldTitle: title, articleCount: counts.articles ?? 0, drafts: counts.drafts ?? 0, gmSecrets: counts.gmSecrets ?? 0,
      includeSecrets: includeSecrets(),
      toImport,
      estimatedSeconds, estimatedMinutes: estimatedSeconds === null ? null : Math.max(1, Math.round(estimatedSeconds / 60)),
      folderName: adapter.folders.rootName(title), duplicates: findDuplicates(), nothingSent: true
    };
  }

  function header() {
    return {
      worldId: worldId(), worldTitle: mem.worldFacts?.title ?? null, worldSlug: mem.worldFacts?.slug ?? null,
      firstImportDone: firstImportDone(), lastSyncAtUtc: mem.state.lastSyncAtUtc ?? null,
      includeSecrets: includeSecrets(), canSend: firstImportDone(), job: jobView()
    };
  }

  function view() {
    const rows = mem.rows;
    const todo = rows.filter(needsAction);
    return {
      header: header(), rows: todo, all: rows, footer: summarize(todo),
      counts: { todo: todo.length, articles: mem.fullLoaded ? mem.site.size : rows.filter(r => r.entryId).length, complete: mem.fullLoaded },
      stateCounts: countByState(rows), canSync: todo.some(r => r.ticked && r.action && r.action !== ACTION.ignore && r.action !== ACTION.choose)
        && !todo.some(r => r.ticked && r.action === ACTION.choose)
    };
  }

  /**
   * Plans what a sync would do. Without options: the first import's summary when nothing was imported yet; otherwise the
   * changes since the saved cursor. `full` asks the whole manifest (« Tout revérifier » reads bodies through a job; this
   * is only the list). Returns `{ ok, status, mode, ...view(), firstImport? }`; a blocked answer carries the site's status,
   * and a cursor the site no longer honours is `needsBulk: true`.
   */
  async function refresh({ full = false, signal } = {}) {
    if (!worldId()) return { ok: false, status: STATUS.WORLD_REQUIRED, rows: [] };
    loadState();
    const done = firstImportDone();
    const cursor = done && !full && mem.state.cursor ? mem.state.cursor : null;
    const manifest = await loadManifest({ cursor, signal });
    if (!manifest.ok) {
      return { ok: false, status: manifest.status, needsBulk: manifest.status === SITE_STATUS.CURSOR_EXPIRED, retryAfterMs: manifest.retryAfterMs ?? 0, ...view() };
    }
    const rows = buildRows();
    await maybeAdvanceCursor(rows);
    emit();
    return { ok: true, status: STATUS.OK, mode: done ? "routine" : "firstImport", ...view(), firstImport: done ? null : firstImportSummary() };
  }

  /** The whole manifest, for the « Articles » section (the full list is asked only when the GM looks at it). */
  async function loadFullManifest({ signal } = {}) {
    const manifest = await loadManifest({ cursor: null, signal });
    if (!manifest.ok) return manifest;
    const rows = buildRows();
    emit();
    return { ok: true, status: STATUS.OK, ...view(), rows: rows.filter(needsAction), all: rows };
  }

  // ── reading bodies, writing journals ─────────────────────────────────────────

  /** The bodies of `ids`, 25 at a time through the quick lane, waiting what the site asks between calls. */
  async function readBodies(ids, signal) {
    const items = new Map(), notFound = new Set();
    let queue = [...ids];
    while (queue.length) {
      const batch = queue.slice(0, READ_BATCH);
      const res = await transport.call(() => api.readArticles(batch, { includeSecrets: includeSecrets(), signal }), { signal });
      if (!res.ok) return { ok: false, status: res.status, body: res.body, items, notFound };
      for (const item of res.body.items ?? []) items.set(item.id, item);
      for (const id of res.body.notFound ?? []) notFound.add(id);
      const deferred = res.body.deferred ?? [];
      const served = new Set([...(res.body.items ?? []).map(i => i.id), ...(res.body.notFound ?? [])]);
      queue = [...deferred, ...queue.slice(READ_BATCH).filter(id => !served.has(id) && !deferred.includes(id))];
      if (!res.body.items?.length && !res.body.notFound?.length && !deferred.length) break;
    }
    return { ok: true, items, notFound };
  }

  const linkFor = (item, fp, extra = {}) => makeLink({
    atlasEntryId: item.id, atlasWorldId: worldId(), baseRowVersion: item.rowVersion, baseHash: fp, syncedAtUtc: iso(),
    access: item.access, entryType: item.entryType, hasGmSecret: item.hasGmSecret === true || docHasGmSecret(item.contentDocument), secretsIncluded: includeSecrets(), ...extra
  });

  const wantedOwnership = (access, hasGmSecret) => ownershipFor({ access, hasGmSecret, includeSecrets: includeSecrets() });

  /** The journal data for an article, id chosen in advance, in the folder of its type, with the ownership its access gives. */
  function newJournalData(item, ctx, folderId, link) {
    const data = articleToJournal(item.title, item.contentDocument, ctx);
    return { id: journalIdFor(item.id), name: data.name, folderId, pages: data.pages, ownership: wantedOwnership(item.access, link.hasGmSecret), link };
  }

  function addKnown(entryIds) {
    const set = knownSet();
    for (const id of entryIds) set.add(id);
    mem.state = { ...mem.state, knownIds: [...set] };
  }
  function removeKnown(entryId) {
    mem.state = { ...mem.state, knownIds: (mem.state.knownIds ?? []).filter(id => id !== entryId) };
  }

  /** Re-applies the site's access to every linked journal, whatever its state (only the default ownership; named owners are left). */
  async function applyAccess() {
    const world = worldId(), updates = [];
    for (const journal of liveJournals()) {
      const link = linkForWorld(journal, world);
      if (!link || mem.deleted.has(link.atlasEntryId)) continue;
      const item = mem.site.get(link.atlasEntryId);
      const access = item?.included === false ? ACCESS.gmSecret : item?.access ?? link.access;
      if (!access) continue;
      if (item?.access && item.access !== link.access) await adapter.journals.setLink(journal.id, { ...link, access: item.access, entryType: item.entryType ?? link.entryType });
      const wanted = wantedOwnership(access, link.hasGmSecret);
      if (journal.ownership !== wanted) updates.push({ id: journal.id, ownership: wanted });
    }
    if (updates.length) await adapter.journals.setOwnership(updates);
    return updates.length;
  }

  // ── « Synchroniser » ────────────────────────────────────────────────────────

  class RunAbort extends Error { constructor(result) { super(result.status); this.result = result; } }

  const refusalOfSite = res => ({
    code: res.status === STATUS.VALIDATION_FAILED ? (res.body?.errors?.[0]?.code ?? STATUS.VALIDATION_FAILED) : res.status, kind: "site", status: res.status
  });

  async function receiveRow(row, item, ctx, journalsById, signal) {
    const journal = row.journalId ? journalsById.get(row.journalId) : null;
    let doc;
    try { doc = articleToJournal(item.title, item.contentDocument, ctx); }
    catch (error) { return { rowId: row.id, result: RESULT.refused, refusal: { code: error.code ?? "conversionFailed", kind: "converter" } }; }
    const siteFp = fingerprintArticle(item.title, item.contentDocument);
    if (journal) {
      const current = readJournal(journal, ctx);
      if (current.fingerprint === siteFp) {
        await adapter.journals.setLink(journal.id, linkFor(item, siteFp));
        mem.site.set(item.id, stripBody(item));
        return { rowId: row.id, result: RESULT.unchanged };
      }
      await adapter.journals.writeArticle(journal.id, { name: doc.name, pages: doc.pages });
      const stored = adapter.journals.get(journal.id);
      const fp = readJournal(stored, ctx).fingerprint ?? siteFp;
      await adapter.journals.setLink(journal.id, linkFor(item, fp));
    } else {
      const link = linkFor(item, siteFp);
      const folderId = await adapter.folders.ensureType(worldId(), item.entryType || DEFAULT_ENTRY_TYPE);
      const [created] = await adapter.journals.createMany([newJournalData(item, ctx, folderId, link)]);
      const fp = created ? readJournal(created, ctx).fingerprint ?? siteFp : siteFp;
      if (fp !== siteFp) await adapter.journals.setLink(created.id, { ...link, baseHash: fp });
    }
    mem.site.set(item.id, stripBody(item));
    addKnown([item.id]);
    return { rowId: row.id, result: RESULT.received };
  }

  /** Records a push (or a conflict found equal) on the journal: the new baseline. */
  async function recordPush({ journal, link, read, rowVersion, access, entryId, entryType, ctx, merged }) {
    let fp = read.fingerprint;
    if (merged) {
      const html = read.doc ? articleToJournal(read.title, read.doc, ctx) : null;
      if (html) {
        await adapter.journals.writeArticle(journal.id, { name: html.name, pages: html.pages });
        fp = readJournal(adapter.journals.get(journal.id), ctx).fingerprint ?? fp;
      }
    }
    await adapter.journals.setLink(journal.id, makeLink({
      atlasEntryId: entryId, atlasWorldId: worldId(), baseRowVersion: rowVersion, baseHash: fp, syncedAtUtc: iso(),
      access: access ?? link?.access ?? null, entryType: entryType ?? link?.entryType ?? null,
      hasGmSecret: docHasGmSecret(read.doc), secretsIncluded: includeSecrets()
    }));
  }

  async function sendRow(row, ctx, journalsById, batchAccess, signal) {
    const journal = journalsById.get(row.journalId);
    if (!journal) return { rowId: row.id, result: RESULT.skipped };
    const read = readJournal(journal, ctx);
    if (read.refusal) return { rowId: row.id, result: RESULT.refused, refusal: { code: read.refusal.code, kind: "converter" } };
    const merged = read.warnings.some(w => w.code === "pagesMerged");
    const link = row.link ? linkForWorld(journal, worldId()) : null;

    if (link) {
      let expected = link.baseRowVersion;
      if (row.action === ACTION.keepFoundry || expected == null) {
        // The GM chose Foundry's text over the site's: the save is made against the version the site has now.
        expected = mem.site.get(link.atlasEntryId)?.rowVersion ?? null;
        if (expected == null) {
          const got = await readBodies([link.atlasEntryId], signal);
          if (!got.ok) throw new RunAbort(got);
          expected = got.items.get(link.atlasEntryId)?.rowVersion ?? null;
          if (got.notFound.has(link.atlasEntryId)) { mem.deleted.add(link.atlasEntryId); return { rowId: row.id, result: RESULT.refused, refusal: { code: SYNC_STATUS.ARTICLE_NOT_FOUND, kind: "site" } }; }
        }
      }
      const body = { expectedRowVersion: expected, title: read.title, contentDocument: read.doc, secretsIncluded: includeSecrets(), clientRequestId: newRequestId() };
      const res = await transport.call(() => api.saveArticle(link.atlasEntryId, body, { signal }), { signal });
      if (res.status === STATUS.OK || res.status === SYNC_STATUS.UNCHANGED) {
        const rowVersion = res.body.rowVersion ?? expected;
        await recordPush({ journal, link, read, rowVersion, entryId: link.atlasEntryId, ctx, merged });
        const known = mem.site.get(link.atlasEntryId);
        if (known) mem.site.set(link.atlasEntryId, { ...known, rowVersion });
        return { rowId: row.id, result: res.status === SYNC_STATUS.UNCHANGED ? RESULT.unchanged : RESULT.sent };
      }
      if (res.status === SYNC_STATUS.ARTICLE_CONFLICT) return resolveConflict({ row, journal, link, read, ctx, signal, merged });
      if (res.status === SYNC_STATUS.ARTICLE_NOT_FOUND) {
        mem.deleted.add(link.atlasEntryId);
        return { rowId: row.id, result: RESULT.refused, refusal: refusalOfSite(res) };
      }
      if (!ROW_STATUSES.has(res.status)) throw new RunAbort(res);
      return { rowId: row.id, result: RESULT.refused, refusal: refusalOfSite(res) };
    }

    const access = row.newAccess || batchAccess || newArticleAccess();
    const body = { title: read.title, contentDocument: read.doc, entryType: row.entryType || DEFAULT_ENTRY_TYPE, access, secretsIncluded: includeSecrets(), clientRequestId: newRequestId() };
    const res = await transport.call(() => api.createArticle(body, { signal }), { signal });
    if (res.status === STATUS.OK && res.body.id) {
      await recordPush({ journal, link: null, read, rowVersion: res.body.rowVersion ?? 1, access, entryId: res.body.id, entryType: body.entryType, ctx, merged });
      mem.site.set(res.body.id, { id: res.body.id, title: read.title, entryType: body.entryType, access, rowVersion: res.body.rowVersion ?? 1, slug: res.body.slug ?? null, included: true });
      addKnown([res.body.id]);
      await adapter.journals.setSend(journal.id, false);
      return { rowId: row.id, result: RESULT.sent, entryId: res.body.id };
    }
    if (!ROW_STATUSES.has(res.status)) throw new RunAbort(res);
    return { rowId: row.id, result: RESULT.refused, refusal: refusalOfSite(res) };
  }

  /** A save refused because the article moved: if the site already says what the journal says, the article is in sync. */
  async function resolveConflict({ row, journal, link, read, ctx, signal, merged }) {
    const got = await readBodies([link.atlasEntryId], signal);
    if (!got.ok) throw new RunAbort(got);
    const item = got.items.get(link.atlasEntryId);
    if (!item) {
      mem.deleted.add(link.atlasEntryId);
      return { rowId: row.id, result: RESULT.refused, refusal: { code: SYNC_STATUS.ARTICLE_NOT_FOUND, kind: "site" } };
    }
    mem.site.set(item.id, stripBody(item));
    if (fingerprintArticle(item.title, item.contentDocument) === read.fingerprint) {
      await recordPush({ journal, link, read, rowVersion: item.rowVersion, access: item.access, entryId: item.id, entryType: item.entryType, ctx, merged: false });
      return { rowId: row.id, result: RESULT.unchanged };
    }
    return { rowId: row.id, result: RESULT.conflict };
  }

  /**
   * Runs the ticked rows. `rows` are the rows of the last plan with the GM's `action` and `ticked` (and `newAccess` on the
   * rows « Nouveau dans Foundry »). Order: local actions, receives (25 bodies at a time), sends (one article per request),
   * then the access of every linked journal is re-applied. Nothing is ever deleted unless a row's action is `deleteJournal`.
   * Returns `{ ok, status, results: [{ rowId, result, refusal?, entryId? }], summary: { received, sent, refused, unchanged, conflicts, total } }`;
   * a failure that is not about one row (token, plan, network, outdated module) stops the run: `ok: false`, the status, and
   * the rows not reached are `skipped`.
   */
  async function sync({ rows, newArticleAccess: batchAccess, signal, onProgress } = {}) {
    if (mem.running) return { ok: false, status: STATUS.SYNC_IN_PROGRESS, results: [], summary: emptySummary() };
    const chosen = (rows ?? []).filter(r => r.ticked && r.action && r.action !== ACTION.ignore);
    if (chosen.some(r => r.action === ACTION.choose)) return { ok: false, status: "CHOICE_REQUIRED", results: [], summary: emptySummary() };
    mem.running = true;
    const results = [];
    const report = (row, result) => { results.push(result); try { onProgress?.({ done: results.length, total: chosen.length, row, result }); } catch { /* ignore */ } };
    let stopped = null;
    try {
      loadState();
      const journals = liveJournals(), journalsById = new Map(journals.map(j => [j.id, j]));
      const toReceive = chosen.filter(r => RECEIVE_ACTIONS.has(r.action));
      const planned = new Map(toReceive.filter(r => !r.journalId).map(r => [r.entryId, journalIdFor(r.entryId)]));
      const ctx = makeCtx(journals, planned);

      for (const row of chosen.filter(r => LOCAL_ACTIONS.has(r.action))) report(row, await localAction(row));

      if (toReceive.length) {
        const bodies = await readBodies(toReceive.map(r => r.entryId), signal);
        if (!bodies.ok) throw new RunAbort(bodies);
        for (const row of toReceive) {
          if (bodies.notFound.has(row.entryId)) {
            mem.deleted.add(row.entryId);
            report(row, { rowId: row.id, result: RESULT.refused, refusal: { code: SYNC_STATUS.ARTICLE_NOT_FOUND, kind: "site" } });
            continue;
          }
          const item = bodies.items.get(row.entryId);
          if (!item) { report(row, { rowId: row.id, result: RESULT.skipped }); continue; }
          report(row, await receiveRow(row, item, ctx, journalsById, signal));
        }
      }
      for (const row of chosen.filter(r => SEND_ACTIONS.has(r.action))) report(row, await sendRow(row, ctx, journalsById, batchAccess, signal));
    } catch (error) {
      if (error instanceof RunAbort) stopped = error.result;
      else if (signal?.aborted) stopped = { status: STATUS.OPERATION_CANCELLED };
      else throw error;
    } finally { mem.running = false; }
    const reached = new Set(results.map(r => r.rowId));
    for (const row of chosen) if (!reached.has(row.id)) results.push({ rowId: row.id, result: RESULT.skipped });

    const summary = summarizeResults(results);
    const failures = results.filter(r => r.result === RESULT.refused).map(r => ({ id: (chosen.find(x => x.id === r.rowId)?.entryId ?? r.rowId), code: r.refusal?.code ?? "UNKNOWN" }));
    if (stopped) remember({ code: stopped.status });
    else if (failures[0]) remember({ code: failures[0].code, entryId: failures[0].id });
    await applyAccess();
    if (chosen.length && !stopped) {
      await addHistory({ kind: "sync", state: summary.refused ? "error" : "done", received: summary.received, sent: summary.sent, refused: summary.refused, total: chosen.length, failures: failures.slice(0, 20) });
      await saveState({ lastSyncAtUtc: iso(), lastSync: { atUtc: iso(), received: summary.received, sent: summary.sent } });
    } else await saveState({});
    const after = buildRows();
    await maybeAdvanceCursor(after);
    emit();
    return { ok: !stopped, status: stopped?.status ?? STATUS.OK, results, summary, ...view() };
  }

  const emptySummary = () => ({ received: 0, sent: 0, refused: 0, unchanged: 0, conflicts: 0, total: 0 });
  function summarizeResults(results) {
    const out = emptySummary();
    for (const r of results) {
      if (r.result === RESULT.received) out.received++;
      else if (r.result === RESULT.sent) out.sent++;
      else if (r.result === RESULT.refused) out.refused++;
      else if (r.result === RESULT.unchanged) out.unchanged++;
      else if (r.result === RESULT.conflict) out.conflicts++;
    }
    out.total = results.length;
    return out;
  }

  /** The actions that touch only this Foundry world. A journal is deleted here and nowhere else, and only on a row the GM set to `deleteJournal`. */
  async function localAction(row) {
    if (row.action === ACTION.unlink && row.journalId) {
      await adapter.journals.setLink(row.journalId, null);
      await adapter.journals.setSend(row.journalId, false);
      if (row.entryId) removeKnown(row.entryId);
      return { rowId: row.id, result: RESULT.unlinked };
    }
    if (row.action === ACTION.deleteJournal && row.journalId) {
      await adapter.journals.delete(row.journalId);
      if (row.entryId) removeKnown(row.entryId);
      return { rowId: row.id, result: RESULT.deleted };
    }
    if (row.action === ACTION.exclude && row.entryId) {
      await excludeArticle(row.entryId);
      removeKnown(row.entryId);
      return { rowId: row.id, result: RESULT.excluded };
    }
    return { rowId: row.id, result: RESULT.skipped };
  }

  async function excludeArticle(entryId) {
    const ex = exclusions();
    if (!ex.articles.includes(entryId)) await adapter.settings.set(SETTINGS.exclusions, { ...ex, articles: [...ex.articles, entryId] });
  }

  // ── the bulk lane ───────────────────────────────────────────────────────────

  const jobView = () => (mem.job ? { ...mem.job } : null);
  function setJob(patch) { mem.job = patch ? { ...(mem.job ?? {}), ...patch } : null; emit(); }
  const minutesLeft = seconds => (Number.isFinite(seconds) ? Math.max(1, Math.round(seconds / 60)) : null);

  /**
   * Asks the site for a bulk read of the world (the first import, « Tout revérifier » or a change of the secrets box) and
   * starts following it. `duplicateChoices` is `{ [entryId]: { mode: "link", journalId } | { mode: "create" } }`, the GM's
   * answers to the duplicates check (saved with the world, so a reload keeps them). Returns `{ ok, status, jobId, state, position,
   * estimatedSeconds, retryAfterMs }`: `JOB_ALREADY_RUNNING` is followed as that job (`adopted: true`), `BULK_COOLDOWN` is not started
   * (`retryAfterMs` says when it can).
   */
  async function startImport({ duplicateChoices = {}, kind = "fullRead", signal } = {}) {
    if (!worldId()) return { ok: false, status: STATUS.WORLD_REQUIRED };
    loadState();
    if (!mem.fullLoaded) {
      const manifest = await loadManifest({ cursor: null, signal });
      if (!manifest.ok) return { ok: false, status: manifest.status, retryAfterMs: manifest.retryAfterMs ?? 0 };
    }
    const links = {};
    for (const [entryId, choice] of Object.entries(duplicateChoices)) if (choice?.mode === "link" && choice.journalId) links[entryId] = choice.journalId;
    await adapter.folders.ensureRoot(worldId(), mem.worldFacts?.title ?? worldId());
    await saveState({ pendingLinks: links });
    const res = await transport.call(() => api.startJob({ kind, includeSecrets: includeSecrets(), signal }), { paced: false, signal });
    const jobId = res.body?.jobId ?? null;
    if (res.status === SYNC_STATUS.JOB_ALREADY_RUNNING && jobId) return begin(jobId, { adopted: true });
    if (res.status === SYNC_STATUS.BULK_COOLDOWN) return { ok: false, status: res.status, retryAfterMs: res.retryAfterMs ?? 0 };
    if (!res.ok || !jobId) return { ok: false, status: res.status, retryAfterMs: res.retryAfterMs ?? 0 };
    return begin(jobId, { position: res.body.position ?? 0, estimatedSeconds: res.body.estimatedSeconds ?? null, ready: res.body.state === JOB_STATE.ready });
  }

  async function begin(jobId, extra = {}) {
    await adapter.settings.set(SETTINGS.liveJobId, jobId);
    setJob({ jobId, state: extra.ready ? JOB_STATE.ready : JOB_STATE.queued, position: extra.position ?? 0, done: 0, total: 0,
      estimatedSecondsLeft: extra.estimatedSeconds ?? null, minutesLeft: minutesLeft(extra.estimatedSeconds), failure: null, error: null,
      kind: firstImportDone() ? "recheck" : "import", startedAtMs: now(), resumable: false });
    follow();
    return { ok: true, status: STATUS.OK, jobId, state: mem.job.state, position: mem.job.position, estimatedSeconds: extra.estimatedSeconds ?? null, adopted: extra.adopted === true };
  }

  /**
   * Follows the job saved with the world (`atlasLiveJobId`): polls its status at the pace the site names, and when the
   * package is ready reads it into journals. It runs from the page, not from a window: close the window and it goes on.
   * One loop at a time. Returns the promise of the loop (tests await it); the window never needs to.
   */
  function follow({ signal } = {}) {
    if (mem.following) return mem.following;
    const jobId = String(setting(SETTINGS.liveJobId) ?? "").trim();
    if (!jobId || !worldId()) return Promise.resolve(null);
    loadState();
    mem.following = followLoop(jobId, signal).catch(() => null).finally(() => { mem.following = null; emit(); });
    return mem.following;
  }

  async function finishJob({ state, count, done, total, failure }) {
    await adapter.settings.set(SETTINGS.liveJobId, "");
    const seconds = mem.job?.startedAtMs ? Math.round((now() - mem.job.startedAtMs) / 1000) : null;
    await addHistory({ kind: mem.job?.kind ?? "import", state: state === "done" ? "done" : "error", articles: count, seconds, failures: failure ? [{ id: null, code: failure.code ?? "UNKNOWN" }] : [] });
    setJob({ state: state === "done" ? JOB_STATE.done : mem.job?.state ?? JOB_STATE.failed, done, total, resumable: false });
    if (!adapter.windowOpen?.()) {
      adapter.notify?.jobEnded?.({ state: state === "done" ? "done" : "stopped", worldName: mem.worldFacts?.title ?? worldId(), count, done, total });
    }
  }

  async function followLoop(jobId, signal) {
    let failures = 0, pollMs = DEFAULT_POLL_MS;
    const wasFirst = !firstImportDone();
    if (!mem.job) setJob({ jobId, state: JOB_STATE.queued, position: 0, done: 0, total: 0, kind: wasFirst ? "import" : "recheck", failure: null, error: null, startedAtMs: null });
    for (;;) {
      let res;
      try { res = await transport.call(() => api.job(jobId, { signal }), { paced: false, signal }); }
      catch { return null; }
      if (res.status === SITE_STATUS.JOB_NOT_FOUND) { await adapter.settings.set(SETTINGS.liveJobId, ""); setJob(null); return null; }
      if (!res.ok) {
        const transient = [STATUS.NETWORK_ERROR, STATUS.SERVER_ERROR, STATUS.TOO_MANY_REQUESTS].includes(res.status);
        if (!transient || ++failures >= MAX_POLL_FAILURES) {
          // Not followed any more; the id stays saved, so a reload (or « Réessayer ») picks the job up again.
          remember({ code: res.status });
          setJob({ error: res.status, resumable: true });
          return null;
        }
        pollMs = Math.min(MAX_POLL_MS, pollMs * 2);
        await transport.wait(res.retryAfterMs > 0 ? res.retryAfterMs : pollMs, signal);
        continue;
      }
      failures = 0;
      const body = res.body;
      pollMs = Number(body.pollAfterMs) > 0 ? body.pollAfterMs : DEFAULT_POLL_MS;
      if (body.state === JOB_STATE.queued || body.state === JOB_STATE.running) {
        setJob({ jobId, state: body.state, position: body.position ?? 0, done: body.done ?? 0, total: body.total ?? 0,
          estimatedSecondsLeft: body.estimatedSecondsLeft ?? null, minutesLeft: minutesLeft(body.estimatedSecondsLeft), error: null });
        await transport.wait(pollMs, signal);
        continue;
      }
      if (body.state === JOB_STATE.ready) {
        setJob({ state: JOB_STATE.applying, done: body.done ?? mem.job?.done ?? 0, total: body.total ?? mem.job?.total ?? 0, error: null });
        try {
          const applied = await applyPackage(body.package, { signal, wasFirst });
          await finishJob({ state: "done", count: applied.created + applied.updated, done: applied.created + applied.updated + applied.linked, total: body.package?.articleCount ?? applied.total });
        } catch (error) {
          const code = error instanceof PackageError ? error.code : SITE_STATUS.PACKAGE_UNREADABLE;
          // The window's sentence stays short; the console and the diagnostic report keep the real cause (a blocked
          // download, a journal Foundry refused to create, ...), which the sentence alone cannot tell apart.
          console.error(`jdr-ninja | Atlas sync: the package of job ${jobId} could not be read into journals (${code})`, error);
          remember({ code, detail: packageFailureDetail(error) });
          // What was received stays; the job id stays saved so « Réessayer » reads the package again and resumes.
          setJob({ state: JOB_STATE.failed, failure: { code }, error: code, resumable: true });
          if (!adapter.windowOpen?.()) adapter.notify?.jobEnded?.({ state: "stopped", worldName: mem.worldFacts?.title ?? worldId(), count: 0, done: 0, total: body.package?.articleCount ?? 0 });
        }
        return null;
      }
      // failed, cancelled or expired
      const reached = mem.job?.done ?? body.done ?? 0;
      remember({ code: body.failure?.code ?? body.state });
      setJob({ state: body.state, failure: body.failure ?? null, done: body.done ?? reached, total: body.total ?? mem.job?.total ?? 0 });
      await finishJob({ state: "stopped", count: body.done ?? reached, done: body.done ?? reached, total: body.total ?? 0, failure: body.failure ?? { code: body.state } });
      setJob({ state: body.state, failure: body.failure ?? null });
      return null;
    }
  }

  /**
   * Reads a ready package line by line and creates the journals 50 at a time, ids chosen in advance. An article that
   * already has its journal is not created again (so a package read twice, or after an interruption, resumes where it
   * stopped), an excluded one is skipped, and a gm secret in a package asked without secrets is never written.
   */
  async function applyPackage(pkg, { signal, wasFirst = !firstImportDone() } = {}) {
    if (!pkg?.url) throw new PackageError("noPackage");
    const world = worldId(), withSecrets = includeSecrets(), ex = exclusions(), known = knownSet();
    const pendingLinks = { ...(mem.state.pendingLinks ?? {}) };
    const journals = liveJournals();
    const byEntry = new Map();
    for (const journal of journals) { const link = linkForWorld(journal, world); if (link) byEntry.set(link.atlasEntryId, { journal, link }); }
    const journalById = new Map(journals.map(j => [j.id, j]));
    const planned = new Map();
    const willHaveJournal = item => item.included !== false && !isExcluded(item.id, item.entryType, ex)
      && (item.access !== ACCESS.gmSecret || withSecrets) && (wasFirst || !known.has(item.id) || byEntry.has(item.id));
    // Ids chosen in advance: every article the full manifest says will have a journal resolves, whatever the order of the lines.
    for (const item of mem.site.values()) {
      if (byEntry.has(item.id)) continue;
      if (pendingLinks[item.id] && journalById.has(pendingLinks[item.id])) planned.set(item.id, pendingLinks[item.id]);
      else if (willHaveJournal(item)) planned.set(item.id, journalIdFor(item.id));
    }
    const ctx = makeCtx(journals, planned);
    const stats = { created: 0, updated: 0, linked: 0, skipped: 0, total: 0, refused: [] };
    const seen = new Set();
    let header = null, batch = [];

    const flush = async () => {
      const lines = batch; batch = [];
      const creates = [];
      for (const line of lines) {
        stats.total++;
        seen.add(line.id);
        const { contentDocument, ...item } = line;
        mem.site.set(line.id, stripBody(item));
        mem.deleted.delete(line.id);
        if (isExcluded(line.id, line.entryType, ex)) { stats.skipped++; continue; }
        if (!withSecrets && (line.access === ACCESS.gmSecret || docHasGmSecret(contentDocument))) {
          stats.refused.push({ entryId: line.id, code: STATUS.SECRET_NOT_ALLOWED }); continue;
        }
        const existing = byEntry.get(line.id);
        if (existing) {
          // Pulled again only when the box changed and the GM did not touch the journal: the reading goes through the plan afterwards.
          if (line.hasGmSecret && existing.link.secretsIncluded !== withSecrets && existing.link.baseHash && readJournal(existing.journal, ctx).fingerprint === existing.link.baseHash) {
            const written = await rewriteJournal(existing.journal, line, ctx);
            if (written) stats.updated++; else stats.skipped++;
          } else stats.skipped++;
          continue;
        }
        const linkTo = pendingLinks[line.id] ? journalById.get(pendingLinks[line.id]) : null;
        if (linkTo && !linkForWorld(linkTo, world)) {
          // « Lier ce journal à l'article »: the flag with no base, so the row reads « Modifié des deux côtés » and the GM keeps one text.
          await adapter.journals.setLink(linkTo.id, makeLink({ atlasEntryId: line.id, atlasWorldId: world, baseRowVersion: null, baseHash: null, access: line.access, entryType: line.entryType, hasGmSecret: line.hasGmSecret === true, secretsIncluded: withSecrets }));
          byEntry.set(line.id, { journal: linkTo, link: { atlasEntryId: line.id } });
          known.add(line.id); delete pendingLinks[line.id]; stats.linked++;
          continue;
        }
        if (!wasFirst && known.has(line.id)) { stats.skipped++; continue; } // the GM deleted that journal: « Supprimé dans Foundry », never silently re-created
        creates.push(line);
      }
      if (!creates.length) return;
      const data = [];
      for (const line of creates) {
        const link = linkFor(line, fingerprintArticle(line.title, line.contentDocument));
        let folderId;
        try { folderId = await adapter.folders.ensureType(world, line.entryType || DEFAULT_ENTRY_TYPE); }
        catch { folderId = null; }
        try { data.push(newJournalData(line, ctx, folderId, link)); }
        catch (error) { stats.refused.push({ entryId: line.id, code: error.code ?? "conversionFailed" }); }
      }
      if (!data.length) return;
      const made = await adapter.journals.createMany(data);
      const byId = new Map((made ?? []).map(j => [j.id, j]));
      for (const entry of data) {
        const stored = byId.get(entry.id);
        if (stored) {
          const fp = readJournal(stored, ctx).fingerprint;
          if (fp && fp !== entry.link.baseHash) await adapter.journals.setLink(entry.id, { ...entry.link, baseHash: fp });
        }
        known.add(entry.link.atlasEntryId);
        stats.created++;
      }
      // The journals just made count as linked for the mentions of the lines to come.
      mem.state = { ...mem.state, knownIds: [...known] };
      await adapter.syncState.save(world, mem.state);
      setJob({ done: stats.created + stats.updated + stats.linked + stats.skipped });
    };

    let chunks;
    try { chunks = adapter.fetchPackage(pkg.url, { signal }); }
    catch (error) { throw new PackageError("unreadable", error?.message, error); }
    try {
      for await (const text of linesOf(chunks)) {
        if (!text.trim()) continue;
        let value;
        try { value = JSON.parse(text); } catch { throw new PackageError("badLine"); }
        if (!header) {
          if (value.formatVersion !== PACKAGE_FORMAT) throw new PackageError("format");
          if (value.worldId && String(value.worldId).toLowerCase() !== world.toLowerCase()) throw new PackageError("otherWorld");
          if (value.includeSecrets !== undefined && value.includeSecrets !== withSecrets) throw new PackageError("secretsMismatch");
          header = value;
          continue;
        }
        batch.push(value);
        if (batch.length >= CREATE_BATCH) await flush();
      }
      await flush();
    } catch (error) {
      if (error instanceof PackageError) throw error;
      if (signal?.aborted) throw error;
      throw new PackageError("unreadable", error?.message, error);
    }
    if (!header) throw new PackageError("empty");

    // The package is the whole world: what it does not hold is gone (or no longer included).
    mem.fullLoaded = true;
    for (const [entryId] of byEntry) if (!seen.has(entryId) && !mem.site.has(entryId)) mem.deleted.add(entryId);
    mem.counts = { articles: header.count ?? stats.total, drafts: mem.counts?.drafts ?? 0, gmSecrets: mem.counts?.gmSecrets ?? 0 };
    mem.state = { ...mem.state, knownIds: [...known], pendingLinks };
    const patch = { knownIds: [...known], pendingLinks, lastSyncAtUtc: iso() };
    if (wasFirst) patch.firstImportAtUtc = iso();
    await saveState(patch);
    mem.pendingCursor = header.cursor ?? pkg.cursor ?? null;
    const rows = buildRows();
    await applyAccess();
    await maybeAdvanceCursor(rows);
    mem.lastPackage = stats;
    return stats;
  }

  /** Writes an article's text into the journal it already has (a pull the GM did not have to confirm: the journal was untouched). */
  async function rewriteJournal(journal, line, ctx) {
    let data;
    try { data = articleToJournal(line.title, line.contentDocument, ctx); } catch { return false; }
    await adapter.journals.writeArticle(journal.id, { name: data.name, pages: data.pages });
    const stored = adapter.journals.get(journal.id);
    const fp = readJournal(stored, ctx).fingerprint ?? fingerprintArticle(line.title, line.contentDocument);
    await adapter.journals.setLink(journal.id, linkFor(line, fp));
    return true;
  }

  /** Cancels the live job (queued or running). */
  async function cancelJob({ signal } = {}) {
    const jobId = mem.job?.jobId || String(setting(SETTINGS.liveJobId) ?? "").trim();
    if (!jobId) return { ok: false, status: SITE_STATUS.JOB_NOT_FOUND };
    const res = await transport.call(() => api.cancelJob(jobId, { signal }), { paced: false, signal });
    if (res.ok || res.status === SITE_STATUS.JOB_NOT_FOUND) { await adapter.settings.set(SETTINGS.liveJobId, ""); setJob(null); }
    return { ok: res.ok, status: res.status };
  }

  /** On startup (the `ready` hook): picks up the job saved with the world, wherever it had got to. */
  function resume() {
    return String(setting(SETTINGS.liveJobId) ?? "").trim() ? follow() : Promise.resolve(null);
  }

  /**
   * Changes « Inclure les secrets »: saved, then the articles concerned are read again through the bulk lane. Before the
   * first import is done nothing was received yet, so only the setting changes (`started: false`): the import itself
   * reads with it, and the window asks the plan again through `refresh()`.
   */
  async function setIncludeSecrets(value, options = {}) {
    if (jobPending()) return { ok: false, status: SYNC_STATUS.JOB_ALREADY_RUNNING };
    await adapter.settings.set(SETTINGS.includeSecrets, value === true);
    mem.site.clear(); mem.deleted.clear(); mem.fullLoaded = false; mem.pendingCursor = null; mem.fpCache.clear();
    loadState();
    if (!firstImportDone()) return { ok: true, status: STATUS.OK, started: false };
    await saveState({ cursor: null });
    return startImport({ kind: "fullRead", ...options });
  }

  // ── journals, links, exclusions ─────────────────────────────────────────────

  /** « Envoyer vers Atlas »: marks a journal stored anywhere so « À traiter » proposes it. Off until the first import is done. */
  async function markToSend(journalId) {
    loadState();
    if (!firstImportDone()) return { ok: false, status: SITE_STATUS.FIRST_SYNC_REQUIRED };
    await adapter.journals.setSend(journalId, true);
    buildRows(); emit();
    return { ok: true, status: STATUS.OK };
  }

  /** « Lier à un article existant »: the journal takes the flag with no base, so it reads « Modifié des deux côtés ». */
  async function linkJournal(journalId, entryId) {
    const item = mem.site.get(entryId);
    if (!item) return { ok: false, status: SYNC_STATUS.ARTICLE_NOT_FOUND };
    await adapter.journals.setLink(journalId, makeLink({ atlasEntryId: entryId, atlasWorldId: worldId(), access: item.access, entryType: item.entryType, secretsIncluded: includeSecrets() }));
    await adapter.journals.setSend(journalId, false);
    addKnown([entryId]);
    await saveState({});
    buildRows(); emit();
    return { ok: true, status: STATUS.OK };
  }

  /** The articles of the world a journal can be linked to (« Lier à un article existant »): the manifest read so far, by title. Ask `loadFullManifest()` first for the whole world. */
  function articleChoices() {
    return [...mem.site.values()].filter(item => item.included !== false)
      .map(item => ({ id: item.id, title: item.title, entryType: item.entryType, slug: item.slug ?? null }))
      .sort((a, b) => String(a.title).localeCompare(String(b.title)));
  }

  async function unlink(journalId) {
    const journal = adapter.journals.get(journalId);
    const link = linkForWorld(journal, worldId());
    await adapter.journals.setLink(journalId, null);
    await adapter.journals.setSend(journalId, false);
    if (link) { removeKnown(link.atlasEntryId); await saveState({}); }
    buildRows(); emit();
    return { ok: true, status: STATUS.OK };
  }

  async function setArticleExcluded(entryId, excluded) {
    const ex = exclusions();
    const articles = excluded ? [...new Set([...ex.articles, entryId])] : ex.articles.filter(id => id !== entryId);
    await adapter.settings.set(SETTINGS.exclusions, { ...ex, articles });
    buildRows(); emit();
  }
  async function setTypeExcluded(entryType, excluded) {
    const ex = exclusions();
    const types = excluded ? [...new Set([...ex.types, entryType])] : ex.types.filter(t => t !== entryType);
    await adapter.settings.set(SETTINGS.exclusions, { ...ex, types });
    buildRows(); emit();
  }

  /**
   * The hook of a page update on a linked journal: while « Inclure les secrets » is ticked, a journal that now holds a
   * `gm` secret section is closed at once (GM only), without waiting for the next sync. Removing the last one reopens it
   * only at the next sync, when the site's access is read again.
   */
  async function closeIfGmSecret(journalId) {
    if (!includeSecrets()) return false;
    const journal = adapter.journals.get(journalId);
    const link = linkForWorld(journal, worldId());
    if (!link) return false;
    const read = readJournal(journal, makeCtx(liveJournals()));
    if (!read.doc || !docHasGmSecret(read.doc)) return false;
    await adapter.journals.setLink(journalId, { ...link, hasGmSecret: true });
    if (journal.ownership !== 0) await adapter.journals.setOwnership([{ id: journalId, ownership: 0 }]);
    return true;
  }

  // ── context, queue, report ──────────────────────────────────────────────────

  /**
   * The account and its worlds, for the header and the world picker. `status` is `ok`, `noWorld` (the account owns none),
   * `subscription` (the chosen world's owner has no sync in the plan: the mock's S11), or the failing status of the site
   * (`INVALID_TOKEN`, `WRONG_DEVICE_KIND`, `MODULE_OUTDATED`, `NETWORK_ERROR`, ...). The chosen world not being in the list
   * (an unknown world, or one the account does not own) is `notOwner`.
   */
  async function context({ signal } = {}) {
    const who = await transport.call(() => api.whoami({ signal }), { paced: false, signal });
    if (!who.ok) return { ok: false, status: who.status };
    const worlds = await transport.call(() => api.worlds({ signal }), { paced: false, signal });
    if (!worlds.ok) return { ok: false, status: worlds.status, account: who.body.account ?? null };
    const items = worlds.body.items ?? [];
    mem.worlds = new Map(items.map(w => [w.id, w]));
    const chosen = worldId();
    mem.worldFacts = chosen ? mem.worlds.get(chosen) ?? null : null;
    let status = "ok";
    if (!items.length) status = "noWorld";
    else if (chosen && !mem.worldFacts) status = "notOwner";
    else if (mem.worldFacts && mem.worldFacts.canSync === false) status = "subscription";
    return { ok: true, status, account: who.body.account ?? null, worlds: items, world: mem.worldFacts };
  }

  /** Chooses the Atlas world of this Foundry world. Returns how many journals are linked to another Atlas world (the window asks before it changes). */
  function worldChangeImpact(newWorldId) {
    return liveJournals().filter(j => j.link && j.link.atlasWorldId !== newWorldId).length;
  }
  /**
   * A bulk job is pending: one running (queued, running, ready, applying), one stopped that can resume, or one saved with the
   * world that is not followed yet (a reload). Its package applies under the world and the secrets setting it was asked with,
   * so neither changes meanwhile. A job that is done, cancelled, expired or failed for good holds nothing.
   */
  function jobPending() {
    const job = mem.job;
    if (job && ((ACTIVE_JOB_STATES.has(job.state) && !job.error) || job.resumable === true)) return true;
    return Boolean(worldId()) && String(setting(SETTINGS.liveJobId) ?? "").trim() !== "";
  }

  async function chooseWorld(newWorldId) {
    if (jobPending()) return { ok: false, status: SYNC_STATUS.JOB_ALREADY_RUNNING };
    await adapter.settings.set(SETTINGS.worldId, newWorldId);
    mem.site.clear(); mem.deleted.clear(); mem.fullLoaded = false; mem.pendingCursor = null; mem.rows = []; mem.counts = null; mem.fpCache.clear();
    mem.worldFacts = mem.worlds.get(newWorldId) ?? null;
    loadState(); emit();
    return { ok: true, status: STATUS.OK };
  }

  /**
   * The queue section: the live job first, then the operations the module remembers (the last twenty, saved with the world).
   * History entries: `{ id, atUtc, kind: "sync" | "import", state: "done" | "error", received, sent, refused, total, articles, seconds, failures }`.
   */
  function queueView() {
    loadState();
    return { live: mem.job && mem.job.state !== JOB_STATE.done ? jobView() : null, history: mem.state.history ?? [] };
  }

  function reportFacts() {
    const env = adapter.environment?.() ?? {};
    const rows = mem.rows;
    const last = mem.state.lastSync ?? null, history = mem.state.history ?? [];
    const failed = history.find(h => h.failures?.length);
    const lastError = mem.lastError ?? (failed ? { atUtc: failed.atUtc, code: failed.failures[0].code, entryId: failed.failures[0].id } : null);
    const account = adapter.account?.() ?? {};
    return {
      moduleVersion: env.moduleVersion, foundryVersion: env.foundryVersion, systemId: env.systemId, systemVersion: env.systemVersion, origin: env.origin,
      account: { connected: account.connected === true, atlasActive: account.atlasEnabled === true,
        subscription: mem.worldFacts ? (mem.worldFacts.canSync === false ? "missing" : "included") : "unknown" },
      worldId: worldId(), includeSecrets: includeSecrets(), excludedTypes: exclusions().types,
      stateCounts: countByState(rows), articleTotal: rows.filter(r => r.entryId).length,
      characters: adapter.characterCounts?.() ?? null,
      queue: { live: mem.job && ![JOB_STATE.done].includes(mem.job.state) ? { kind: mem.job.kind, state: mem.job.state, position: mem.job.position } : null },
      lastSync: last, lastError
    };
  }
  // The adapter's own labels (the interface language) unless the caller gives some; the pure builder's defaults are French.
  const report = labels => buildReport(reportFacts(), labels ?? adapter.reportLabels?.() ?? undefined);
  async function copyReport(labels) {
    const text = report(labels);
    const copied = await adapter.clipboard.copy(text);
    return { ok: copied !== false, text };
  }

  return {
    /** Subscribe to changes (the job's progress, a new plan): `listener()` is called with no argument; read `engine.view()`. Returns the unsubscribe function. */
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    view, header, jobView, queueView,
    context, chooseWorld, worldChangeImpact,
    refresh, loadFullManifest, sync,
    firstImportSummary: () => firstImportSummary(),
    startImport, follow, resume, cancelJob, setIncludeSecrets, jobPending,
    applyAccess, closeIfGmSecret,
    markToSend, linkJournal, articleChoices, unlink, excludeArticle: id => setArticleExcluded(id, true), includeArticle: id => setArticleExcluded(id, false), setTypeExcluded,
    report, copyReport,
    /** For tests: waits for the follow loop of a job to end. */
    whenIdle: () => mem.following ?? Promise.resolve(null),
    /** The state saved with the world and the engine's memory, read only (tests and the report). */
    inspect: () => ({ state: mem.state, site: mem.site, deleted: mem.deleted, rows: mem.rows, lastPackage: mem.lastPackage ?? null })
  };
}
