// The full sheet's road: descriptions to plain text, the sizes of the API contract, what a push and a creation send, the
// language of the printed words, the fingerprint, and what the GM reads of the site's answer. The converters are stubs: each
// system has its own suite (tests/full-sheet-<system>.test.mjs). Plain Node.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createEnv, fakeEngine, addActor, FR } from "./atlas-window-fixture.mjs";
import { parseTree } from "./article-dom.mjs";
import { stubConverters, stubFullSheets } from "./full-sheet-stub.mjs";

createEnv();
const { htmlToText, richText, cutWords } = await import("../scripts/atlas/full-sheet/text.js");
const { FullSheetBlocked } = await import("../scripts/atlas/full-sheet/shared.js");
const { FULL_SHEET_SYSTEMS, buildFullSheet, escapedLength, fullSheetFingerprintData, useFullSheetConverters } = await import("../scripts/atlas/full-sheet/index.js");
const { playSheetNotice, playSheetOutcome, noticeOf } = await import("../scripts/atlas/full-sheet/remarks.js");
const { sheetFingerprint } = await import("../scripts/atlas/converter.js");
const { sheetHasChanged, useSheetWatch } = await import("../scripts/atlas/sheet-watch.js");
const { rememberSheetLocale } = await import("../scripts/atlas/sheet-locale.js");
const { pushActor, createActor, notify, portraitMessage } = await import("../scripts/atlas/sync.js");
const { getLink, setLink } = await import("../scripts/atlas/flags.js");
const { cancelAtlasRequests } = await import("../scripts/atlas/api.js");
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { setAtlasEngineProvider } = await import("../scripts/atlas/window/engine.js");

const originalFetch = globalThis.fetch, originalWarn = console.warn, originalError = console.error;
let env, requests, site, apps;
const json = (data, status = 200) => new Response(JSON.stringify({ contractVersion: 2, ...data }), { status });
const STORED = { status: "stored", warnings: [] };

beforeEach(() => {
  globalThis.DOMParser = class { parseFromString(html) { return { body: parseTree(html) }; } };
  console.warn = () => {}; console.error = () => {};
  env = createEnv(); requests = []; apps = [];
  site = { sheetLocale: "de", listFails: false, answer: () => STORED, image: null };
  useSheetWatch(null);
  setAtlasEngineProvider(() => fakeEngine());
  AtlasSyncApp.instance = null;
  globalThis.fetch = async (url, options = {}) => {
    if (site.image && url === site.image.url) return new Response(site.image.bytes, { headers: { "content-type": "image/png" } });
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url: url.replace(/^.*\/worlds\/world-1/, ""), method, body });
    if (url.endsWith("/campaigns")) return json({ status: "OK", items: [{ id: "campaign", name: "Les Cendres", characterCount: 3 }] });
    if (url.endsWith("/characters/lookup")) return json({ status: "OK", items: body.ids.map(id => ({ id, name: id, campaignId: "from-lookup", campaignName: "Brume", managedBy: "foundry" })) });
    if (url.includes("/characters?")) return site.listFails ? json({ status: "SERVER_ERROR" }, 500) : json({ status: "OK", total: 0, items: [], sheetLocale: site.sheetLocale });
    const fullSheet = site.answer(body, url);
    return json({ status: "OK", id: "created-1", syncedAtUtc: "2026-12-10T12:00:00Z", portrait: "unchanged", ...(fullSheet ? { fullSheet } : {}) });
  };
});
afterEach(async () => {
  for (const app of apps) await app.close();
  console.warn = originalWarn; console.error = originalError;
  delete globalThis.DOMParser;
  setAtlasEngineProvider(); cancelAtlasRequests(); globalThis.fetch = originalFetch; useSheetWatch(null); useFullSheetConverters();
});

/** The actor's items as Foundry's collection: iterated by value, read by id. */
const collection = items => Object.assign([...items], { get: id => items.find(item => item.id === id) });
function character(id, { items = [], system = {}, ...options } = {}) {
  return Object.assign(addActor(env, id, options), { items: collection(items), system });
}
const pushes = () => requests.filter(request => request.method !== "GET" && !request.url.endsWith("/lookup"));

// ── descriptions ──

test("a description becomes one line per block, with its tables, its line breaks and no markup", () => {
  assert.equal(htmlToText("<h3>Sneak  Attack</h3><p>Once per <strong>turn</strong>,<br>deal more.</p><ul><li>One</li><li><p>Two</p></li></ul>", parseTree),
    "Sneak Attack\nOnce per turn,\ndeal more.\nOne\nTwo");
  assert.equal(htmlToText("<table><tr><th>Level</th><th>Dice</th></tr><tr><td><p>1</p></td><td>1d6 &amp; more</td></tr></table>", parseTree), "Level | Dice\n1 | 1d6 & more");
  assert.equal(htmlToText("<p>Cost <span class=\"action-glyph\">2</span>, <span class=\"action-glyph\">r</span></p>", parseTree), "Cost ◆◆, ↺");
  assert.equal(htmlToText(null, parseTree), "");
});

test("a GM's text never gets through: a secret block revealed or not, and what a system marks for the GM", async () => {
  const html = "<p>Seen.</p><section class=\"secret\"><p>Hidden.</p></section><section class=\"secret revealed\">Revealed.</section><span data-visibility=\"gm\">DC 30</span><script>x()</script>";
  assert.equal(htmlToText(html, parseTree), "Seen.");
  // Foundry leaves a revealed block in place: the walk removes it, whatever the enrichment did.
  assert.equal(await richText(html, { enrich: async source => source, parseHtml: parseTree }), "Seen.");
});

test("Foundry's enrichment runs with secrets off and relative to the item; an embedded document is dropped before it", async () => {
  let seen;
  const item = { getRollData: () => ({ mod: 3 }) };
  const enrich = async (source, options) => { seen = { source, options }; return source.replace("@UUID[Item.x]{Fireball}", "<a class=\"content-link\">Fireball</a>").replace("[[/r @mod]]", "<a>3</a>"); };
  const text = await richText("<p>Casts @UUID[Item.x]{Fireball}, [[/r @mod]] and [[1d6]].</p>@Embed[JournalEntry.y inline]{Page}", { relativeTo: item, enrich, parseHtml: parseTree });
  assert.equal(text, "Casts Fireball, 3 and 1d6.");
  assert(!seen.source.includes("@Embed"));
  assert.equal(seen.options.secrets, false);
  assert.equal(seen.options.relativeTo, item);
  assert.deepEqual(seen.options.rollData, { mod: 3 });
});

test("what the enrichment cannot resolve is reduced to its label, and a failing enrichment loses nothing", async () => {
  const source = "<p>See @UUID[Compendium.gone.Item.x]{the rule}, @UUID[Item.y], &amp;Reference[prone], [[/r 2d6 # fire]] and [[/damage 1d8]]{a hit}.</p>";
  const expected = "See the rule, , prone, 2d6 and a hit.";
  assert.equal(await richText(source, { enrich: null, parseHtml: parseTree }), expected);
  assert.equal(await richText(source, { enrich: async () => { throw new Error("broken enricher"); }, parseHtml: parseTree }), expected);
});

test("a plain text keeps its line breaks and needs no parser", async () => {
  const noParser = () => { throw new Error("parsed"); };
  assert.equal(await richText("First line\r\nSecond   line", { enrich: null, parseHtml: noParser }), "First line\nSecond line");
});

test("a text is cut between two words, with an ellipsis inside the bound", () => {
  assert.equal(cutWords("one two three", 13), "one two three");
  assert.equal(cutWords("one two three", 9), "one two…");
  assert.equal(cutWords("one two three", 6), "one…");
  assert(cutWords("x".repeat(40), 10).length <= 10);
});

// ── the envelope and the sizes ──

test("the envelope names its version, the system, the origin and the converter's warnings", async () => {
  useFullSheetConverters(stubConverters({ dnd5e: { build: (_actor, ctx) => { ctx.warn("LIST_CUT", "items"); ctx.warn("LIST_CUT", "items"); ctx.warn("COINS_DROPPED");
    return { edition: "2014", identity: { label: ctx.text("<p>Elf</p>", { before: "Race: ", after: "." }) }, state: {} }; } } }));
  const { fullSheet, warnings, blocked } = await buildFullSheet(character("a"), { locale: "it" });
  assert.equal(blocked, null);
  assert.deepEqual(fullSheet, { version: 1, system: "dnd5e", edition: "2014", origin: { systemVersion: "5.3.0", actorId: "a", language: "fr", locale: "it" },
    identity: { label: "Race: Elf." }, state: {}, warnings: ["LIST_CUT:items", "COINS_DROPPED"] });
  assert.deepEqual(warnings, fullSheet.warnings);
});

test("a description over its bound is cut and told, and what the converter wrote around it stays", async () => {
  useFullSheetConverters(stubConverters({ dnd5e: { build: (_actor, ctx) => ({ text: ctx.text(`<p>${"word ".repeat(50)}</p>`, { max: 60, before: "Cost: 2. ", after: " (end)", ref: "I1" }), state: {} }) } }));
  const { fullSheet, warnings } = await buildFullSheet(character("a"), { locale: "fr" });
  assert(fullSheet.text.length <= 60 && fullSheet.text.startsWith("Cost: 2. word") && fullSheet.text.endsWith("… (end)"), fullSheet.text);
  assert.deepEqual(warnings, ["TEXT_TRUNCATED:I1"]);
});

test("the size is counted as the API contract escapes it", () => {
  assert.equal(escapedLength("abc"), 5);
  assert.equal(escapedLength("é"), 2 + 6);
  assert.equal(escapedLength("<"), 2 + 6);
  assert(escapedLength("\"") >= 2 + 6);
  assert(escapedLength({ ext: "a" }) > JSON.stringify({ ext: "a" }).length);
});

test("over the size, the longest texts are cut first; a sheet that still does not fit is left out", async () => {
  const items = [...Array(20)].map((_, i) => ({ id: `I${i}`, name: `Item ${i}`, description: "é".repeat(5) + " mot".repeat(i < 14 ? 1990 : 100) + "é".repeat(i) }));
  const accents = [...Array(14)].map((_, i) => ({ id: `A${i}`, name: `Accent ${i}`, description: "é ".repeat(3900) }));
  const actor = character("a", { items: [...items, ...accents] });
  const { fullSheet, warnings, blocked } = await buildFullSheet(actor, { locale: "fr" });
  assert.equal(blocked, null);
  const { state, warnings: _sent, origin, version, system, ...sheet } = fullSheet;
  assert(escapedLength(sheet) <= 512 * 1024);
  const cut = new Set(warnings.map(warning => warning.split(":")[1]));
  assert([...cut].every(id => id.startsWith("A")), "the accented texts weigh the most");
  assert(sheet.features.filter(entry => cut.has(entry.ext)).every(entry => entry.text.length <= 300));
  assert.equal(sheet.features.find(entry => entry.ext === "I0").text.length, items[0].description.length);

  useFullSheetConverters(stubConverters({ dnd5e: { build: () => ({ big: [...Array(700)].map(() => "x".repeat(800)), state: {} }) } }));
  assert.deepEqual(await buildFullSheet(actor, { locale: "fr" }), { fullSheet: null, warnings: [], blocked: "TOO_LARGE" });
  useFullSheetConverters(stubConverters({ dnd5e: { build: () => ({ state: { big: "x".repeat(17000) } }) } }));
  assert.equal((await buildFullSheet(actor, { locale: "fr" })).blocked, "TOO_LARGE");
});

test("half a surrogate pair and control characters never travel", async () => {
  useFullSheetConverters(stubConverters({ dnd5e: { build: () => ({ name: "a\ud83db\u0007 \ud83d\ude00", state: {} }) } }));
  assert.equal((await buildFullSheet(character("a"), { locale: "fr" })).fullSheet.name, "ab \ud83d\ude00");
});

// ── the push and the creation ──

test("the full sheet goes with every push and every creation of the five systems, and with no other", async () => {
  for (const systemId of FULL_SHEET_SYSTEMS) {
    game.system = { id: systemId, version: "99.0.0" };
    requests = [];
    const actor = character(`p-${systemId}`, { system: { label: "Elf" } });
    assert.equal((await pushActor(actor)).ok, true, systemId);
    assert.equal((await createActor(character(`c-${systemId}`, { linked: false }), "campaign", false)).ok, true, systemId);
    assert.deepEqual(pushes().map(request => [request.body.fullSheet.system, request.body.fullSheet.origin.locale]), [[systemId, "fr"], [systemId, "fr"]]);
    assert.equal(pushes()[0].body.fullSheet.identity.label, "Elf");
    assert(pushes().every(request => request.body.rpgData));
  }
  assert.deepEqual([...FULL_SHEET_SYSTEMS], ["dnd5e", "daggerheart", "pf2e", "sf2e", "mgt2"]);
  game.system = { id: "fallout", version: "99.0.0" };
  assert.equal(fullSheetFingerprintData(character("fo"), "fallout"), null);
  assert.equal((await buildFullSheet(character("fo"), { locale: "fr" })).fullSheet, null);
});

test("a converter that fails or blocks never stops the summary, and the GM reads why", async () => {
  for (const [error, reason] of [[new Error("boom"), "omitted.other"], [new FullSheetBlocked("BEASTFORM"), "omitted.BEASTFORM"], [new FullSheetBlocked("NEW_REASON"), "omitted.other"]]) {
    stubFullSheets({ overrides: { dnd5e: { build() { throw error; } } } });
    site.answer = () => null;
    requests = [];
    const actor = character("a");
    const result = await pushActor(actor);
    assert.equal(result.ok, true);
    assert.equal("fullSheet" in pushes()[0].body, false);
    assert(pushes()[0].body.rpgData);
    assert.deepEqual(result.playSheet, { level: "warning", line: FR(`sync.playSheet.${reason}`), remarks: [] });
  }
});

test("a portrait that no longer fits beside the full sheet goes first, and the message gives the size that fits", async () => {
  const items = [...Array(40)].map((_, i) => ({ id: `I${i}`, name: `Item ${i}`, description: "mot ".repeat(1990) }));
  const actor = character("a", { items });
  actor.img = "worlds/w/portrait.png";
  site.image = { url: actor.img, bytes: new Uint8Array(2 * 1024 * 1024) };
  const result = await pushActor(actor);
  assert.equal(result.ok, true);
  const { body } = pushes()[0];
  assert.equal("portraitBase64" in body, false);
  assert.equal(body.fullSheet.features.length, 40);
  assert.equal(portraitMessage(result), FR("atlas.notify.portraitTooLarge").replace("{size}", "1"));
  // The same image goes beside a small sheet.
  requests = [];
  const small = character("b");
  small.img = actor.img;
  assert.equal(portraitMessage(await pushActor(small)), null);
  assert("portraitBase64" in pushes()[0].body);
});

// ── the language ──

test("the language comes from the character's campaign once, then is kept; every list read refreshes it", async () => {
  stubFullSheets({ locale: null });
  await pushActor(character("a"), { campaignId: "c1" });
  await pushActor(character("b"), { campaignId: "c1" });
  assert.deepEqual(requests.filter(request => request.method === "GET").map(request => request.url), ["/campaigns/c1/characters?page=1&pageSize=1"]);
  assert.deepEqual(pushes().map(request => request.body.fullSheet.origin.locale), ["de", "de"]);
  await rememberSheetLocale("es");
  await pushActor(character("c"));
  assert.equal(pushes().at(-1).body.fullSheet.origin.locale, "es");
  await rememberSheetLocale("xx");
  assert.equal(env.settings.get("atlasSheetLocale").locale, "es");
});

test("without a campaign the lookup gives it, and a creation asks the chosen one", async () => {
  stubFullSheets({ locale: null });
  env.settings.set("atlasCampaignId", "");
  await pushActor(character("a"));
  assert.deepEqual(requests.map(request => request.url), ["/characters/lookup", "/campaigns/from-lookup/characters?page=1&pageSize=1", "/characters/atlas-a"]);
  stubFullSheets({ locale: null }); requests = [];
  await createActor(character("n", { linked: false }), "chosen", false);
  assert.equal(requests[0].url, "/campaigns/chosen/characters?page=1&pageSize=1");
});

test("a language that cannot be read never stops a push: one attempt a minute, then Foundry's own, else French", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  stubFullSheets({ locale: null });
  site.listFails = true;
  game.i18n.lang = "en";
  assert.equal((await pushActor(character("a"))).ok, true);
  game.i18n.lang = "pt-BR";
  assert.equal((await pushActor(character("b"))).ok, true);
  assert.equal(requests.filter(request => request.method === "GET").length, 1);
  assert.deepEqual(pushes().map(request => request.body.fullSheet.origin.locale), ["en", "fr"]);
  site.listFails = false;
  t.mock.timers.tick(61_000);
  assert.equal((await pushActor(character("c"))).ok, true);
  assert.equal(requests.filter(request => request.method === "GET").length, 2);
  assert.equal(pushes().at(-1).body.fullSheet.origin.locale, "de");
});

test("the language of another account is not used, and one older than a week is read again but still serves", async () => {
  stubFullSheets({ locale: "es" });
  env.settings.set("accountToken", "another-token");
  await pushActor(character("a"));
  assert.equal(pushes()[0].body.fullSheet.origin.locale, "de");
  stubFullSheets({ locale: "es" });
  env.settings.get("atlasSheetLocale").at -= 8 * 24 * 3600 * 1000;
  site.listFails = true; requests = [];
  await pushActor(character("b"));
  assert.equal(requests.filter(request => request.method === "GET").length, 1);
  assert.equal(pushes()[0].body.fullSheet.origin.locale, "es");
});

test("a system without a play sheet asks for no language", async () => {
  stubFullSheets({ locale: null });
  game.system = { id: "fallout", version: "99.0.0" };
  const result = await pushActor(character("a"));
  assert.equal(result.ok, true);
  assert.deepEqual(requests.map(request => request.url), ["/characters/atlas-a"]);
  assert.equal("fullSheet" in requests[0].body, false);
  assert.equal(result.playSheet, undefined);
});

// ── « Fiche modifiée » ──

test("the fingerprint follows the full sheet without its state of play", async () => {
  const actor = character("a", { system: { label: "Elf", wounds: 0 }, items: [{ id: "I1", name: "Torch", description: "<p>Light</p>" }] });
  await pushActor(actor);
  assert.equal(sheetHasChanged(actor), false);
  actor.system.wounds = 5;
  assert.equal(sheetHasChanged(actor), false);
  actor.items[0].description = "<p>Dim light</p>";
  assert.equal(sheetHasChanged(actor), true);
  await pushActor(actor);
  assert.equal(sheetHasChanged(actor), false);
});

test("a sheet edited while it is being sent reads as changed afterwards", async () => {
  const actor = character("a", { system: { label: "Elf" } });
  site.answer = () => { actor.system.label = "Dwarf"; return STORED; };
  await pushActor(actor);
  assert.equal(sheetHasChanged(actor), true);
});

test("a link of module 0.7.0 shows its character once for the five systems only; a link without a fingerprint does not", () => {
  const actor = character("a");
  getLink(actor).sheetHash = "0.7.0-summary-hash";
  assert.equal(sheetHasChanged(actor), true);
  assert.equal(sheetHasChanged(character("old")), false);
  // Another system: the fingerprint has no part that depends on the full sheet.
  game.system = { id: "fallout", version: "99.0.0" };
  const before = sheetFingerprint(character("f"));
  useFullSheetConverters(stubConverters({ dnd5e: { build: () => ({ other: 1 }) } }));
  assert.equal(sheetFingerprint(character("f")), before);
});

test("FULL_SHEET_REQUIRED marks the character until a full sheet is stored; a new link starts without it", async () => {
  const actor = character("a");
  site.answer = () => ({ status: "ignored", reason: "FULL_SHEET_REQUIRED" });
  const result = await pushActor(actor);
  assert.equal(getLink(actor).fullSheetRequired, true);
  assert.equal(sheetHasChanged(actor), true);
  assert.equal(result.playSheet.level, "warning");
  site.answer = () => ({ status: "refused", errors: [{ code: "INVALID_VALUE", path: "fullSheet.identity" }] });
  await pushActor(actor);
  assert.equal(getLink(actor).fullSheetRequired, true);
  site.answer = () => STORED;
  await pushActor(actor);
  assert.equal(getLink(actor).fullSheetRequired, false);
  assert.equal(sheetHasChanged(actor), false);
  await setLink(actor, "other");
  assert.equal(getLink(actor).fullSheetRequired, false);
  // A site that has no use for the sheet no longer waits for one.
  site.answer = () => ({ status: "ignored", reason: "FULL_SHEET_REQUIRED" });
  await pushActor(actor);
  site.answer = () => ({ status: "ignored", reason: "VERSION_UNKNOWN" });
  await pushActor(actor);
  assert.equal(getLink(actor).fullSheetRequired, false);
});

// ── what the GM reads ──

test("remarks are grouped by kind, named by item, and merged without duplicates; no code and no path is shown", () => {
  const actor = character("a", { items: [{ id: "ITEM1", name: "Boule de feu" }, { id: "ITEM2", name: "Dague" }] });
  const outcome = playSheetOutcome({ warnings: ["TEXT_TRUNCATED:ITEM1", "LIST_CUT:items", "BRAND_NEW_CODE:whatever.path"], blocked: null },
    { status: "stored", warnings: ["TEXT_TRUNCATED:ITEM1", "VALUE_CLAMPED:attacks[ITEM2.melee].bonus", "FIELD_IGNORED:mystery", "REFERENCE_DROPPED:items[ITEM2].container"] });
  const notice = playSheetNotice(outcome, actor);
  assert.deepEqual([notice.level, notice.line], ["info", FR("sync.playSheet.stored")]);
  assert.deepEqual(notice.remarks, [
    `${FR("sync.playSheet.remark.shortened")} : Boule de feu`,
    `${FR("sync.playSheet.remark.listCut")} : ${FR("sync.playSheet.part.items")}`,
    `${FR("sync.playSheet.remark.limited")} : Dague`,
    `${FR("sync.playSheet.remark.dropped")} : Dague`,
    FR("sync.playSheet.remark.other"),
  ]);
  assert(!/[A-Z]+_[A-Z]+|\[|ITEM/.test([notice.line, ...notice.remarks].join(" ")));
});

test("stored without a remark says nothing, like a site that does not answer about the full sheet", () => {
  const actor = character("a");
  for (const answer of [STORED, undefined]) assert.equal(playSheetNotice(playSheetOutcome({ warnings: [], blocked: null }, answer), actor), null);
  assert.equal(playSheetOutcome(null, STORED), null);
});

test("refused and ignored answers read as plain sentences, an unknown code included", () => {
  const actor = character("a", { items: [{ id: "ITEM1", name: "Boule de feu" }] });
  const read = answer => playSheetNotice(playSheetOutcome({ warnings: [], blocked: null }, answer), actor);
  const refused = read({ status: "refused", errors: [{ code: "INVALID_VALUE", path: "fullSheet.spells[ITEM1].school" }] });
  assert.equal(refused.line, `${FR("sync.playSheet.refused")} ${FR("sync.playSheet.refusal.other")}`);
  assert.deepEqual(refused.remarks, [`${FR("sync.playSheet.causes")} : Boule de feu`]);
  assert(read({ status: "refused", errors: [{ code: "TOO_LARGE" }] }).line.endsWith(FR("sync.playSheet.refusal.TOO_LARGE")));
  assert.equal(read({ status: "ignored", reason: "SYSTEM_NOT_SUPPORTED" }).line, FR("sync.playSheet.ignored.SYSTEM_NOT_SUPPORTED"));
  assert.equal(read({ status: "ignored", reason: "SOMETHING_NEW" }).line, FR("sync.playSheet.ignored.other"));
  assert.equal(read({ status: "refused" }).line, `${FR("sync.playSheet.refused")} ${FR("sync.playSheet.refusal.other")}`);
});

test("outside the window, the notification gives the line and says where the list is", async () => {
  const actor = character("a", { items: [{ id: "ITEM1", name: "Boule de feu", description: "" }] });
  site.answer = () => ({ status: "stored", warnings: ["USE_DROPPED:ITEM1"] });
  notify(await pushActor(actor), "JDRNINJA.atlas.notify.synced");
  assert.equal(env.notices.at(-1), `${FR("sync.playSheet.stored")} ${FR("sync.playSheet.where")}`);
  site.answer = () => STORED;
  env.notices.length = 0;
  notify(await pushActor(actor), "JDRNINJA.atlas.notify.synced");
  assert.equal(env.notices.length, 1);
});

test("the window shows the remarks of any push under the character's row, the list on demand, and a run names the characters", async () => {
  const one = character("one", { name: "Aldric Venn", items: [{ id: "ITEM1", name: "Boule de feu", description: "" }] });
  character("two", { name: "Sefa Dunmore" });
  site.answer = (_body, url) => (url.includes("atlas-one") ? { status: "stored", warnings: ["USE_DROPPED:ITEM1"] } : STORED);
  await pushActor(one);
  const app = new AtlasSyncApp();
  apps.push(app);
  await app.render(); await app.load();
  await app._section(null, { dataset: { section: "characters" } });
  const row = () => app.html.match(/<li class="jn-row jn-char-row[^"]*" data-actor-id="one"[\s\S]*?data-action="playSheetRemarks"[\s\S]*?<\/div>/)?.[0] ?? "";
  assert(row().includes('aria-expanded="false"') && !row().includes("Boule de feu"));
  const target = { dataset: {}, closest: () => ({ dataset: { actorId: "one" } }) };
  await app._playSheetRemarks(null, target);
  assert(row().includes('aria-expanded="true"') && row().includes("Boule de feu"));
  await app._playSheetRemarks(null, target);
  assert(!row().includes("Boule de feu"));
  app._filters = { ...app._filters, link: "all" };
  await app._syncAll();
  assert(app._rosterNote.text.endsWith(FR("sync.playSheet.batch").replace("{names}", "Aldric Venn")), app._rosterNote.text);
  // Linked to another character, the row has nothing to say about the previous one.
  await setLink(one, "atlas-other");
  assert.equal(noticeOf(one), null);
});

test("every warning code the converters raise has its kind: none of them falls back to the generic sentence", async () => {
  const actor = character("a");
  const codes = new Set(["TEXT_TRUNCATED", "LIST_CUT"]);
  for (const system of FULL_SHEET_SYSTEMS) {
    const source = await readFile(new URL(`../scripts/atlas/full-sheet/${system}.js`, import.meta.url), "utf8");
    for (const [, code] of source.matchAll(/["`]([A-Z]+(?:_[A-Z]+)+)["`]/g)) if (source.includes(`warn("${code}"`)) codes.add(code);
  }
  for (const code of codes) {
    const { remarks } = playSheetNotice(playSheetOutcome({ warnings: [code], blocked: null }, STORED), actor);
    assert(!remarks[0].startsWith(FR("sync.playSheet.remark.other")), code);
  }
});

test("a huge description full of broken rolls is converted quickly, without the enrichment", async () => {
  const started = Date.now();
  await richText("[[1d".repeat(60_000), { enrich: async () => assert.fail("too long to enrich"), parseHtml: parseTree });
  assert.ok(Date.now() - started < 2000);
});
