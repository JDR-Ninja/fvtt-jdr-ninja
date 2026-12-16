// A fake Foundry and a fake sync engine for the Atlas window's tests (not a test file). Plain Node: no Foundry global
// beyond the few the window reads. The application base class renders the real templates, so every render of every state
// goes through the Handlebars partials and a template mistake fails the test that reached it.

import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Handlebars from "handlebars";
import { stubFullSheets } from "./full-sheet-stub.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
export const french = JSON.parse(await readFile(join(root, "lang", "fr.json"), "utf8"));
export const FR = key => french[`JDRNINJA.${key}`] ?? `<<${key}>>`;

const listTemplates = async dir => (await readdir(join(root, dir), { withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name.endsWith(".hbs")).map(entry => `${dir}/${entry.name}`);
const sources = new Map();
for (const path of [...await listTemplates("templates"), ...await listTemplates("templates/atlas-sync")]) {
  sources.set(`modules/jdr-ninja/${path}`, await readFile(join(root, path), "utf8"));
}

/** Handlebars with the module's partials registered the way Foundry's template loader does. */
export function renderer(strings = french) {
  const hb = Handlebars.create();
  hb.registerHelper("localize", key => strings[key] ?? key);
  for (const [name, source] of sources) hb.registerPartial(name, source);
  return html => hb.compile(sources.get("modules/jdr-ninja/templates/atlas-sync.hbs"))(html);
}

/** The base class of the window: a render that prepares the context and draws the real template. */
export function installFoundry(env) {
  const draw = renderer();
  class App {
    rendered = false;
    async render() { this.lastContext = await this._prepareContext(); this.html = draw(this.lastContext); this.rendered = true; this.renders = (this.renders ?? 0) + 1; return this; }
    async close() { this.rendered = false; return this; }
    bringToFront() {}
  }
  class ForcedDeletion {}
  globalThis.foundry = { applications: { api: { ApplicationV2: App, HandlebarsApplicationMixin: base => base,
    DialogV2: {
      confirm: async options => { env.dialogs.push(options); return env.answers.length ? env.answers.shift() : true; },
      prompt: async options => { env.dialogs.push(options); return env.picks.length ? env.picks.shift() : null; }
    } } },
  data: { operators: { ForcedDeletion } }, utils: { isNewerVersion: (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0 } };
}

export const DEFAULT_SETTINGS = () => new Map([["atlasEnabled", true], ["accountToken", "fixture-account-token"], ["accountOrigin", "https://www.jdr.ninja"],
  ["atlasWorldId", "world-1"], ["atlasCampaignId", "campaign"], ["atlasMarkClaimable", false], ["atlasExclusions", { types: [], articles: [] }],
  ["atlasIncludeSecrets", false], ["atlasNewArticleAccess", "draft"], ["atlasLiveJobId", ""]]);

/** One fake Foundry world: settings, actors, journals, the dialogs the window opened and the notifications it showed. */
export function createEnv() {
  const env = { settings: DEFAULT_SETTINGS(), actors: new Map(), journals: new Map(), dialogs: [], answers: [], picks: [], notices: [], opened: [] };
  installFoundry(env);
  globalThis.game = {
    user: { isGM: true }, modules: new Map(), system: { id: "dnd5e", version: "5.3.0", title: "D&D 5e" }, world: { title: "Test world" },
    settings: { get: (_module, key) => env.settings.get(key), set: async (_module, key, value) => { env.settings.set(key, value); env.setHook?.(key, value); } },
    actors: { get: id => env.actors.get(id), filter: fn => [...env.actors.values()].filter(fn) },
    journal: { get: id => env.journals.get(id) },
    i18n: { lang: "fr", localize: key => french[key] ?? key, has: key => key in french,
      format: (key, values = {}) => (french[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? `{${name}}`) }
  };
  globalThis.ui = { notifications: { info: message => { env.notices.push(message); return { id: 1, update() {}, remove() {} }; },
    warn: message => env.notices.push(message), error: message => env.notices.push(message) } };
  globalThis.open = (...args) => env.opened.push(args);
  stubFullSheets();
  return env;
}

/** A player-character actor, linked to an Atlas character unless `linked` is false. */
export function addActor(env, id, { linked = true, name = `Character ${id}`, syncedAtUtc = null, type = "character", folder = null } = {}) {
  const flags = linked ? { "jdr-ninja": { atlasLink: { atlasCharacterId: `atlas-${id}`, ...(syncedAtUtc ? { syncedAtUtc } : {}) } } } : {};
  const actor = { id, name, type, system: {}, itemTypes: {}, img: null, flags, folder,
    getFlag: (scope, key) => flags[scope]?.[key], setFlag: async (scope, key, value) => { (flags[scope] ??= {})[key] = value; },
    update: async changes => { for (const [scope, keys] of Object.entries(changes.flags ?? {})) for (const key of Object.keys(keys)) delete flags[scope]?.[key]; } };
  env.actors.set(id, actor);
  return actor;
}

/** The shape of a row of the engine's plan, every key present. */
export function articleRow(fields) {
  const state = fields.state ?? "siteNewer";
  const id = fields.id ?? `article:${fields.entryId ?? "a1"}`;
  return { id, kind: "article", entryId: id.startsWith("article:") ? id.slice(8) : null, journalId: fields.journalId ?? null, title: fields.title ?? "La Cité d'Althar",
    entryType: fields.entryType ?? "Place", access: fields.access ?? "public", state, action: fields.action ?? null, actions: fields.actions ?? [],
    ticked: fields.ticked ?? (fields.action !== null && fields.action !== undefined), order: 1, warnings: fields.warnings ?? [], refusal: fields.refusal ?? null, reason: null,
    site: fields.site ?? { rowVersion: 2, updatedAtUtc: "2026-11-27T23:02:11Z", lastEditedBy: "Miguel", slug: "la-cite" },
    foundry: fields.foundry ?? { modifiedTime: Date.UTC(2026, 10, 28, 14, 15), pageCount: 1 },
    link: fields.link ?? (state === "newInFoundry" || state === "newOnSite" ? null : { atlasEntryId: "x", atlasWorldId: "world-1" }), newAccess: fields.newAccess ?? null, leftList: false, ...fields.extra };
}

export const WORLD = { id: "world-1", title: "Althar", slug: "althar", canSync: true, articleCount: 480, campaignCount: 2 };

/** The rows that make up the mock's S5, one per kind of state. */
export function sampleRows() {
  return [
    articleRow({ entryId: "both", title: "La Cité d'Althar", state: "both", action: "choose", actions: ["keepSite", "keepFoundry"] }),
    articleRow({ entryId: "site", title: "Guilde des Lames", state: "siteNewer", action: "receive", actions: ["receive", "ignore"] }),
    articleRow({ entryId: "fnd", title: "Le Pont brisé", state: "foundryNewer", action: "send", actions: ["send", "ignore"], journalId: "J3" }),
    articleRow({ entryId: "cannot", title: "Journal de bord", state: "cannotSend", action: null, actions: ["keepSite"], ticked: false, journalId: "J4",
      refusal: { code: "secretNotAllowed", kind: "converter" } }),
    articleRow({ id: "journal:J5", title: "Notes de voyage", state: "newInFoundry", action: "send", actions: ["send", "ignore"], journalId: "J5", newAccess: "draft" }),
    articleRow({ id: "journal:J6", title: "Rumeurs de taverne", state: "newInFoundry", action: "ignore", actions: ["send", "ignore"], journalId: "J6", ticked: false,
      newAccess: "draft", warnings: [{ code: "pagesMerged", count: 3 }] })
  ];
}

const summarize = rows => {
  const out = { receive: 0, send: 0, choose: 0 };
  for (const r of rows) {
    if (!r.ticked) continue;
    if (["receive", "keepSite", "receiveAgain"].includes(r.action)) out.receive++;
    else if (["send", "keepFoundry"].includes(r.action)) out.send++;
    else if (r.action === "choose") out.choose++;
  }
  return out;
};

/**
 * A scripted engine with the members the window calls. Every call is recorded in `calls`; `state` is what each answers and
 * can be changed between steps. `emit()` tells the window the engine changed, as the real one does.
 */
export function fakeEngine(overrides = {}) {
  const listeners = new Set(), calls = [];
  const state = {
    context: { ok: true, status: "ok", account: { displayName: "Miguel" }, worlds: [WORLD], world: WORLD },
    plan: { ok: true, status: "OK", mode: "routine" }, rows: [], all: null, job: null, queue: { live: null, history: [] }, lastSyncAtUtc: "2026-11-27T02:40:11Z",
    summary: { worldId: "world-1", worldTitle: "Althar", articleCount: 480, drafts: 14, gmSecrets: 38, includeSecrets: false, toImport: 442, estimatedSeconds: 360,
      estimatedMinutes: 6, folderName: "Atlas : Althar", duplicates: [], nothingSent: true },
    impact: 0, results: null, startImport: { ok: true, status: "OK", jobId: "job-1", state: "queued", position: 2 }, syncResult: null, copy: { ok: true, text: "report" },
    secrets: { ok: true, status: "OK" }, ...overrides.state
  };
  const view = () => {
    const todo = state.rows.filter(r => !["upToDate", "excluded", "notIncluded"].includes(r.state));
    return { header: { worldId: "world-1", lastSyncAtUtc: state.lastSyncAtUtc, job: state.job }, rows: todo, all: state.all ?? state.rows, footer: summarize(todo),
      counts: { todo: todo.length, articles: (state.all ?? state.rows).length, complete: true }, stateCounts: {}, canSync: true };
  };
  const engine = {
    calls, state, listeners,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    emit() { for (const listener of listeners) listener(); },
    view, header: () => view().header, jobView: () => state.job, queueView: () => state.queue,
    async context() { calls.push(["context"]); return state.context; },
    jobPending() { const job = state.job; return Boolean(job) && ((["queued", "running", "ready", "applying"].includes(job.state) && !job.error) || job.resumable === true); },
    async chooseWorld(id) { calls.push(["chooseWorld", id]); if (engine.jobPending()) return { ok: false, status: "JOB_ALREADY_RUNNING" }; globalThis.game.settings.set("jdr-ninja", "atlasWorldId", id); return { ok: true, status: "OK" }; },
    worldChangeImpact: () => state.impact,
    async refresh(options) { calls.push(["refresh", options?.full === true]); return { ...state.plan, ...view(), firstImport: state.plan.mode === "firstImport" ? state.summary : null }; },
    async loadFullManifest() { calls.push(["loadFullManifest"]); return { ok: true, status: "OK", ...view() }; },
    firstImportSummary: () => state.summary,
    async startImport(options) { calls.push(["startImport", options]); if (state.startImport.ok) { state.job = { jobId: "job-1", state: "queued", position: 2, done: 0, total: 0 }; engine.emit(); } return state.startImport; },
    async cancelJob() { calls.push(["cancelJob"]); state.job = null; engine.emit(); return { ok: true, status: "OK" }; },
    resume() { calls.push(["resume"]); return Promise.resolve(null); },
    follow() { calls.push(["follow"]); return Promise.resolve(null); },
    async sync(options) {
      calls.push(["sync", options.rows.filter(r => r.ticked && r.action && r.action !== "ignore").map(r => [r.id, r.action, r.newAccess ?? null])]);
      const chosen = options.rows.filter(r => r.ticked && r.action && r.action !== "ignore");
      const results = state.syncResult ?? chosen.map(r => ({ rowId: r.id, result: r.action === "send" || r.action === "keepFoundry" ? "sent" : "received" }));
      for (const [index, result] of results.entries()) options.onProgress?.({ done: index + 1, total: results.length, row: chosen.find(r => r.id === result.rowId) ?? chosen[index], result });
      state.rows = state.rows.filter(r => !results.some(x => x.rowId === r.id && x.result !== "refused"));
      const count = name => results.filter(x => x.result === name).length;
      return { ok: true, status: "OK", results, summary: { received: count("received"), sent: count("sent"), refused: count("refused"), unchanged: 0, conflicts: 0, total: results.length }, ...view() };
    },
    async setIncludeSecrets(value) { calls.push(["setIncludeSecrets", value]); globalThis.game.settings.set("jdr-ninja", "atlasIncludeSecrets", value); return state.secrets; },
    async setTypeExcluded(type, on) { calls.push(["setTypeExcluded", type, on]); },
    async excludeArticle(id) { calls.push(["excludeArticle", id]); },
    async includeArticle(id) { calls.push(["includeArticle", id]); },
    async unlink(id) { calls.push(["unlink", id]); },
    async copyReport() { calls.push(["copyReport"]); return state.copy; }
  };
  return Object.assign(engine, overrides.methods);
}
