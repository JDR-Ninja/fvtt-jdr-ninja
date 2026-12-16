// « Fiche modifiée »: a linked character managed by Foundry whose sheet changed since its last push is a row of « À traiter »,
// ticked, « Envoyer », and « Synchroniser » sends it through the quick lane's pace. The fingerprint of the sheet is kept on the
// actor's link at each successful push or creation; a 0.6.0 link has none and is not listed until its next push.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createEnv, fakeEngine, addActor, articleRow, FR } from "./atlas-window-fixture.mjs";

createEnv();
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { setAtlasEngineProvider } = await import("../scripts/atlas/window/engine.js");
const { cancelAtlasRequests } = await import("../scripts/atlas/api.js");
const { getLink } = await import("../scripts/atlas/flags.js");
const { sheetFingerprint } = await import("../scripts/atlas/converter.js");
const { createSheetWatch, sheetWatch, useSheetWatch, registerSheetHooks, sheetHasChanged } = await import("../scripts/atlas/sheet-watch.js");
const { atlasTodoCount } = await import("../scripts/atlas/window/wiring.js");

const originalFetch = globalThis.fetch;
let env, engine, apps, requests, site;
const json = (data, status = 200) => new Response(JSON.stringify({ contractVersion: 2, ...data }), { status });
const escape = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/=/g, "&#x3D;");
const flat = html => html.replace(/\s+/g, " ");
const has = (html, text) => flat(html).includes(escape(text));

function installSite() {
  site = { targets: new Map(), push: () => json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" }) };
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method ?? (options.body ? "POST" : "GET");
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, method, body, at: Date.now() });
    if (url.endsWith("/campaigns")) return json({ status: "OK", items: [{ id: "campaign", name: "Les Cendres", characterCount: 3 }] });
    if (url.endsWith("/characters/lookup")) return json({ status: "OK", items: body.ids.map(id => site.targets.get(id)).filter(Boolean) });
    if (/\/characters\/atlas-/.test(url)) return site.push(body, url);
    return json({ status: "OK" });
  };
}
const target = (id, extra = {}) => ({ id: `atlas-${id}`, name: `Atlas ${id}`, campaignId: "campaign", campaignName: "Les Cendres",
  publicUrl: `https://www.jdr.ninja/atlas/campagne/w/c/personnage/${id}`, workshopUrl: `https://www.jdr.ninja/atlas/atelier/${id}`, managedBy: "foundry", ...extra });

beforeEach(() => {
  env = createEnv(); engine = fakeEngine(); apps = []; requests = [];
  setAtlasEngineProvider(() => engine);
  useSheetWatch(null);
  AtlasSyncApp.instance = null;
  installSite();
});
afterEach(async () => {
  for (const app of apps) await app.close();
  setAtlasEngineProvider(); cancelAtlasRequests(); globalThis.fetch = originalFetch; useSheetWatch(null);
});

/** A linked character whose last push sent its sheet as it is now (`hash: false` is a link written by module 0.6.0, with none). */
function pushedActor(id, { name, hash = true, managed = false } = {}) {
  const actor = addActor(env, id, { name: name ?? `Perso ${id}`, syncedAtUtc: "2026-11-01T10:00:00Z" });
  if (hash) getLink(actor).sheetHash = sheetFingerprint(actor);
  site.targets.set(`atlas-${id}`, target(id, managed ? { managedBy: "site" } : {}));
  return actor;
}
const edit = actor => { actor.system = { ...actor.system, attributes: { hp: { value: 4, max: 9 } } }; };

async function opened() {
  const app = new AtlasSyncApp();
  apps.push(app);
  await app.render();
  await app.load();
  return app;
}
const rowIds = app => app.lastContext.todo.rows.map(row => row.id);

test("a sheet that is the one last sent is not listed, and a sheet that changed is, in « À traiter » as « Fiche modifiée »", async () => {
  const same = pushedActor("same");
  const changed = pushedActor("changed", { name: "Maëlle la Rousse" });
  edit(changed);
  assert.equal(sheetHasChanged(same), false);
  assert.equal(sheetHasChanged(changed), true);
  const app = await opened();
  assert.deepEqual(rowIds(app), ["character:changed"]);
  const row = app.lastContext.todo.rows[0];
  assert.equal(row.ticked, true);
  assert.deepEqual(row.actions.map(action => [action.value, action.selected]), [["send", true], ["ignore", false]]);
  assert.equal(row.pill.label, FR("sync.state.sheetChanged"));
  assert.equal(row.pill.level, "success");
  assert(has(app.html, "Maëlle la Rousse") && has(app.html, FR("sync.state.sheetChanged")));
  assert(/data-row-id="character:changed"/.test(app.html));
  assert.equal(app.lastContext.footer.note, FR("sync.footer.summary").replace("{receive}", "0").replace("{send}", "1").replace("{choose}", "0"));
  assert.equal(app.lastContext.footer.primary.disabled, false);
  assert.equal(app.lastContext.rail.find(item => item.section === "todo").count, 1, "the rail counts it");
});

test("the Characters list reads « Fiche modifiée » on that character too, and « À jour » ones keep their word", async () => {
  const changed = pushedActor("changed");
  pushedActor("same");
  edit(changed);
  const app = await opened();
  await app._section(null, { dataset: { section: "characters" } });
  const rows = Object.fromEntries(app.lastContext.characters.rows.map(row => [row.actorId, row.stateKey]));
  assert.deepEqual(rows, { changed: "sheetChanged", same: "synced" });
});

test("before the first import a changed sheet still reads « Fiche modifiée » in « Personnages », and « À traiter » (the import screen) counts nothing", async () => {
  const changed = pushedActor("changed");
  edit(changed);
  engine.state.plan = { ok: true, status: "OK", mode: "firstImport" };
  const app = await opened();
  assert.equal(app._s.gate, "import");
  assert.equal(app.lastContext.rail.find(item => item.section === "todo").count, "");
  assert(app.html.includes('data-state="import"') && !/data-row-id="character:changed"/.test(app.html));
  await app._section(null, { dataset: { section: "characters" } });
  assert.deepEqual(Object.fromEntries(app.lastContext.characters.rows.map(row => [row.actorId, row.stateKey])), { changed: "sheetChanged" });
});

test("a link written by module 0.6.0 has no fingerprint: its character is not listed, even with a different sheet, until its next push", async () => {
  const old = pushedActor("old", { hash: false });
  edit(old);
  assert.equal(sheetHasChanged(old), false);
  const app = await opened();
  assert.deepEqual(rowIds(app), []);
  assert.equal(atlasTodoCount(), 0);
  // The next push sends the sheet and keeps its fingerprint: from then on a change is seen.
  const result = await (await import("../scripts/atlas/sync.js")).pushActor(old);
  assert.equal(result.ok, true, result.status);
  assert.equal(getLink(old).sheetHash, sheetFingerprint(old));
  assert.equal(sheetHasChanged(old), false);
  old.system = { attributes: { hp: { value: 1, max: 12 } } };
  assert.equal(sheetHasChanged(old), true);
});

test("a character managed on the site is never listed, whatever its sheet", async () => {
  const managed = pushedActor("managed", { managed: true });
  edit(managed);
  const app = await opened();
  assert.deepEqual(rowIds(app), []);
  assert.equal(sheetWatch().count(), 0);
  assert.equal(atlasTodoCount(), 0);
  // Before the lookup was read the watch cannot know: it lists the character, and the window's own roster leaves it out.
  const unknown = createSheetWatch();
  unknown.recompute();
  assert.equal(unknown.count(), 1);
  unknown.setManaged(["ATLAS-managed"]);
  assert.equal(unknown.count(), 0, "the lookup's ids are compared whatever their case");
});

test("« Synchroniser » sends the ticked sheets through the quick lane's pace with the articles, and a sent character is not listed again", async () => {
  engine.state.rows = [articleRow({ entryId: "site", title: "Guilde des Lames", state: "siteNewer", action: "receive", actions: ["receive", "ignore"] })];
  const one = pushedActor("one", { name: "Aldric" }), two = pushedActor("two", { name: "Brenna" }), skipped = pushedActor("skipped", { name: "Corin" });
  for (const actor of [one, two, skipped]) edit(actor);
  const app = await opened();
  assert.deepEqual(rowIds(app).sort(), ["article:site", "character:one", "character:skipped", "character:two"]);
  assert.equal(app.lastContext.footer.note, FR("sync.footer.summary").replace("{receive}", "1").replace("{send}", "3").replace("{choose}", "0"));
  await app._onChange({ target: { dataset: { control: "tick", id: "character:skipped" }, type: "checkbox", checked: false } });
  requests.length = 0;
  await app._syncTodo();
  const pushes = requests.filter(request => /\/characters\/atlas-/.test(request.url));
  assert.deepEqual(pushes.map(request => request.url.split("/").pop()).sort(), ["atlas-one", "atlas-two"], "the unticked one is not sent");
  assert(engine.calls.some(call => call[0] === "sync" && call[1].length === 1 && call[1][0][0] === "article:site"), "the engine only gets the article rows");
  assert.equal(getLink(one).sheetHash, sheetFingerprint(one));
  assert.deepEqual(rowIds(app), ["character:skipped"], "sent: gone; unticked: still waiting");
  assert.equal(app._runNote.text, FR("sync.queue.summary").replace("{received}", "1").replace("{sent}", "2"));
  assert.equal(atlasTodoCount(), 1, "Connections counts what still waits: the one left");
});

test("a character the site refuses keeps its row with the word « Refusé » and the reason, and its fingerprint stays", async () => {
  const actor = pushedActor("refused", { name: "Aldric" });
  const before = getLink(actor).sheetHash;
  edit(actor);
  site.push = () => json({ status: "VALIDATION_FAILED", errors: [{ code: "REQUIRED", path: "name" }] }, 422);
  const app = await opened();
  await app._syncTodo();
  assert.equal(getLink(actor).sheetHash, before, "nothing was sent: the change is still to send");
  assert.deepEqual(rowIds(app), ["character:refused"]);
  const row = app.lastContext.todo.rows[0];
  assert.equal(row.pill.label, FR("sync.result.refused"));
  assert(row.notices.some(notice => notice.level === "error" && notice.text.length > 0));
  assert.equal(app._runNote.text, FR("sync.queue.refused").replace("{refused}", "1").replace("{total}", "1"));
});

test("the pace of the quick lane holds: a ticket is waited out and a rate limit asked again, before the fingerprint is kept", async () => {
  const one = pushedActor("one", { name: "Aldric" }), two = pushedActor("two", { name: "Brenna" });
  edit(one); edit(two);
  const before = getLink(one).sheetHash;
  const tickets = new Map([["t1", () => json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" })]]);
  let calls = 0;
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (url.includes("/sync/tickets/")) { requests.push({ url, method: "GET", body: null, at: Date.now() }); return tickets.get(url.split("/").pop())(); }
    return inner(url, options);
  };
  site.push = (_body, url) => {
    if (url.endsWith("atlas-one")) return json({ status: "QUEUED", ticket: "t1", pollAfterMs: 1 }, 202);
    return ++calls === 1 ? json({ status: "TOO_MANY_REQUESTS", retryAfterMs: 20 }, 429) : json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" });
  };
  const app = await opened();
  requests.length = 0;
  await app._syncTodo();
  const order = requests.map(request => request.url.split("/").pop());
  assert(order.indexOf("t1") > order.indexOf("atlas-one"), "the ticket is polled after the push");
  assert(order.indexOf("t1") < order.indexOf("atlas-two"), "and waited out before the next character leaves");
  assert.equal(calls, 2, "a rate limit is asked again");
  assert.notEqual(getLink(one).sheetHash, before);
  assert.equal(getLink(two).sheetHash, sheetFingerprint(two));
  assert.deepEqual(rowIds(app), []);
  assert.equal(app._run, null);
});

test("a creation keeps the fingerprint too, so a character just created from Foundry is not « Fiche modifiée »", async () => {
  const actor = addActor(env, "fresh", { linked: false });
  const { createActor } = await import("../scripts/atlas/sync.js");
  globalThis.fetch = async (url, options = {}) => {
    if (/\/campaigns\/campaign\/characters$/.test(url)) return json({ status: "OK", id: "created-1", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" });
    return json({ status: "OK" });
  };
  const result = await createActor(actor, "campaign", false);
  assert.equal(result.ok, true);
  assert.equal(getLink(actor).sheetHash, sheetFingerprint(actor));
  assert.equal(sheetHasChanged(actor), false);
});

test("linking a character gives it no baseline: nothing to send until its first push", async () => {
  const actor = pushedActor("relinked");
  edit(actor);
  const { setLink } = await import("../scripts/atlas/flags.js");
  await setLink(actor, "atlas-other");
  assert.equal(getLink(actor).sheetHash, null);
  assert.equal(sheetHasChanged(actor), false);
});

test("Connections counts the characters with a changed sheet with the articles, and tells when that number moves", async () => {
  engine.state.rows = [articleRow({ entryId: "site", title: "Guilde des Lames", state: "siteNewer", action: "receive", actions: ["receive", "ignore"] })];
  const actor = pushedActor("one");
  const { configureAtlasSync } = await import("../scripts/atlas/window/wiring.js");
  globalThis.Hooks = { on() {} };
  const { resetSyncEngine } = await import("../scripts/atlas/sync/index.js");
  resetSyncEngine();
  game.journal = { get: () => null, contents: [] };
  let moves = 0;
  configureAtlasSync({ onTodoChange: () => { moves++; } });
  setAtlasEngineProvider(() => engine);
  assert.equal(atlasTodoCount(), 1, "the article only");
  edit(actor);
  sheetWatch().recompute();
  assert.equal(atlasTodoCount(), 2);
  assert(moves >= 1, "Connections is told");
  resetSyncEngine();
});

// ── the watch itself ────────────────────────────────────────────────────────

test("a burst of edits of one actor is read once, after a pause; a deleted actor leaves the list", () => {
  const actor = pushedActor("burst");
  const timers = [];
  let reads = 0;
  const watch = createSheetWatch({ changed: a => { reads++; return sheetHasChanged(a); }, setTimer: fn => timers.push(fn) && timers.length, clearTimer: id => { timers[id - 1] = null; } });
  let told = 0;
  watch.subscribe(() => told++);
  watch.recompute();
  assert.equal(reads, 1);
  edit(actor);
  watch.touch(actor.id); watch.touch(actor.id); watch.touch(actor.id);
  assert.equal(reads, 1, "nothing is read while edits keep coming");
  timers.filter(Boolean).at(-1)();
  assert.equal(reads, 2, "one read for the three touches");
  assert.deepEqual(watch.ids(), [actor.id]);
  assert.equal(told, 1);
  env.actors.delete(actor.id);
  watch.touch(actor.id);
  timers.filter(Boolean).at(-1)();
  assert.deepEqual(watch.ids(), []);
  assert.equal(told, 2);
});

test("the document hooks touch the actor of a changed actor or item, for a GM only", () => {
  const actor = pushedActor("hooked");
  const handlers = new Map();
  globalThis.Hooks = { on: (name, fn) => handlers.set(name, fn) };
  const touched = [];
  const names = registerSheetHooks({ touch: id => touched.push(id) });
  assert(["updateActor", "createItem", "updateItem", "deleteItem", "deleteActor"].every(name => names.includes(name)));
  const asActor = { documentName: "Actor", id: actor.id };
  handlers.get("updateActor")(asActor);
  handlers.get("updateItem")({ documentName: "Item", parent: asActor });
  handlers.get("createActiveEffect")({ documentName: "ActiveEffect", parent: { documentName: "Item", parent: asActor } });
  handlers.get("updateItem")({ documentName: "Item", parent: null });
  assert.deepEqual(touched, [actor.id, actor.id, actor.id]);
  game.user.isGM = false;
  handlers.get("updateActor")(asActor);
  assert.equal(touched.length, 3, "a player's session reads nothing");
  game.user.isGM = true;
});

test("the window reads the sheets when it loads and on a document change, never at a redraw", async () => {
  const actor = pushedActor("lazy");
  let reads = 0;
  const watch = createSheetWatch({ changed: a => { reads++; return sheetHasChanged(a); } });
  useSheetWatch(watch);
  const app = await opened();
  const afterLoad = reads;
  assert(afterLoad >= 1);
  for (let i = 0; i < 5; i++) await app.render();
  assert.equal(reads, afterLoad, "redraws read nothing");
  edit(actor);
  watch.touch(actor.id);
  watch.flush();
  await app.render();
  assert.equal(reads, afterLoad + 1);
  assert.deepEqual(rowIds(app), ["character:lazy"]);
});
