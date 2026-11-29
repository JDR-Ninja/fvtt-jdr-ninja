// The entry points outside the editor (lot M6): every hook is registered once; the character sheet's « ⋮ » menu, the journal's
// menu, the older kind of sheet's single « Atlas » button, the Journal directory's row and the right-click entries each exist
// only under the same conditions (a GM, Atlas on, an account connected), and each opens the sync window on the right row.
//   node --test tests/atlas-entry-sheets.test.mjs

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

class App { rendered = false; async render() { this.rendered = true; return this; } async close() { return this; } bringToFront() {} }
globalThis.foundry = { applications: { api: { ApplicationV2: App, HandlebarsApplicationMixin: base => base } }, data: { operators: {} },
  utils: { isNewerVersion: (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0 } };
globalThis.HTMLElement = class {};
const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
const hooks = new Map();
globalThis.Hooks = { on: (name, fn) => { hooks.set(name, [...(hooks.get(name) ?? []), fn]); } };

const entry = await import("../scripts/atlas/entry-points.js");
const integration = await import("../scripts/atlas/integration.js");
const actions = await import("../scripts/atlas/entry-actions.js");
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");

let settings, opened, notices, actors, journals, engine, opens;
const realOpen = AtlasSyncApp.open;

const flagsOf = flags => ({ flags, getFlag: (scope, key) => flags[scope]?.[key] });
function actor(id, { linked = false, type = "character" } = {}) {
  const flags = linked ? { "jdr-ninja": { atlasLink: { atlasCharacterId: `pc-${id}` } } } : {};
  const doc = { id, documentName: "Actor", name: id, type, ...flagsOf(flags) };
  actors.set(id, doc);
  return doc;
}
function journal(id, { linked = false, world = "world-1" } = {}) {
  const flags = linked ? { "jdr-ninja": { atlasArticle: { atlasEntryId: `entry-${id}`, atlasWorldId: world } } } : {};
  const doc = { id, documentName: "JournalEntry", name: id, ...flagsOf(flags) };
  journals.set(id, doc);
  return doc;
}
const li = id => Object.assign(new HTMLElement(), { dataset: { entryId: id } });
const labels = controls => controls.map(control => control.label);

beforeEach(() => {
  settings = new Map([["atlasEnabled", true], ["accountToken", "token"], ["accountOrigin", "https://www.jdr.ninja"], ["atlasWorldId", "world-1"]]);
  opened = []; notices = []; actors = new Map(); journals = new Map(); opens = [];
  globalThis.game = {
    user: { isGM: true }, modules: new Map(), system: { id: "dnd5e", version: "5.3.0" },
    settings: { get: (_module, key) => settings.get(key) },
    actors: { get: id => actors.get(id) }, journal: { get: id => journals.get(id), contents: [...journals.values()] },
    i18n: { localize: key => copy[key] ?? key, format: (key, values) => (copy[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name]) }
  };
  Object.defineProperty(game.journal, "contents", { get: () => [...journals.values()] });
  globalThis.ui = { notifications: { info: message => notices.push(["info", message]), warn: message => notices.push(["warn", message]) }, actors: { rendered: false }, journal: { rendered: false } };
  globalThis.window = { open: (...args) => opens.push(args) };
  AtlasSyncApp.open = options => { opened.push(options); return null; };
  engine = { calls: [], answers: {} };
  for (const name of ["markToSend", "linkJournal", "unlink", "loadFullManifest"]) {
    engine[name] = async (...args) => { engine.calls.push([name, ...args]); return engine.answers[name] ?? { ok: true, status: "OK" }; };
  }
  engine.view = () => ({ header: { worldSlug: "althar" } });
  engine.articleChoices = () => [{ id: "entry-j1", title: "La Cité", slug: "la-cite" }, { id: "entry-other", title: "Autre", slug: "autre" }];
  actions.useSyncEngine(() => engine);
  integration.useTodoCount(null);
});
afterEach(() => { AtlasSyncApp.open = realOpen; actions.useSyncEngine(null); });

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test("registering the entry points puts every hook on once, however many times it is called", () => {
  hooks.clear(); integration.resetAtlasIntegration(); entry.resetAtlasEntryPoints();
  entry.registerAtlasEntryPoints(); entry.registerAtlasEntryPoints();
  for (const name of ["getProseMirrorMenuDropDowns", "getHeaderControlsApplicationV2", "getActorSheetHeaderButtons", "renderActorDirectory",
    "renderJournalDirectory", "getActorContextOptions", "getJournalEntryContextOptions"]) {
    assert.equal(hooks.get(name)?.length, 1, name);
  }
});

// ── the newer kind of character sheet ────────────────────────────────────────────────────────

test("a character sheet's menu gets « Synchroniser avec Atlas », and « Ouvrir dans Atlas » only for a linked character", async () => {
  const plain = [];
  entry.headerControls({ document: actor("a") }, plain);
  assert.deepEqual(labels(plain), ["Synchroniser avec Atlas"]);
  const linked = [{ action: "configure", label: "Configure" }];
  entry.headerControls({ document: actor("b", { linked: true }) }, linked);
  assert.deepEqual(labels(linked), ["Configure", "Synchroniser avec Atlas", "Ouvrir dans Atlas"]);
  assert(linked.slice(1).every(control => control.icon && control.action && typeof control.onClick === "function"));
  // « Synchroniser avec Atlas » opens the window on that character's row, and never pushes.
  await linked[1].onClick();
  assert.deepEqual(opened, [{ section: "characters", actorId: "b" }]);
  // Foundry builds the menu at each opening, and the hook may run again over the same list: no duplicate.
  entry.headerControls({ document: actor("b", { linked: true }) }, linked);
  assert.equal(linked.length, 3);
});

test("« Ouvrir dans Atlas » on a linked character opens the address the lookup gives, the workshop first", async () => {
  const pc = actor("c", { linked: true }), requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push([url, options]);
    return new Response(JSON.stringify({ contractVersion: 2, status: "OK", items: [{ id: "pc-c", name: "Aldric", campaignId: "k", campaignName: "K",
      publicUrl: "https://www.jdr.ninja/atlas/campagne/w/k/personnage/aldric", workshopUrl: "https://www.jdr.ninja/atlas/atelier/monde/w/campagne/k/personnage/pc-c" }] }), { status: 200 });
  };
  await actions.openActorInAtlas(pc);
  assert.equal(requests.length, 1);
  assert.deepEqual(opens, [["https://www.jdr.ninja/atlas/atelier/monde/w/campagne/k/personnage/pc-c", "_blank", "noopener,noreferrer"]]);
  // A lookup that no longer knows the character says so, and opens nothing.
  opens.length = 0;
  globalThis.fetch = async () => new Response(JSON.stringify({ contractVersion: 2, status: "OK", items: [] }), { status: 200 });
  await actions.openActorInAtlas(pc);
  assert.equal(opens.length, 0);
  assert.deepEqual(notices.at(-1), ["warn", copy["JDRNINJA.atlas.target.missing"]]);
});

test("the character entries need a GM, Atlas on, an account and a character the system syncs", () => {
  const sheet = () => { const controls = []; entry.headerControls({ document: actor("d") }, controls); return controls.length; };
  assert.equal(sheet(), 1);
  const cases = [
    ["a player", () => { game.user.isGM = false; }], ["Atlas off", () => settings.set("atlasEnabled", false)],
    ["no account", () => settings.set("accountToken", "")], ["the old module", () => { game.modules = new Map([["jdr-ninja-atlas-sync", { active: true }]]); }],
    ["another system", () => { game.system = { id: "swade", version: "1.0.0" }; }]
  ];
  for (const [name, change] of cases) {
    change();
    assert.equal(sheet(), 0, name);
    game.user.isGM = true; settings.set("atlasEnabled", true); settings.set("accountToken", "token"); game.modules = new Map(); game.system = { id: "dnd5e", version: "5.3.0" };
  }
  const npc = []; entry.headerControls({ document: actor("e", { type: "npc" }) }, npc);
  assert.equal(npc.length, 0, "an NPC is not a character the sync knows");
  const other = []; entry.headerControls({ document: { documentName: "Item", id: "i" } }, other);
  assert.equal(other.length, 0);
});

// ── the older kind of sheet ──────────────────────────────────────────────────────────────────

test("the older kind of sheet (pf2e, sf2e, fallout) gets one labelled « Atlas » button that opens the window on that character's row", async () => {
  game.system = { id: "pf2e", version: "8.7.2" };
  const buttons = [{ label: "Sheet", class: "configure-sheet" }];
  entry.legacyActorButton({ actor: actor("f", { linked: true }) }, buttons);
  assert.equal(buttons.length, 2, "one button, not two, even for a linked character");
  assert.deepEqual([buttons[0].label, buttons[0].class, buttons[0].icon], ["Atlas", "jdr-ninja-atlas-sheet", "fa-solid fa-globe"]);
  buttons[0].onclick(); await settle();
  assert.deepEqual(opened, [{ section: "characters", actorId: "f" }]);
  entry.legacyActorButton({ actor: actor("f", { linked: true }) }, buttons);
  assert.equal(buttons.length, 2, "never twice");
  // The same conditions as the menu entries.
  game.system = { id: "fallout", version: "11.17.1" };
  const robot = actor("g", { type: "robot" }), none = [];
  entry.legacyActorButton({ actor: robot }, none);
  assert.equal(none.length, 1, "a Fallout robot is a character that syncs");
  for (const change of [() => { game.user.isGM = false; }, () => settings.set("atlasEnabled", false), () => settings.set("accountToken", "")]) {
    change();
    const gone = []; entry.legacyActorButton({ actor: robot }, gone);
    assert.equal(gone.length, 0);
    game.user.isGM = true; settings.set("atlasEnabled", true); settings.set("accountToken", "token");
  }
});

// ── the journal's menu ───────────────────────────────────────────────────────────────────────

test("a journal linked to an article gets sync, open and unlink; one that is not gets send and link", async () => {
  const linkedControls = [{ action: "configure", label: "Configurer l'entrée" }];
  entry.headerControls({ document: journal("j1", { linked: true }) }, linkedControls);
  assert.deepEqual(labels(linkedControls), ["Configurer l'entrée", "Synchroniser avec Atlas", "Ouvrir dans Atlas", "Retirer le lien"]);
  const freeControls = [];
  entry.headerControls({ document: journal("j2") }, freeControls);
  assert.deepEqual(labels(freeControls), ["Envoyer vers Atlas", "Lier à un article existant"]);
  // A journal linked to another Atlas world counts as not linked in this one.
  const foreign = []; entry.headerControls({ document: journal("j3", { linked: true, world: "world-2" }) }, foreign);
  assert.deepEqual(labels(foreign), ["Envoyer vers Atlas", "Lier à un article existant"]);

  await linkedControls[1].onClick();
  assert.deepEqual(opened, [{ section: "todo", journalId: "j1" }], "it opens the window on that journal's row and syncs nothing");
  assert.deepEqual(engine.calls, []);
  await linkedControls[3].onClick();
  assert.deepEqual(engine.calls, [["unlink", "j1"]]);
  assert.deepEqual(notices.at(-1), ["info", copy["JDRNINJA.sync.result.unlinked"]]);
  await freeControls[0].onClick();
  assert.deepEqual(engine.calls.at(-1), ["markToSend", "j2"]);
  assert.deepEqual(notices.at(-1), ["info", copy["JDRNINJA.sync.notify.markedToSend"]]);
  const none = []; game.user.isGM = false; entry.headerControls({ document: journal("j4") }, none);
  assert.equal(none.length, 0);
});

test("« Envoyer vers Atlas » before the first import says so in the engine's words, and nothing is ticked", async () => {
  engine.answers.markToSend = { ok: false, status: "FIRST_SYNC_REQUIRED" };
  await actions.sendJournal(journal("j5"));
  assert.deepEqual(notices.at(-1), ["warn", copy["JDRNINJA.sync.refusal.firstSyncRequired"]]);
});

test("« Ouvrir dans Atlas » on a journal opens the article's address from the slugs the engine read, else the window on its row", async () => {
  await actions.openJournalInAtlas(journal("j1", { linked: true }));
  assert.deepEqual(opens, [["https://www.jdr.ninja/atlas/monde/althar/la-cite", "_blank", "noopener,noreferrer"]]);
  opens.length = 0;
  engine.articleChoices = () => [];
  await actions.openJournalInAtlas(journal("j1", { linked: true }));
  assert.equal(opens.length, 0);
  assert.deepEqual(opened, [{ section: "todo", journalId: "j1" }]);
});

test("« Lier à un article existant » asks the world's articles, links the one chosen, and opens the window on that row", async () => {
  const target = journal("j6");
  journal("j7", { linked: true }); // entry-j7 is taken by another journal; entry-j1 and entry-other are free
  let dialog = null;
  globalThis.foundry.applications.api.DialogV2 = { prompt: async options => { dialog = options; return "entry-other"; } };
  await actions.linkJournalToArticle(target);
  assert.equal(engine.calls[0][0], "loadFullManifest");
  assert.equal(dialog.window.title, copy["JDRNINJA.menu.linkToArticle"]);
  assert(dialog.content.includes(`<label>${copy["JDRNINJA.sync.link.article"]}</label>`), "the picker's label is the singular");
  assert.match(dialog.content, /<option value="entry-j1">La Cité<\/option><option value="entry-other">Autre<\/option>/);
  assert.deepEqual(engine.calls[1], ["linkJournal", "j6", "entry-other"]);
  assert.deepEqual(opened, [{ section: "todo", journalId: "j6", entryId: "entry-other" }]);
  // Cancelling the dialog links nothing.
  engine.calls.length = 0; opened.length = 0;
  globalThis.foundry.applications.api.DialogV2 = { prompt: async () => null };
  await actions.linkJournalToArticle(target);
  assert.deepEqual(engine.calls.map(call => call[0]), ["loadFullManifest"]);
  assert.equal(opened.length, 0);
  // A world with no article left to link says so, and offers no empty list.
  const told = notices.length;
  const choices = engine.articleChoices;
  engine.articleChoices = () => [];
  await actions.linkJournalToArticle(target);
  assert.deepEqual(notices.at(-1), ["info", copy["JDRNINJA.sync.link.noArticle"]]);
  assert.equal(notices.length, told + 1);
  engine.articleChoices = choices;
  // A manifest that cannot be read says why.
  engine.answers.loadFullManifest = { ok: false, status: "NETWORK_ERROR" };
  await actions.linkJournalToArticle(target);
  assert.equal(notices.at(-1)[0], "warn");
});

// ── the sidebar ──────────────────────────────────────────────────────────────────────────────

class FakeNode {
  constructor(tag = "div", className = "") { Object.assign(this, { tagName: tag, className, children: [], parentElement: null, textContent: "", attributes: new Map(), listeners: new Map() }); }
  get classList() { return { contains: name => this.className.split(/\s+/).includes(name) }; }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.classList.contains(selector.slice(1)) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
  prepend(...nodes) { for (const node of nodes) node.remove(); for (const node of nodes) node.parentElement = this; this.children.unshift(...nodes); }
  remove() { if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
}
function sidebar() {
  const root = new FakeNode("section", "directory"), actionsBar = new FakeNode("div", "header-actions");
  root.append(actionsBar); actionsBar.append(new FakeNode("button", "create-entry"), new FakeNode("button", "create-folder"));
  return { root, actionsBar, html: [root] };
}

test("the Journal directory gets the thin row with one Atlas button, opening on « À traiter », with the count of what waits", async () => {
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  const view = sidebar();
  integration.renderAtlasJournalButton(null, view.html);
  const row = view.actionsBar.children.at(-1);
  assert.equal(row.className, "jn-directory-actions");
  assert.equal(row.attributes.get("data-label"), "JDR Ninja");
  const [button] = row.children;
  assert.equal(button.children.length, 1, "no count while nothing waits");
  assert.equal(button.attributes.get("data-tooltip"), copy["JDRNINJA.atlas.app.title"]);
  integration.useTodoCount(() => 7);
  integration.renderAtlasJournalButton(null, view.html); integration.renderAtlasJournalButton(null, view.html);
  assert.equal(view.actionsBar.children.filter(child => child.className === "jn-directory-actions").length, 1);
  const withCount = view.actionsBar.children.at(-1).children[0];
  assert.equal(withCount.children[1].textContent, "7");
  assert.equal(withCount.attributes.get("aria-label"), `${copy["JDRNINJA.atlas.app.title"]} (7)`);
  await withCount.listeners.get("click")();
  assert.deepEqual(opened, [{ section: "todo" }]);
  // Absent, not disabled, when Atlas cannot be used; and the row goes with its last button.
  settings.set("atlasEnabled", false);
  integration.renderAtlasJournalButton(null, view.html);
  assert.deepEqual(view.actionsBar.children.map(child => child.className), ["create-entry", "create-folder"]);
});

test("the Journal directory's right-click menu offers send and link, or sync, open and unlink, for a GM who can sync", async () => {
  const items = [];
  integration.atlasJournalContextOptions(null, items);
  const visible = id => items.filter(item => item.visible(li(id))).map(item => game.i18n.localize(item.label));
  journal("free"); journal("tied", { linked: true });
  assert.deepEqual(visible("free"), ["Envoyer vers Atlas", "Lier à un article existant"]);
  assert.deepEqual(visible("tied"), ["Synchroniser avec Atlas", "Ouvrir dans Atlas", "Retirer le lien"]);
  items.find(item => item.label === "JDRNINJA.menu.sendToAtlas").onClick(null, li("free"));
  await settle();
  assert.deepEqual(engine.calls.at(-1), ["markToSend", "free"]);
  for (const change of [() => { game.user.isGM = false; }, () => settings.set("atlasEnabled", false), () => settings.set("accountToken", "")]) {
    change();
    assert.deepEqual(visible("free"), []);
    assert.deepEqual(visible("tied"), []);
    game.user.isGM = true; settings.set("atlasEnabled", true); settings.set("accountToken", "token");
  }
});

test("the Actors directory's menu adds « Ouvrir dans Atlas » for a linked character, and a character managed on the site opens the window", async () => {
  const items = [];
  integration.atlasContextOptions(null, items);
  const [sync, open] = items;
  actor("free"); actor("tied", { linked: true });
  assert.equal(sync.visible(li("free")), true);
  assert.equal(open.visible(li("free")), false);
  assert.equal(open.visible(li("tied")), true);
  // The site refuses a push of a character it manages: the entry hands over to the window, which asks for the take-over.
  globalThis.fetch = async () => new Response(JSON.stringify({ contractVersion: 2, status: "CHARACTER_MANAGED_ON_SITE" }), { status: 409 });
  await sync.onClick(null, li("tied"));
  assert.deepEqual(opened, [{ section: "characters", actorId: "tied" }]);
  assert.deepEqual(notices.filter(([kind]) => kind === "warn"), [], "no second message: the window says it");
});
