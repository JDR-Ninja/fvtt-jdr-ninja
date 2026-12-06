// The editor's « Atlas » menu (lot M6): the entry is there only for a GM who can sync, each insert entry puts in the document
// exactly what the converter writes for a new block of that kind (read back as that block), and « Ajouter une ligne à la fiche »
// appends a row to the fact box the caret is in and does nothing elsewhere. Plain Node, a fake editor state.
//   node --test tests/atlas-entry-editor.test.mjs

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseTree } from "./article-dom.mjs";

class App { rendered = false; async render() { return this; } async close() { return this; } }
globalThis.foundry = { applications: { api: { ApplicationV2: App, HandlebarsApplicationMixin: base => base } }, data: { operators: {} },
  utils: { isNewerVersion: (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0 } };
globalThis.HTMLElement = class {};
const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
const { editorMenu, addFactBoxRow, newBlockHtml } = await import("../scripts/atlas/entry-points.js");
const { pageHtmlToAtlas } = await import("../scripts/atlas/lore/index.js");

let settings;
beforeEach(() => {
  settings = new Map([["atlasEnabled", true], ["accountToken", "token"], ["accountOrigin", "https://www.jdr.ninja"], ["atlasWorldId", "world-1"]]);
  globalThis.game = {
    user: { isGM: true }, modules: new Map(), system: { id: "dnd5e", version: "5.3.0" },
    settings: { get: (_module, key) => settings.get(key) },
    i18n: { localize: key => copy[key] ?? key }
  };
});

const read = html => pageHtmlToAtlas(html, { parseHtml: parseTree, includeSecrets: true });
const menusOf = () => { const menus = { format: { entries: [] } }; editorMenu({}, menus); return menus; };

// ── a fake document: just what the commands read ─────────────────────────────────────────────

const type = name => ({ name });
const node = (name, { classes = "", children = [] } = {}) => ({
  type: type(name), attrs: { classes }, children,
  nodeSize: 2 + children.reduce((sum, child) => sum + child.nodeSize, 0),
  forEach(fn) { let offset = 0; for (const child of children) { fn(child, offset); offset += child.nodeSize; } }
});
const row = () => [node("dt", { children: [node("paragraph")] }), node("dd", { children: [node("paragraph")] })];

/** A caret `depth` levels down in `ancestors` (the outermost first); `start(depth)` is where that ancestor's content begins. */
function stateIn(ancestors, starts) {
  const inserted = [];
  const $from = {
    depth: ancestors.length - 1, pos: 5,
    node: depth => ancestors[depth], start: depth => starts[depth],
    after: depth => 100 + depth
  };
  const state = { selection: { $from }, tr: { insert: (position, content) => { inserted.push({ position, content }); return { position, content }; } } };
  return { state, inserted };
}
globalThis.foundry.prosemirror = { dom: { parseString: html => ({ content: html, firstChild: { content: html.replace(/^<dl>|<\/dl>$/g, "") } }) } };

// ── the menu ─────────────────────────────────────────────────────────────────────────────────

test("the editor gets a dedicated « Atlas » menu with the four inserts and the fact-box row, in the mock's French", () => {
  const { atlas } = menusOf();
  assert.equal(atlas.title, copy["JDRNINJA.editor.menu.atlas"]);
  assert.equal(atlas.cssClass, "jn-atlas");
  assert.deepEqual(atlas.entries.map(entry => [entry.action, entry.title]), [
    ["jn-atlas-callout", "Encadré"], ["jn-atlas-box", "Encart"], ["jn-atlas-factbox", "Fiche"],
    ["jn-atlas-columns", "Deux colonnes"], ["jn-atlas-factbox-row", "Ajouter une ligne à la fiche"]]);
  assert(atlas.entries.every(entry => typeof entry.cmd === "function"));
});

test("the menu exists only for a GM, while Atlas is on and an account is connected", () => {
  assert(menusOf().atlas);
  for (const change of [() => { game.user.isGM = false; }, () => settings.set("atlasEnabled", false), () => settings.set("accountToken", ""),
    () => { game.modules = new Map([["jdr-ninja-atlas-sync", { active: true }]]); }, () => { game.system = { id: "swade", version: "1.0.0" }; }]) {
    change();
    assert.equal(menusOf().atlas, undefined);
    game.user.isGM = true; settings.set("atlasEnabled", true); settings.set("accountToken", "token"); game.modules = new Map(); game.system = { id: "dnd5e", version: "5.3.0" };
  }
});

// ── what the inserts write ───────────────────────────────────────────────────────────────────

test("each insert is the HTML the converter writes for a new block, and the converter reads it back as that block", () => {
  const kinds = { callout: "callout", box: "atlasBox", columns: "atlasRow" };
  for (const [kind, expected] of Object.entries(kinds)) {
    const result = read(newBlockHtml(kind));
    assert.equal(result.refusal, null, kind);
    assert.deepEqual(result.doc.content.map(block => block.type), [expected], kind);
    // Nothing stays that the converter would not write: the page it makes from that block is the same text.
    assert.equal(newBlockHtml(kind), newBlockHtml(kind));
  }
  assert.match(newBlockHtml("callout"), /^<aside class="atlas-callout" data-atlas-variant="info"><p class="atlas-callout-title"><\/p><p><\/p><\/aside>$/);
  assert.match(newBlockHtml("box"), /^<aside class="atlas-box" data-atlas-kind="aside" data-atlas-frame="card" data-atlas-tone="neutral">/);
  const columns = read(newBlockHtml("columns")).doc.content[0];
  assert.deepEqual(columns.content.map(column => column.attrs.span), [6, 6]);
  assert(columns.content.every(column => column.content[0].type === "paragraph"), "each column holds a paragraph to type in");
});

test("a new fact box asks for a row before it can be sent, and then reads as a fact box with its row", () => {
  const html = newBlockHtml("factBox");
  assert.match(html, /^<aside class="atlas-factbox" data-atlas-variant="neutral"><p class="atlas-factbox-title"><\/p>(<p class="atlas-factbox-subtitle">)?.*<dl><dt><p><\/p><\/dt><dd><p><\/p><\/dd><\/dl><\/aside>$/);
  assert.equal(read(html).refusal?.code, "factBoxEmpty", "the GM fills a row first; the title may stay empty, as on the site");
  const untitled = read(html.replace("<dt><p></p></dt><dd><p></p></dd>", "<dt><p>Âge</p></dt><dd><p>34</p></dd>"));
  assert.equal(untitled.refusal, null);
  assert.deepEqual(untitled.doc.content[0].content[0], { type: "atlasFactBoxTitle" }, "no title is invented");
  const typed = html.replace('<p class="atlas-factbox-title"></p>', '<p class="atlas-factbox-title">Aldric</p>').replace("<dt><p></p></dt><dd><p></p></dd>", "<dt><p>Âge</p></dt><dd><p>34</p></dd>");
  const result = read(typed);
  assert.equal(result.refusal, null);
  assert.equal(result.doc.content[0].type, "atlasFactBox");
});

test("an insert command puts the block after the top-level block the caret is in", () => {
  const { atlas } = menusOf();
  for (const [index, kind] of ["callout", "box", "factBox", "columns"].entries()) {
    const { state, inserted } = stateIn([node("doc"), node("paragraph")], [0, 1]);
    assert.equal(atlas.entries[index].cmd(state, change => change), true);
    assert.deepEqual(inserted.map(item => [item.position, item.content]), [[101, newBlockHtml(kind)]], kind);
  }
  // A caret at the top of the document inserts at the caret.
  const top = stateIn([node("doc")], [0]);
  atlas.entries[0].cmd(top.state, change => change);
  assert.equal(top.inserted[0].position, 5);
});

// ── « Ajouter une ligne à la fiche » ─────────────────────────────────────────────────────────

test("« Ajouter une ligne à la fiche » appends a label and a value at the end of the list of the fact box the caret is in", () => {
  const list = node("dl", { children: row() });
  const box = node("aside", { classes: "atlas-factbox", children: [node("paragraph"), list] });
  // doc(0) > aside(1) > dl(2) > dd(3) > paragraph(4): the aside's content starts at 10, the list sits after its title (2 long).
  const { state, inserted } = stateIn([node("doc"), box, list, list.children[1], node("paragraph")], [0, 10, 14, 16, 17]);
  const done = [];
  assert.equal(addFactBoxRow(state, change => done.push(change)), true);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].position, 10 + node("paragraph").nodeSize + list.nodeSize - 1, "just before the list closes");
  assert.equal(inserted[0].content, "<dt><p></p></dt><dd><p></p></dd>");
  assert.equal(done.length, 1);
});

test("« Ajouter une ligne à la fiche » does nothing outside a fact box, and at the 24 rows the site accepts", () => {
  const told = [];
  globalThis.ui = { notifications: { info: message => told.push(message) } };
  const plain = stateIn([node("doc"), node("paragraph")], [0, 1]);
  assert.equal(addFactBoxRow(plain.state, change => change), false);
  assert.equal(plain.inserted.length, 0);
  assert.deepEqual(told, [copy["JDRNINJA.editor.menu.noFactBox"]], "outside a fact box the GM is told what to do");
  assert.equal(addFactBoxRow(plain.state), false);
  assert.equal(told.length, 1, "asking whether the command applies says nothing");
  const callout = stateIn([node("doc"), node("aside", { classes: "atlas-callout" }), node("paragraph")], [0, 1, 2]);
  assert.equal(addFactBoxRow(callout.state, change => change), false);
  assert.equal(told.length, 2);
  const full = node("dl", { children: Array.from({ length: 24 }, row).flat() });
  const box = node("aside", { classes: "atlas-factbox", children: [full] });
  const atLimit = stateIn([node("doc"), box, full, full.children[1], node("paragraph")], [0, 1, 2, 3, 4]);
  assert.equal(addFactBoxRow(atLimit.state, change => change), false);
  assert.equal(atLimit.inserted.length, 0);
  assert.equal(told.length, 2, "inside a fact box at its limit the caret is in the right place: no hint to move it");
});
