// A fake site and a fake Foundry for the article sync engine's tests (not a test file). Plain Node, no Foundry global.
// The site answers what the API contract says, in memory; the adapter keeps journals, folders, settings and the sync state in maps.

import { parseTree } from "./article-dom.mjs";
import { SETTINGS } from "../scripts/atlas/constants.js";
import { createSyncEngine } from "../scripts/atlas/sync/engine.js";

export const WORLD = "world-1";
let counter = 0;
export const guidN = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const p = (...content) => ({ type: "paragraph", content: content.map(c => (typeof c === "string" ? { type: "text", text: c } : c)) });
export const doc = (...content) => ({ type: "doc", content });
export const secret = (n, text, audience = "gm") => ({ type: "secret", attrs: { id: guidN(n), audience }, content: [p(text)] });
export const mention = (entryId, label) => ({ type: "entryMention", attrs: { entryId, label } });

const reply = (status, body = {}, { http, retryAfterMs = 0 } = {}) => ({
  ok: status === "OK", status, http: http ?? (status === "OK" ? 200 : 400), body: { contractVersion: 2, status, ...body }, retryAfterMs: body.retryAfterMs ?? retryAfterMs
});

const hasGm = node => !!node && typeof node === "object" && ((node.type === "secret" && (node.attrs?.audience ?? "gm") === "gm") || (Array.isArray(node.content) && node.content.some(hasGm)));
const stripGm = node => (Array.isArray(node?.content) ? { ...node, content: node.content.filter(c => !(c.type === "secret" && (c.attrs?.audience ?? "gm") === "gm")).map(stripGm) } : node);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The fake site. Articles are `{ id, title, entryType, access, doc, rowVersion }`; `changed` counts every edit, and is the cursor. */
export function createSite() {
  const site = {
    articles: new Map(), tombstones: [], tick: 0, firstReadDone: false, calls: [], jobs: new Map(), packages: new Map(), packageLiveFor: null,
    jobScript: [], retryAfterMs: 0, queueNext: 0, failNext: null, cooldown: false, running: null, estimatedSeconds: 360,
    add({ id, title, entryType = "Place", access = "public", doc: body = doc(p(title)) }) {
      site.tick++; site.articles.set(id, { id, title, entryType, access, doc: body, rowVersion: 1, changedAt: site.tick, updatedAtUtc: "2026-11-27T02:40:11Z", slug: id });
    },
    edit(id, patch) {
      const a = site.articles.get(id); site.tick++;
      Object.assign(a, patch, { changedAt: site.tick });
      if (patch.doc !== undefined || patch.title !== undefined) a.rowVersion++;
    },
    remove(id) { site.tick++; site.articles.delete(id); site.tombstones.push({ id, at: site.tick }); },
    included: (a, withSecrets) => withSecrets || a.access !== "gmSecret",
    body(a, withSecrets) {
      const secrets = hasGm(a.doc);
      return { id: a.id, title: a.title, entryType: a.entryType, access: a.access, parentId: null, rowVersion: a.rowVersion, updatedAtUtc: a.updatedAtUtc,
        hasGmSecret: secrets, secretsStripped: !withSecrets && secrets, contentDocument: withSecrets ? a.doc : stripGm(a.doc) };
    }
  };

  const pace = body => (site.retryAfterMs ? { ...body, retryAfterMs: site.retryAfterMs } : body);
  const next = (name) => { site.calls.push(name); if (site.failNext?.name === name) { const f = site.failNext; site.failNext = null; return reply(f.status, f.body ?? {}, { http: f.http }); } return null; };

  const api = {
    async whoami() { return reply("OK", { account: { displayName: "Miguel" } }); },
    async worlds() { return reply("OK", { items: [{ id: WORLD, title: "Althar", slug: "althar", canSync: true, articleCount: site.articles.size }] }); },
    async manifest({ cursor, includeSecrets = false } = {}) {
      const early = next("manifest"); if (early) return early;
      const since = cursor ? Number(cursor) : 0;
      if (cursor && site.cursorExpired) return reply("CURSOR_EXPIRED", {}, { http: 409 });
      const items = [];
      for (const a of site.articles.values()) {
        if (a.changedAt <= since) continue;
        const inc = site.included(a, includeSecrets);
        items.push({ id: a.id, title: a.title, slug: a.slug, entryType: a.entryType, access: a.access, parentId: null, rowVersion: a.rowVersion, updatedAtUtc: a.updatedAtUtc, lastEditedBy: "Miguel", included: inc });
      }
      if (cursor) for (const t of site.tombstones) if (t.at > since) items.push({ id: t.id, deleted: true });
      const live = [...site.articles.values()];
      return reply("OK", { items, nextCursor: String(site.tick), hasMore: false,
        counts: { articles: live.length, drafts: live.filter(a => a.access === "draft").length, gmSecrets: live.filter(a => a.access === "gmSecret").length } });
    },
    async readArticles(ids, { includeSecrets = false } = {}) {
      const early = next("read"); if (early) return early;
      if (ids.length > 25) return reply("VALIDATION_FAILED", { errors: [{ code: "TOO_MANY", path: "ids" }] }, { http: 422 });
      const items = [], notFound = [];
      for (const id of ids) {
        const a = site.articles.get(id);
        if (!a || !site.included(a, includeSecrets)) notFound.push(id); else items.push(site.body(a, includeSecrets));
      }
      return reply("OK", pace({ items, deferred: [], notFound }));
    },
    async saveArticle(id, body) {
      const early = next("save"); if (early) return early;
      site.saved = (site.saved ?? 0) + 1;
      const a = site.articles.get(id);
      if (!a) return reply("ARTICLE_NOT_FOUND", {}, { http: 404 });
      if (body.expectedRowVersion !== a.rowVersion) return reply("ARTICLE_CONFLICT", { currentRowVersion: a.rowVersion }, { http: 409 });
      if (!body.secretsIncluded && hasGm(body.contentDocument)) return reply("SECRET_NOT_ALLOWED", {}, { http: 422 });
      site.lastSave = body;
      if (body.title === a.title && same(body.contentDocument, a.doc)) return reply("UNCHANGED", pace({ rowVersion: a.rowVersion }));
      site.edit(id, { title: body.title, doc: body.contentDocument });
      return reply("OK", pace({ rowVersion: a.rowVersion, updatedAtUtc: a.updatedAtUtc }));
    },
    async createArticle(body) {
      const early = next("create"); if (early) return early;
      if (!site.firstReadDone) return reply("FIRST_SYNC_REQUIRED", {}, { http: 409 });
      site.lastCreate = body;
      const id = guidN(900 + ++counter);
      site.add({ id, title: body.title, entryType: body.entryType, access: body.access, doc: body.contentDocument });
      return reply("OK", pace({ id, slug: id, rowVersion: 1 }), { http: 201 });
    },
    async ticket(ticket) {
      site.calls.push("ticket");
      const t = site.tickets?.get(ticket);
      if (!t) return reply("TICKET_NOT_FOUND", {}, { http: 404 });
      if (t.polls-- > 0) return reply("QUEUED", { ticket, pollAfterMs: 2000 }, { http: 202 });
      return t.final;
    },
    async startJob({ includeSecrets = false } = {}) {
      const early = next("startJob"); if (early) return early;
      if (site.running) return reply("JOB_ALREADY_RUNNING", { jobId: site.running }, { http: 409 });
      if (site.cooldown) return reply("BULK_COOLDOWN", {}, { http: 429, retryAfterMs: 1_500_000 });
      const jobId = `job-${++counter}`;
      const lines = [{ formatVersion: 1, worldId: WORLD, includeSecrets, generatedAtUtc: "2026-11-28T15:40:00Z", count: 0, cursor: String(site.tick) }];
      for (const a of site.articles.values()) if (site.included(a, includeSecrets)) lines.push(site.body(a, includeSecrets));
      lines[0].count = lines.length - 1;
      site.packages.set(jobId, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
      site.jobs.set(jobId, { id: jobId, polls: 0, total: lines.length - 1, includeSecrets });
      site.running = jobId;
      return reply("OK", { jobId, state: "queued", position: 0, estimatedSeconds: site.estimatedSeconds }, { http: 202 });
    },
    async job(jobId) {
      const early = next("job"); if (early) return early;
      const job = site.jobs.get(jobId);
      if (!job) return reply("JOB_NOT_FOUND", {}, { http: 404 });
      const step = site.jobScript.length ? site.jobScript.shift() : "ready";
      if (step === "ready") {
        site.running = null; site.firstReadDone = true;
        const text = site.packages.get(jobId);
        return reply("OK", { jobId, state: "ready", done: job.total, total: job.total, pollAfterMs: 5000,
          package: { url: `https://storage.example/${jobId}`, expiresAtUtc: "2026-11-28T16:40:00Z", bytes: text.length, articleCount: job.total, cursor: String(site.tick) } });
      }
      if (typeof step === "object") { site.running = null; return reply("OK", { jobId, state: step.state, done: step.done ?? 0, total: job.total, failure: step.failure ?? null, pollAfterMs: 5000 }); }
      job.polls++;
      return reply("OK", { jobId, state: step, position: step === "queued" ? 2 : 0, done: Math.min(job.total, job.polls * 10), total: job.total, estimatedSecondsLeft: 240, pollAfterMs: 5000 });
    },
    async cancelJob(jobId) { site.calls.push("cancel"); site.running = null; site.jobs.delete(jobId); return reply("OK", { state: "cancelled" }); }
  };
  site.api = api;
  return site;
}

/** The fake Foundry: journals, folders, settings, the saved sync state, a clipboard and the notifications. */
export function createFakeFoundry(site, { chunk = 97 } = {}) {
  const f = {
    journals: new Map(), folders: new Map(), state: new Map(), notices: [], copied: [], deleteCalls: [], createBatches: [], windowIsOpen: false, brokenAfterLines: null, ids: 0,
    settings: new Map([[SETTINGS.worldId, WORLD], [SETTINGS.exclusions, { types: [], articles: [] }], [SETTINGS.includeSecrets, false], [SETTINGS.newArticleAccess, "draft"], [SETTINGS.liveJobId, ""]])
  };
  const clone = j => JSON.parse(JSON.stringify(j));
  f.addJournal = ({ id, name, html = "<p>x</p>", pages, folderId = null, ownership = 2, link = null, send = false }) => {
    id = id ?? `Jrnl${String(++f.ids).padStart(12, "0")}`;
    f.journals.set(id, { id, name, folderId, folderName: folderId ? f.folders.get(folderId)?.name : null, ownership, link, send, modifiedTime: 1,
      pages: pages ?? [{ id: `${id}p1`, name, type: "text", sort: 100, text: { format: 1, content: html } }] });
    return id;
  };
  f.adapter = {
    settings: { get: key => f.settings.get(key), set: async (key, value) => { f.settings.set(key, value); } },
    syncState: {
      load: worldId => (f.state.has(worldId) ? JSON.parse(f.state.get(worldId)) : null),
      save: async (worldId, state) => { if (![...f.folders.values()].some(x => x.role === "root")) return false; f.state.set(worldId, JSON.stringify(state)); return true; }
    },
    folders: {
      list: () => [...f.folders.values()],
      rootName: title => `Atlas : ${title}`,
      ensureRoot: async () => { let r = [...f.folders.values()].find(x => x.role === "root"); if (!r) { r = { id: "root", role: "root", name: "Atlas" }; f.folders.set("root", r); } return r.id; },
      ensureType: async (_w, entryType) => { let r = [...f.folders.values()].find(x => x.entryType === entryType); if (!r) { await f.adapter.folders.ensureRoot(); r = { id: `type-${entryType}`, role: "type", entryType, name: entryType }; f.folders.set(r.id, r); } return r.id; }
    },
    journals: {
      list: () => [...f.journals.values()].map(clone),
      get: id => clone(f.journals.get(id)),
      createMany: async list => {
        f.createBatches.push(list.length);
        return list.map(d => {
          if (f.journals.has(d.id)) throw new Error(`duplicate id ${d.id}`);
          f.journals.set(d.id, { id: d.id, name: d.name, folderId: d.folderId, folderName: null, ownership: d.ownership, link: clone(d.link), send: false, modifiedTime: 1,
            pages: d.pages.map((pg, i) => ({ id: `${d.id}p${i}`, name: pg.name, type: "text", sort: 100 * (i + 1), text: { format: 1, content: pg.text.content } })) });
          return clone(f.journals.get(d.id));
        });
      },
      writeArticle: async (id, { name, pages }) => {
        const j = f.journals.get(id); j.name = name;
        const others = j.pages.filter(pg => !(pg.type === "text" && pg.text?.format === 1));
        j.pages = [{ id: `${id}p1`, name: pages[0].name, type: "text", sort: 100, text: { format: 1, content: pages[0].text.content } }, ...others];
      },
      setLink: async (id, link) => { f.journals.get(id).link = link === null ? null : clone(link); },
      setSend: async (id, v) => { f.journals.get(id).send = v; },
      setOwnership: async updates => { for (const u of updates) f.journals.get(u.id).ownership = u.ownership; },
      delete: async id => { f.deleteCalls.push(id); f.journals.delete(id); }
    },
    fetchPackage: (url) => (async function* () {
      const text = site.packages.get(url.split("/").pop());
      let sent = 0, lines = 0;
      for (let i = 0; i < text.length; i += chunk) {
        const part = text.slice(i, i + chunk);
        lines += (part.match(/\n/g) ?? []).length;
        if (f.brokenAfterLines !== null && lines >= f.brokenAfterLines) throw new Error("network");
        sent += part.length; yield part;
      }
    })(),
    clipboard: { copy: async text => { f.copied.push(text); return true; } },
    notify: { jobEnded: s => f.notices.push(s) },
    windowOpen: () => f.windowIsOpen,
    environment: () => ({ moduleVersion: "0.7.0", foundryVersion: "14.371", systemId: "dnd5e", systemVersion: "6.0.6", origin: "https://www.jdr.ninja" }),
    account: () => ({ connected: true, atlasEnabled: true }),
    characterCounts: () => ({ total: 12, linked: 9 }),
    parseHtml: parseTree
  };
  return f;
}

/** An engine on the fake site and Foundry; `sleeps` records every wait the engine asked for, none of which takes time. */
export function setup({ chunk } = {}) {
  const site = createSite(), foundry = createFakeFoundry(site, { chunk }), sleeps = [];
  const make = () => createSyncEngine({ adapter: foundry.adapter, api: site.api, sleep: async ms => { sleeps.push(ms); }, now: () => Date.UTC(2026, 10, 28, 12, 0, 0) + sleeps.length * 1000 });
  return { site, foundry, sleeps, engine: make(), make };
}

/** Runs a whole first import: refresh, start, wait. */
export async function firstImport(ctx, choices = {}) {
  await ctx.engine.refresh();
  const started = await ctx.engine.startImport({ duplicateChoices: choices });
  await ctx.engine.whenIdle();
  return started;
}
