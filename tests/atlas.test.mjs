import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import Handlebars from "handlebars";
import { AtlasApi, cancelAtlasRequests } from "../scripts/atlas/api.js";
import { pushActor, createActor, resultMessage } from "../scripts/atlas/sync.js";
import { getLink, setLink, clearLink } from "../scripts/atlas/flags.js";
import { stubFullSheets } from "./full-sheet-stub.mjs";
import { MAX_WRITE_BODY_BYTES, WRITE_BODY_HEADROOM_BYTES } from "../scripts/atlas/constants.js";

class App {
  rendered = false;
  async render() { this.rendered = true; return this; }
  async close() { this.rendered = false; return this; }
  bringToFront() {}
}
class ForcedDeletion {}
globalThis.foundry = { applications: { api: { ApplicationV2: App, HandlebarsApplicationMixin: base => base } },
  data: { operators: { ForcedDeletion } } };
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { refreshAtlasIntegration, atlasContextOptions, renderAtlasButton } = await import("../scripts/atlas/integration.js");
const { formatMoment } = await import("../scripts/ui/format.js");
const { shortcutButton } = await import("../scripts/ui/directory.js");
const originalFetch = globalThis.fetch;
const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
let settings, actors, requests, notices;

function reply(data, status = 200) { return new Response(JSON.stringify(data), { status }); }
function actor(id, legacy = false) {
  const flags = legacy ? { "jdr-ninja-atlas-sync": { link: { atlasCharacterId: `atlas-${id}`, portraitHash: "previous-hash" } } }
    : { "jdr-ninja": { atlasLink: { atlasCharacterId: `atlas-${id}` } } };
  const item = { id, name: `Character ${id}`, type: "character", system: {}, itemTypes: {}, img: null, flags,
    getFlag: (scope, key) => flags[scope]?.[key],
    setFlag: async (scope, key, value) => { (flags[scope] ??= {})[key] = value; },
    // V14 form only: a nested `flags` object whose deleted keys carry the ForcedDeletion operator.
    update: async changes => {
      assert.deepEqual(Object.keys(changes), ["flags"]);
      for (const [scope, keys] of Object.entries(changes.flags)) {
        for (const [key, value] of Object.entries(keys)) {
          assert(value instanceof ForcedDeletion, `${scope}.${key}`);
          delete flags[scope]?.[key];
        }
      }
    },
  };
  actors.set(id, item);
  return item;
}

/** An Actors-directory entry as V14's ContextMenu passes it (jQuery: false). */
function directoryEntry(id) { return Object.assign(new HTMLElement(), { dataset: { entryId: id } }); }

/** The Atlas entry, collected the way the directory does it: once, at its first render. */
function contextEntry() {
  const options = [];
  atlasContextOptions(null, options);
  assert.equal(options.length, 2, "the sync entry, then « Ouvrir dans Atlas » for a linked character");
  return options[0];
}

/** Serves `image` for the actor's portrait and `answer` for every Atlas call; returns the posted bodies. */
function serve(pc, image, answer) {
  const posted = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (url === pc.img) return new Response(image);
    if (options?.body) posted.push(options.body);
    return answer();
  };
  return posted;
}

const portraitTooLarge = copy["JDRNINJA.atlas.notify.portraitTooLarge"].replace("{size}", "2");

beforeEach(() => {
  settings = new Map([["atlasEnabled", true], ["accountToken", "fixture-account-token"],
    ["accountOrigin", "https://www.jdr.ninja"], ["atlasWorldId", "world-1"], ["atlasCampaignId", "campaign"], ["atlasMarkClaimable", false]]);
  actors = new Map(); requests = []; notices = [];
  game = globalThis.game = {
    user: { isGM: true }, modules: new Map(), system: { id: "dnd5e", version: "5.3.0", title: "D&D 5e" },
    settings: { get: (_module, key) => settings.get(key), set: async (_module, key, value) => settings.set(key, value) },
    actors: { get: id => actors.get(id), filter: fn => [...actors.values()].filter(fn) },
    i18n: { localize: key => copy[key] ?? key,
      format: (key, values) => (copy[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? `{${name}}`) },
  };
  foundry.utils = { isNewerVersion: (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0 };
  globalThis.ui = { notifications: {
    info: message => { notices.push(message); return { update() {} }; }, warn: message => notices.push(message),
  }, actors: { rendered: false } };
  globalThis.HTMLElement = class {};
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return reply({ status: "OK", syncedAtUtc: "2026-10-03T12:00:00Z", portrait: "unchanged" });
  };
  AtlasSyncApp.instance = null;
  stubFullSheets();
});

afterEach(() => { cancelAtlasRequests(); globalThis.fetch = originalFetch; });

test("disabled integration, player access, unsupported systems, and the old module block all sync entry points", async () => {
  for (const mode of ["disabled", "player", "legacy", "system", "version"]) {
    settings.set("atlasEnabled", mode !== "disabled");
    game.user.isGM = mode !== "player";
    game.modules = new Map(mode === "legacy" ? [["jdr-ninja-atlas-sync", { active: true }]] : []);
    game.system = { id: mode === "system" ? "swade" : "dnd5e", version: mode === "version" ? "2.0.0" : "5.3.0" };
    const pc = actor(mode);
    assert.equal((await pushActor(pc)).ok, false, mode);
    assert.equal((await createActor(pc, "campaign", false)).ok, false, mode);
    assert.equal((await AtlasApi.campaigns()).ok, false, mode);
    if (mode === "player") assert.equal(AtlasSyncApp.open(), null, mode);
    assert.equal(contextEntry().visible(directoryEntry(pc.id)), false, mode);
  }
  assert.equal(requests.length, 0);
});

/** The few DOM members the directory hook touches: classes, children, attributes and class selectors. */
class FakeNode {
  constructor(tag = "div", className = "") {
    Object.assign(this, { tagName: tag, className, children: [], parentElement: null, textContent: "", attributes: new Map(), listeners: new Map() });
  }
  get classList() { return { contains: name => this.className.split(/\s+/).includes(name) }; }
  get childElementCount() { return this.children.length; }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [...(child.classList.contains(selector.slice(1)) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener(type, listener) { this.listeners.set(type, listener); }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parentElement = this; this.children.push(node); } }
  prepend(...nodes) { for (const node of nodes) node.remove(); for (const node of nodes) node.parentElement = this; this.children.unshift(...nodes); }
  remove() { if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null; }
  querySelector(selector) {
    for (const child of this.children) {
      if (child.classList.contains(selector.slice(1))) return child;
      const deeper = child.querySelector(selector);
      if (deeper) return deeper;
    }
    return null;
  }
}

/** An Actors directory as the render hook receives it: Foundry's header buttons, with or without `.header-actions`. */
function directory({ headerActions = true } = {}) {
  const root = new FakeNode("section", "directory");
  const header = new FakeNode("header", "directory-header");
  const footer = new FakeNode("footer", "directory-footer");
  root.append(header, footer);
  const actions = headerActions ? new FakeNode("div", "header-actions action-buttons flexrow") : null;
  if (actions) { header.append(actions); actions.append(new FakeNode("button", "create-entry"), new FakeNode("button", "create-folder")); }
  return { root, header, footer, actions, html: [root] };
}
const rowIn = host => host.children.filter(child => child.classList.contains("jn-directory-actions"));
const labels = node => node.children.map(child => child.className);

test("the Actors directory offers Atlas only to a GM who can sync now, never as a disabled button", () => {
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  const view = directory();
  const pc = actor("directory");
  renderAtlasButton(null, view.html);
  const [row] = rowIn(view.actions);
  const [button] = row.children;
  assert.equal(button.className, "jdr-ninja-atlas-open jn-directory-button"); assert.notEqual(button.disabled, true);
  assert.equal(contextEntry().visible(directoryEntry(pc.id)), true);
  for (const mode of ["disabled", "player", "legacy", "system", "token"]) {
    settings.set("atlasEnabled", mode !== "disabled"); settings.set("accountToken", mode === "token" ? "" : "fixture-account-token");
    game.user.isGM = mode !== "player";
    game.modules = new Map(mode === "legacy" ? [["jdr-ninja-atlas-sync", { active: true }]] : []);
    game.system = { id: mode === "system" ? "swade" : "dnd5e", version: "5.3.0" };
    // A re-render over the same markup takes the old button away, and the row it was alone in.
    renderAtlasButton(null, view.html);
    assert.deepEqual(labels(view.actions), ["create-entry", "create-folder"], mode);
    const fresh = directory();
    renderAtlasButton(null, fresh.html);
    assert.deepEqual(labels(fresh.actions), ["create-entry", "create-folder"], mode);
    assert.equal(contextEntry().visible(directoryEntry(pc.id)), false, mode);
  }
});

test("the Atlas shortcut is an icon with the full title as hint, in the shared thin row of the header", async () => {
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  const view = directory();
  renderAtlasButton(null, view.html);
  // The row follows Foundry's own buttons, inside `.header-actions`.
  assert.deepEqual(labels(view.actions), ["create-entry", "create-folder", "jn-directory-actions"]);
  const [button] = view.actions.children[2].children;
  assert.equal(button.tagName, "button");
  assert.equal(button.type, "button");
  assert.equal(button.attributes.get("data-tooltip"), copy["JDRNINJA.atlas.app.title"]);
  assert.equal(button.attributes.get("aria-label"), copy["JDRNINJA.atlas.app.title"]);
  const row = view.actions.children[2];
  assert.equal(row.attributes.get("data-label"), copy["JDRNINJA.directory.row"], "the row says whose buttons these are");
  assert.equal(row.attributes.get("role"), "group");
  const [icon, ...more] = button.children;
  assert.equal(icon.className, "fa-solid fa-globe");
  assert.equal(icon.attributes.get("aria-hidden"), "true");
  assert.equal(more.length, 0, "no visible label, and no count while nothing waits");
  // The button is the one the shared directory helper builds, not a copy of it.
  const shared = shortcutButton({ className: "jdr-ninja-atlas-open", icon: "fa-solid fa-globe",
    title: copy["JDRNINJA.atlas.app.title"], onClick() {} });
  assert.deepEqual([button.className, button.type, [...button.attributes], button.children.map(node => [node.tagName, node.className, node.textContent])],
    [shared.className, shared.type, [...shared.attributes], shared.children.map(node => [node.tagName, node.className, node.textContent])]);
  // Rendering again, as every directory refresh does, never doubles the button or the row.
  renderAtlasButton(null, view.html); renderAtlasButton(null, view.html);
  assert.equal(rowIn(view.actions).length, 1);
  assert.equal(view.actions.children[2].children.length, 1);
  // The click opens the window.
  const open = AtlasSyncApp.open;
  let opened = 0;
  let options = null;
  AtlasSyncApp.open = given => { opened++; options = given; };
  try { await button.listeners.get("click")(); } finally { AtlasSyncApp.open = open; }
  assert.equal(opened, 1);
  assert.deepEqual(options, { section: "characters" }, "from Actors the window opens on « Personnages »");
});

test("the Atlas shortcut joins a row the creature shortcuts made first, and stays ahead of them", () => {
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  const view = directory();
  const row = new FakeNode("div", "jn-directory-actions");
  row.append(new FakeNode("button", "jdr-ninja-creature-open jn-directory-button"), new FakeNode("button", "jdr-ninja-creature-open jn-directory-button"));
  view.actions.append(row);
  renderAtlasButton(null, view.html);
  assert.equal(rowIn(view.actions).length, 1);
  assert.equal(rowIn(view.actions)[0], row);
  assert.deepEqual(labels(row), ["jdr-ninja-atlas-open jn-directory-button", "jdr-ninja-creature-open jn-directory-button",
    "jdr-ninja-creature-open jn-directory-button"]);
  // Taking Atlas away leaves the other integration's buttons in their row.
  settings.set("atlasEnabled", false);
  renderAtlasButton(null, view.html);
  assert.deepEqual(labels(row), ["jdr-ninja-creature-open jn-directory-button", "jdr-ninja-creature-open jn-directory-button"]);
  assert.equal(rowIn(view.actions).length, 1);
});

test("the Atlas shortcut stays first in the shared row when the other integration adds its buttons after it", () => {
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  const view = directory();
  renderAtlasButton(null, view.html);
  const [row] = rowIn(view.actions);
  // The generators render second: they find the row Atlas made and append to it.
  row.append(new FakeNode("button", "jdr-ninja-creature-open jn-directory-button"), new FakeNode("button", "jdr-ninja-creature-open jn-directory-button"));
  assert.equal(row.children[0].className, "jdr-ninja-atlas-open jn-directory-button");
  // A later directory refresh draws Atlas again: still one button, still first, and still one row.
  renderAtlasButton(null, view.html);
  assert.equal(rowIn(view.actions).length, 1); assert.equal(rowIn(view.actions)[0], row);
  assert.deepEqual(labels(row), ["jdr-ninja-atlas-open jn-directory-button", "jdr-ninja-creature-open jn-directory-button",
    "jdr-ninja-creature-open jn-directory-button"]);
});

test("without `.header-actions` the shortcut falls back to the directory footer, then the root", () => {
  globalThis.document = { createElement: tag => new FakeNode(tag) };
  const withHeader = directory({ headerActions: false });
  renderAtlasButton(null, withHeader.html);
  assert.equal(rowIn(withHeader.footer).length, 1);
  assert.equal(rowIn(withHeader.footer)[0].children[0].className, "jdr-ninja-atlas-open jn-directory-button");
  assert.equal(rowIn(withHeader.header).length, 0, "the shared helper does not use the directory header");

  const footerOnly = directory({ headerActions: false });
  footerOnly.header.remove();
  renderAtlasButton(null, footerOnly.html);
  assert.equal(rowIn(footerOnly.footer).length, 1);

  const bare = new FakeNode("section", "directory");
  renderAtlasButton(null, [bare]);
  assert.equal(rowIn(bare).length, 1);
  assert.equal(bare.children[0].children[0].className, "jdr-ninja-atlas-open jn-directory-button");
});

test("a sync date follows Foundry's language, short and without seconds, and an unreadable one shows nothing", () => {
  const moment = "2026-10-08T19:30:45.000Z";
  const plain = text => text.replace(/\s/g, " ");
  assert.equal(plain(formatMoment(moment, "en", { timeZone: "UTC" })), "Oct 8, 2026, 7:30 PM");
  const french = formatMoment(moment, "fr", { timeZone: "UTC" });
  assert.match(french, /19:30/); assert.match(french, /2026/); assert.match(french, /oct/);
  assert.notEqual(french, formatMoment(moment, "en", { timeZone: "UTC" }));
  for (const locale of ["en", "fr", "es", "de", "it"]) assert.doesNotMatch(formatMoment(moment, locale, { timeZone: "UTC" }), /:45/, locale);
  // Same moment, another zone: the formatter shows the viewer's clock, not UTC.
  assert.notEqual(formatMoment(moment, "en", { timeZone: "Asia/Tokyo" }), formatMoment(moment, "en", { timeZone: "UTC" }));
  for (const value of [null, undefined, "", "not a date"]) assert.equal(formatMoment(value, "en"), null, String(value));
  // A language tag the browser does not know falls back to its own, instead of breaking the window.
  assert.match(formatMoment(moment, "not_a_locale", { timeZone: "UTC" }), /2026/);
});


test("the context-menu entry exists from the first render and follows the switch, the GM role and the actor type", async () => {
  settings.set("atlasEnabled", false);
  const pc = actor("menu");
  const npc = actor("npc");
  npc.type = "npc";
  // V14 collects the entries once; enabling Atlas later must not need another collection.
  const entry = contextEntry();
  assert.equal(entry.label, "JDRNINJA.atlas.context.sync");
  assert.equal(typeof entry.onClick, "function");
  for (const deprecated of ["name", "condition", "callback"]) assert.equal(deprecated in entry, false, deprecated);
  assert.equal(entry.visible(directoryEntry(pc.id)), false);

  settings.set("atlasEnabled", true);
  refreshAtlasIntegration();
  assert.equal(entry.visible(directoryEntry(pc.id)), true);
  assert.equal(entry.visible(directoryEntry(npc.id)), false);
  game.user.isGM = false;
  assert.equal(entry.visible(directoryEntry(pc.id)), false);
  game.user.isGM = true;

  await entry.onClick({}, directoryEntry(pc.id));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://www.jdr.ninja/api/foundry/v1/atlas/worlds/world-1/characters/atlas-menu");
  assert.deepEqual(notices, [copy["JDRNINJA.atlas.notify.synced"]]);
});

test("a successful legacy-linked sync preserves the link and promotes its metadata to the unified namespace", async () => {
  const pc = actor("legacy", true);
  const result = await pushActor(pc);
  assert.equal(result.ok, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://www.jdr.ninja/api/foundry/v1/atlas/worlds/world-1/characters/atlas-legacy");
  assert.equal(requests[0].options.headers.Authorization, "Bearer fixture-account-token");
  assert.equal(requests[0].options.credentials, "omit");
  const payload = JSON.parse(requests[0].options.body);
  assert.equal(payload.contractVersion, 2);
  assert.equal(payload.systemSlug, "dnd5e-compatible");
  assert.equal(payload.sourceSystemId, "dnd5e");
  assert.equal(pc.flags["jdr-ninja"].atlasLink.atlasCharacterId, "atlas-legacy");
  assert.equal(pc.flags["jdr-ninja"].atlasLink.portraitHash, "previous-hash");
  assert.equal(getLink(pc).syncedAtUtc, "2026-10-03T12:00:00Z");
});

test("create sync sends the campaign, name and claimable flag and records the returned link", async () => {
  const pc = actor("new");
  delete pc.flags["jdr-ninja"].atlasLink;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options }); return reply({ status: "OK", id: "new-atlas-character", portrait: "updated" });
  };
  assert.equal((await createActor(pc, "campaign", true)).ok, true);
  const payload = JSON.parse(requests[0].options.body);
  assert.equal(payload.name, pc.name);
  assert.equal(payload.markClaimable, true);
  assert.equal(getLink(pc).atlasCharacterId, "new-atlas-character");
});

test("structured API validation errors survive non-success HTTP responses without changing actor flags", async () => {
  const pc = actor("failed");
  const before = structuredClone(pc.flags);
  globalThis.fetch = async () => reply({ status: "VALIDATION_FAILED", errors: [{ code: "TOO_LARGE", path: "rpgData" }] }, 422);
  const result = await pushActor(pc);
  assert.equal(result.status, "VALIDATION_FAILED");
  assert.equal(result.http, 422);
  assert.equal(result.body.errors[0].code, "TOO_LARGE");
  assert.deepEqual(pc.flags, before);
});

test("a response without the Atlas envelope is a network, too-large or server failure; the envelope's code wins", async () => {
  const pc = actor("transport");
  const before = structuredClone(pc.flags);
  const cases = [
    [async () => { throw new TypeError("offline"); }, "NETWORK_ERROR"],
    [async () => new Response("<html>413 Payload Too Large</html>", { status: 413 }), "REQUEST_TOO_LARGE"],
    [async () => new Response(null, { status: 413 }), "REQUEST_TOO_LARGE"],
    [async () => new Response("<html>502 Bad Gateway</html>", { status: 502 }), "SERVER_ERROR"],
    // A generic error body's numeric `status` is not the Atlas envelope's string status code.
    [async () => reply({ title: "An error occurred.", status: 500 }, 500), "SERVER_ERROR"],
    [async () => reply({ title: "Payload Too Large", status: 413 }, 413), "REQUEST_TOO_LARGE"],
    [async () => new Response(null, { status: 401 }), "INVALID_TOKEN"],
    [async () => reply({ status: "TOKEN_REVOKED" }, 401), "TOKEN_REVOKED"],
    [async () => reply({ status: "RATE_LIMITED", retryAfterSeconds: 60 }, 429), "RATE_LIMITED"],
  ];
  for (const [transport, status] of cases) {
    globalThis.fetch = transport;
    const result = await pushActor(pc);
    assert.equal(result.ok, false, status);
    assert.equal(result.status, status);
  }
  assert.deepEqual(pc.flags, before);
  for (const status of ["NETWORK_ERROR", "REQUEST_TOO_LARGE", "SERVER_ERROR"]) {
    assert.equal(resultMessage({ ok: false, status, body: {} }), copy[`JDRNINJA.atlas.status.${status}`]);
  }
});

test("a portrait too large for the write cap is left out: the sheet syncs, the hash stays, and the GM is told", async () => {
  const pc = actor("big");
  pc.img = "portraits/big.png";
  pc.flags["jdr-ninja"].atlasLink.portraitHash = "previous-hash";
  // 2.5 MiB grows to 3.3 MiB in base64: over the server's 3 MiB cap.
  const posted = serve(pc, new Uint8Array(2.5 * 1024 * 1024).fill(7),
    () => reply({ status: "OK", syncedAtUtc: "2026-10-07T12:00:00Z", portrait: "unchanged" }));
  await contextEntry().onClick({}, directoryEntry(pc.id));
  assert.equal(posted.length, 1);
  const body = JSON.parse(posted[0]);
  for (const field of ["portraitHash", "portraitMime", "portraitBase64"]) assert.equal(field in body, false, field);
  assert.equal(body.systemSlug, "dnd5e-compatible");
  assert.equal(getLink(pc).syncedAtUtc, "2026-10-07T12:00:00Z");
  assert.equal(getLink(pc).portraitHash, "previous-hash");
  assert.deepEqual(notices, [copy["JDRNINJA.atlas.notify.synced"], portraitTooLarge]);
  assert.match(portraitTooLarge, /moins de 2 Mo/);
});

test("a 2 MiB portrait, the size the message promises, still fits under the cap and is sent", async () => {
  const pc = actor("fits");
  pc.img = "portraits/fits.png";
  const posted = serve(pc, new Uint8Array(2 * 1024 * 1024).fill(3),
    () => reply({ status: "OK", syncedAtUtc: "2026-10-07T12:00:00Z", portrait: "updated" }));
  const result = await pushActor(pc);
  assert.equal(result.ok, true);
  assert.equal(result.portraitNotice, undefined);
  assert(new TextEncoder().encode(posted[0]).length <= MAX_WRITE_BODY_BYTES - WRITE_BODY_HEADROOM_BYTES);
  const body = JSON.parse(posted[0]);
  assert.equal(body.portraitMime, "image/png");
  assert.equal(getLink(pc).portraitHash, body.portraitHash);
});



test("after linking to an existing character, an image Atlas already holds is recorded and not sent again", async () => {
  const pc = actor("relinked");
  await setLink(pc, "existing-atlas-character");
  pc.img = "portraits/relinked.jpg";
  const posted = serve(pc, new Uint8Array(4096).fill(5), () => reply({ status: "OK", portrait: "unchanged" }));
  await pushActor(pc);
  const sent = JSON.parse(posted[0]).portraitHash;
  assert.match(sent, /^[0-9a-f]{64}$/);
  assert.equal("portraitBase64" in JSON.parse(posted[0]), true);
  assert.equal(getLink(pc).portraitHash, sent);
  await pushActor(pc);
  assert.equal(posted.length, 2);
  assert.equal("portraitBase64" in JSON.parse(posted[1]), false);
});

test("a portrait Atlas kept on the site is recorded and not sent again", async () => {
  const pc = actor("kept-on-site");
  await setLink(pc, "existing-atlas-character");
  pc.img = "portraits/kept-on-site.png";
  const posted = serve(pc, new Uint8Array(4096).fill(8), () => reply({ status: "OK", portrait: "kept_on_site" }));
  assert.equal((await pushActor(pc)).ok, true);
  const sent = JSON.parse(posted[0]).portraitHash;
  assert.match(sent, /^[0-9a-f]{64}$/);
  assert.equal(getLink(pc).portraitHash, sent);
  await pushActor(pc);
  assert.equal(posted.length, 2);
  assert.equal("portraitBase64" in JSON.parse(posted[1]), false);
});

test("a portrait Atlas skipped or failed keeps the previous hash, so the next sync sends it again", async () => {
  for (const outcome of ["skipped_tier", "skipped_none", "failed"]) {
    const pc = actor(`outcome-${outcome}`);
    pc.img = `portraits/${outcome}.png`;
    pc.flags["jdr-ninja"].atlasLink.portraitHash = "previous-hash";
    const posted = serve(pc, new Uint8Array(4096).fill(6), () => reply({ status: "OK", portrait: outcome }));
    assert.equal((await pushActor(pc)).ok, true, outcome);
    assert.equal(getLink(pc).portraitHash, "previous-hash", outcome);
    await pushActor(pc);
    assert.equal("portraitBase64" in JSON.parse(posted[1]), true, outcome);
  }
});

test("unlink clears both namespaces instead of reviving a legacy link", async () => {
  const pc = actor("unlink", true);
  pc.flags["jdr-ninja"] = { atlasLink: { atlasCharacterId: "newer-link" } };
  await clearLink(pc);
  assert.equal(getLink(pc), null);
});

test("disabling and re-enabling during portrait conversion prevents the original operation from posting", async () => {
  const pc = actor("portrait");
  pc.img = "portraits/fixture.png";
  let release;
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    return new Promise(resolve => { release = resolve; });
  };
  const pending = pushActor(pc);
  await new Promise(resolve => setImmediate(resolve));
  settings.set("atlasEnabled", false); refreshAtlasIntegration();
  settings.set("atlasEnabled", true); refreshAtlasIntegration();
  release(new Response(new Uint8Array([1, 2, 3])));
  assert.equal((await pending).status, "OPERATION_CANCELLED");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, pc.img);
});

test("disabling aborts an in-flight sync request and closes the active sync window", async () => {
  const pc = actor("abort");
  let signal;
  globalThis.fetch = async (_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  };
  const app = AtlasSyncApp.instance = new AtlasSyncApp();
  app.rendered = true;
  const pending = pushActor(pc);
  await new Promise(resolve => setImmediate(resolve));
  settings.set("atlasEnabled", false);
  refreshAtlasIntegration();
  assert.equal(signal.aborted, true);
  assert.equal((await pending).status, "OPERATION_CANCELLED");
  assert.equal(app.rendered, false);
});

test("disabling also aborts portrait loading and releases the actor for a later sync", async () => {
  const pc = actor("image-abort");
  pc.img = "portraits/fixture.png";
  let signal;
  globalThis.fetch = async (_url, options) => {
    signal = options.signal;
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  };
  const pending = pushActor(pc);
  await new Promise(resolve => setImmediate(resolve));
  settings.set("atlasEnabled", false);
  refreshAtlasIntegration();
  assert.equal(signal.aborted, true);
  assert.equal((await pending).status, "INTEGRATION_DISABLED");
  settings.set("atlasEnabled", true);
  pc.img = null;
  globalThis.fetch = async () => reply({ status: "OK" });
  assert.equal((await pushActor(pc)).ok, true);
});


test("repeated clicks cannot post the same actor concurrently", async () => {
  const pc = actor("duplicate");
  let release;
  globalThis.fetch = async (url, options) => { requests.push({ url, options }); return new Promise(resolve => { release = resolve; }); };
  const pending = pushActor(pc);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await pushActor(pc)).status, "SYNC_IN_PROGRESS");
  release(reply({ status: "OK" }));
  assert.equal((await pending).ok, true);
  assert.equal(requests.length, 1);
});



/** Answers whoami, campaigns and the lookup the way the site does; `lookup` returns the lookup's reply. */
function serveWindow(lookup) {
  const lookups = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith("/worlds")) return reply({ status: "OK", contractVersion: 2, items: [{ id: "world-1", title: "The Sunken Crown", canSync: true }] });
    if (url.endsWith("/campaigns")) return reply({ status: "OK", items: [{ id: "campaign", name: "Campaign", characterCount: 2 }] });
    if (url.endsWith("/characters/lookup")) { lookups.push(JSON.parse(options.body)); return lookup(); }
    return reply({ status: "OK", syncedAtUtc: "2026-10-03T12:00:00Z", portrait: "unchanged" });
  };
  return lookups;
}






