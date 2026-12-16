// The window on the real sync engine (over the fake site of the engine's own tests), the end-of-import notification and the
// startup wiring: what the fake-engine tests cannot show, that the two agree on what they say to each other.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createEnv, FR } from "./atlas-window-fixture.mjs";
import { setup, guidN, WORLD } from "./article-sync-fixture.mjs";
import { SETTINGS } from "../scripts/atlas/constants.js";

createEnv();
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { setAtlasEngineProvider } = await import("../scripts/atlas/window/engine.js");
const { showJobEnded } = await import("../scripts/atlas/window/notify.js");
const { configureAtlasSync, atlasTodoCount } = await import("../scripts/atlas/window/wiring.js");
const { resetSyncEngine } = await import("../scripts/atlas/sync/index.js");
const { cancelAtlasRequests } = await import("../scripts/atlas/api.js");

const originalFetch = globalThis.fetch;
let env, ctx, apps;
const A = guidN(1), B = guidN(2);
const json = data => new Response(JSON.stringify({ contractVersion: 2, status: "OK", ...data }));

beforeEach(() => {
  env = createEnv(); apps = [];
  ctx = setup();
  ctx.site.add({ id: A, title: "La Cité d'Althar", entryType: "Place" });
  ctx.site.add({ id: B, title: "Guilde des Lames", entryType: "Faction", access: "members" });
  // One Foundry world: the engine's adapter and the window read the same settings.
  for (const [key, value] of [["atlasEnabled", true], ["accountToken", "token"], ["accountOrigin", "https://www.jdr.ninja"], ["atlasCampaignId", ""], ["atlasMarkClaimable", false]]) {
    ctx.foundry.settings.set(key, value);
  }
  env.settings = ctx.foundry.settings;
  globalThis.game.journal = { get: id => ctx.foundry.journals.get(id), contents: [] };
  globalThis.game.folders = [];
  setAtlasEngineProvider(() => ctx.engine);
  AtlasSyncApp.instance = null;
  globalThis.fetch = async url => json(url.endsWith("/campaigns") ? { items: [] } : { items: [] });
});
afterEach(async () => {
  for (const app of apps) await app.close();
  setAtlasEngineProvider(); resetSyncEngine(); cancelAtlasRequests(); globalThis.fetch = originalFetch;
});

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
async function opened() {
  const app = new AtlasSyncApp();
  apps.push(app);
  await app.render();
  await app.load();
  return app;
}
const flat = html => html.replace(/\s+/g, " ");
const escape = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/=/g, "&#x3D;");

test("the first import goes from the summary to the job to « À traiter » by itself, on the real engine, and nothing is sent to the site", async () => {
  ctx.foundry.addJournal({ name: "La cité d'Althar", html: "<p>Mon texte</p>" });
  ctx.foundry.windowIsOpen = true;
  const app = await opened();
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "import"]);
  assert(flat(app.html).includes(escape(FR("sync.first.duplicates").replace("{count}", "1"))), "the existing journal is offered for linking");
  await app._importWorld();
  assert.equal(app._s.gate, "job");
  await ctx.engine.whenIdle();
  await settle();
  assert.deepEqual([app._s.stage, app._s.gate], ["main", null]);
  assert.equal(ctx.site.saved ?? 0, 0, "a first import only pulls");
  const linked = [...ctx.foundry.journals.values()].find(journal => journal.link?.atlasEntryId === A);
  assert(linked, "the journal with the same name was linked, as chosen by default");
  assert.equal(app.lastContext.todo.rows.find(row => row.entryId === A).state, "both", "a linked journal reads « Modifié des deux côtés »");
  assert.equal(app.lastContext.footer.primary.disabled, true, "until the GM picks a side");
  assert.deepEqual(ctx.foundry.notices, [], "no notification while the window is open");
});

test("with the window closed the engine says the job ended in a notification, and the window finds the result when it opens", async () => {
  const app = await opened();
  await app.close();
  ctx.foundry.windowIsOpen = false;
  await ctx.engine.refresh();
  await ctx.engine.startImport({});
  await ctx.engine.whenIdle();
  assert.deepEqual(ctx.foundry.notices.map(notice => [notice.state, notice.count]), [["done", 2]]);
  AtlasSyncApp.instance = null;
  const reopened = await opened();
  assert.equal(reopened._s.stage, "main");
  assert.equal(reopened.lastContext.todo.empty, true);
  assert(flat(reopened.html).includes(FR("sync.empty.heading")));
});

test("a routine sync on the real engine: the site changed, « Actualiser » lists it, and « Synchroniser » receives it", async () => {
  await ctx.engine.refresh();
  await ctx.engine.startImport({});
  await ctx.engine.whenIdle();
  const app = await opened();
  assert.equal(app._s.stage, "main");
  ctx.site.edit(A, { doc: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Nouveau texte." }] }] } });
  await app._refresh();
  const row = app.lastContext.todo.rows.find(candidate => candidate.entryId === A);
  assert.equal(row.state, "siteNewer");
  assert.equal(app.lastContext.footer.primary.disabled, false);
  await app._syncTodo();
  assert.match([...ctx.foundry.journals.values()].find(journal => journal.link?.atlasEntryId === A).pages[0].text.content, /Nouveau texte/);
  assert.equal(app.lastContext.footer.note, FR("sync.queue.summary").replace("{received}", "1").replace("{sent}", "0"));
  assert.equal(app.lastContext.todo.empty, true);
  assert.equal(ctx.foundry.deleteCalls.length, 0, "nothing is ever deleted by a sync");
});

test("the secrets switch before the first import changes only the setting; after it, it starts the bulk read", async () => {
  const first = await ctx.engine.setIncludeSecrets(true);
  assert.deepEqual(first, { ok: true, status: "OK", started: false });
  assert.equal(ctx.site.calls.includes("startJob"), false, "nothing was received yet: no job");
  assert.equal(ctx.foundry.settings.get(SETTINGS.includeSecrets), true);
  const plan = await ctx.engine.refresh();
  assert.equal(plan.firstImport.includeSecrets, true, "the summary reads with the new setting");
  await ctx.engine.setIncludeSecrets(false);
  await ctx.engine.startImport({});
  await ctx.engine.whenIdle();
  const again = await ctx.engine.setIncludeSecrets(true);
  assert.equal(again.ok, true);
  assert.equal(ctx.site.calls.filter(call => call === "startJob").length, 2, "once something was received it is a bulk read");
  await ctx.engine.whenIdle();
});

test("the report copied from the window is the engine's, with no article text", async () => {
  await ctx.engine.refresh();
  await ctx.engine.startImport({});
  await ctx.engine.whenIdle();
  const app = await opened();
  await app._section(null, { dataset: { section: "options" } });
  await app._copyReport();
  assert.equal(ctx.foundry.copied.length, 1);
  assert(!ctx.foundry.copied[0].includes("Althar"), "no title");
  assert.match(ctx.foundry.copied[0], /Monde Atlas|world/i);
  assert.equal(WORLD, "world-1");
});

// ── the notification ────────────────────────────────────────────────────────

test("the end-of-import notification is Foundry's own, permanent, with one « Ouvrir » button that reopens the window", async () => {
  const notifications = [], items = new Map();
  const add = (type, message, options) => { const notification = { id: notifications.length + 1, type, message, options, removed: false, remove() { this.removed = true; } }; notifications.push(notification); return notification; };
  const api = { info: (message, options) => add("info", message, options), error: (message, options) => add("error", message, options) };
  const doc = { querySelector: selector => items.get(selector.match(/data-id="(\d+)"/)[1]) ?? null,
    createElement: () => ({ listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; } }) };
  const opened = [];
  const done = { state: "done", worldName: "Althar", count: 480, done: 480, total: 480 };
  const waiting = showJobEnded(done, { open: () => opened.push("open"), notifications: api, doc, wait: async () => { items.set("1", { children: [], append(child) { this.children.push(child); } }); } });
  assert.equal(notifications[0].type, "info");
  assert.equal(notifications[0].message, FR("sync.job.done").replace("{name}", "Althar").replace("{count}", "480"));
  assert.equal(notifications[0].options.permanent, true);
  assert.equal(await waiting, true);
  const [button] = items.get("1").children;
  assert.equal(button.textContent, FR("sync.job.open"));
  button.listeners.click();
  assert.deepEqual(opened, ["open"]);
  assert.equal(notifications[0].removed, true, "the button dismisses it");
  const stopped = showJobEnded({ state: "stopped", worldName: "Althar", count: 0, done: 212, total: 480 }, { open() {}, notifications: api, doc, wait: async () => { items.set("2", { children: [], append(child) { this.children.push(child); } }); } });
  assert.equal(notifications[1].type, "error", "a failure is an error and says what was received");
  assert.equal(notifications[1].message, FR("sync.job.stopped").replace("{name}", "Althar").replace("{done}", "212").replace("{total}", "480"));
  assert.equal(await stopped, true);
  assert.equal(await showJobEnded(done, { notifications: api, doc, tries: 2, wait: async () => {} }), false, "a notification that is never drawn leaves the message alone");
});

// ── the startup wiring ──────────────────────────────────────────────────────

test("the wiring makes the engine once, follows the « À traiter » count, and tells the window's openness to the engine", async () => {
  globalThis.Hooks = { on() {} };
  resetSyncEngine();
  game.journal = { get: () => null, contents: [] };
  let changes = 0;
  const engine = configureAtlasSync({ onTodoChange: () => { changes++; } });
  assert.equal(typeof engine.subscribe, "function");
  setAtlasEngineProvider();
  assert.equal(atlasTodoCount(), 0);
  await engine.setTypeExcluded("Map", true);
  await engine.setTypeExcluded("Map", false);
  assert.equal(changes, 1, "Connections is redrawn when the count changes, not at every change of the engine");
  assert.equal(AtlasSyncApp.isOpen(), false);
});
