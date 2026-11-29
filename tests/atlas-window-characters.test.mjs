// « Personnages » (mock S6): the character features of the 0.6.0 window, unchanged in behaviour, plus `managedBy`: a character
// managed on the site reads « Géré sur le site » and is never sent, and linking to one asks first and carries the take-over.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createEnv, fakeEngine, addActor, FR } from "./atlas-window-fixture.mjs";

createEnv();
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { setAtlasEngineProvider } = await import("../scripts/atlas/window/engine.js");
const { cancelAtlasRequests } = await import("../scripts/atlas/api.js");
const { getLink } = await import("../scripts/atlas/flags.js");

const originalFetch = globalThis.fetch;
let env, engine, apps, requests, site;
const json = (data, status = 200) => new Response(JSON.stringify({ contractVersion: 2, ...data }), { status });
const escape = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/=/g, "&#x3D;");
const flat = html => html.replace(/\s+/g, " ");
const has = (html, text) => flat(html).includes(escape(text));

/** A fake site for the character routes: the lookup answers from `site.targets`, a push from `site.push()`. */
function installSite() {
  site = { targets: new Map(), characters: [], tickets: new Map(), push: () => json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" }),
    create: () => json({ status: "OK", id: "created-1", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" }) };
  globalThis.fetch = async (url, options = {}) => {
    const method = options.method ?? (options.body ? "POST" : "GET");
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, method, body, at: Date.now() });
    if (url.endsWith("/campaigns")) return json({ status: "OK", items: [{ id: "campaign", name: "Les Cendres", characterCount: 3 }] });
    if (url.endsWith("/characters/lookup")) return json({ status: "OK", items: body.ids.map(id => site.targets.get(id)).filter(Boolean) });
    if (url.includes("/campaigns/campaign/characters?")) return json({ status: "OK", total: site.characters.length, items: site.characters });
    if (url.includes("/sync/tickets/")) return site.tickets.get(url.split("/").pop())();
    if (/\/campaigns\/campaign\/characters$/.test(url)) return site.create(body);
    if (/\/characters\/atlas-/.test(url)) return site.push(body, url);
    return json({ status: "OK" });
  };
}
const target = (id, extra = {}) => ({ id: `atlas-${id}`, name: `Atlas ${id}`, campaignId: "campaign", campaignName: "Les Cendres",
  publicUrl: `https://www.jdr.ninja/atlas/campagne/w/c/personnage/${id}`, workshopUrl: `https://www.jdr.ninja/atlas/atelier/${id}`, managedBy: "foundry", ...extra });

beforeEach(() => {
  env = createEnv(); engine = fakeEngine(); apps = []; requests = [];
  setAtlasEngineProvider(() => engine);
  AtlasSyncApp.instance = null;
  installSite();
});
afterEach(async () => {
  for (const app of apps) await app.close();
  setAtlasEngineProvider(); cancelAtlasRequests(); globalThis.fetch = originalFetch;
});

async function openedOnCharacters() {
  const app = new AtlasSyncApp();
  apps.push(app);
  await app.render();
  await app.load();
  await app._section(null, { dataset: { section: "characters" } });
  return app;
}
const bright = html => [...html.matchAll(/<button[^>]*class="bright"[^>]*data-action="(\w+)"[^>]*>/g)].map(match => match[1]);
const rowOf = (html, id) => html.match(new RegExp(`<li class="jn-row jn-char-row[^"]*" data-actor-id="${id}"[\\s\\S]*?</li>`))?.[0] ?? "";
const world = () => {
  addActor(env, "synced", { name: "Aldric Venn", syncedAtUtc: "2026-10-08T19:30:00Z" });
  addActor(env, "waiting", { name: "Frère Osk" });
  addActor(env, "managed", { name: "Thorn Valdris", syncedAtUtc: "2026-09-12T10:00:00Z" });
  addActor(env, "elsewhere", { name: "Maëlle la Rousse" });
  addActor(env, "free", { name: "Sefa Dunmore", linked: false });
  for (const id of ["synced", "waiting"]) site.targets.set(`atlas-${id}`, target(id));
  site.targets.set("atlas-managed", target("managed", { managedBy: "site" }));
  site.targets.set("atlas-elsewhere", target("elsewhere", { campaignId: "other", campaignName: "Brume" }));
};

test("S6: each row's pill, date, hints and actions follow its link and its manager", async () => {
  world();
  const app = await openedOnCharacters();
  const html = app.html;
  assert.equal(app._s.section, "characters");
  assert(has(html, FR("sync.rail.characters")) && flat(html).includes('jn-rail-count">5<'));
  const synced = rowOf(html, "synced");
  assert(synced.includes("jn-pill--success") && has(synced, FR("atlas.row.synced")));
  assert(synced.includes(app.lastContext.characters.rows.find(row => row.actorId === "synced").date), "the date of the last send");
  assert(synced.includes('data-action="sync"') && synced.includes(`aria-label="${escape(FR("sync.action.send"))}"`) && synced.includes('data-action="openCharacter"'));
  assert(has(synced, "Atlas synced, Les Cendres"));
  const waiting = rowOf(html, "waiting");
  assert(waiting.includes("jn-pill--info") && has(waiting, FR("atlas.row.linked")));
  const managed = rowOf(html, "managed");
  assert(managed.includes("jn-pill--neutral") && has(managed, FR("sync.state.managedOnSite")));
  assert(has(managed, FR("sync.characters.managedOnSiteHint")), "the reason sits under the row");
  assert(!managed.includes('data-action="sync"'), "a character managed on the site has no send button");
  assert(managed.includes('data-action="unlink"') && managed.includes('data-action="openCharacter"'));
  const elsewhere = rowOf(html, "elsewhere");
  assert(elsewhere.includes("jn-pill--warning") && has(elsewhere, FR("sync.state.otherCampaign")));
  assert(has(elsewhere, FR("atlas.target.otherCampaign").replace("{campaign}", "Brume")));
  const free = rowOf(html, "free");
  assert(has(free, FR("atlas.row.unlinked")) && has(free, FR("atlas.row.create")) && has(free, FR("atlas.row.link")));
  assert(!free.includes("jn-icon-button"), "an unlinked character keeps its two labelled buttons");
  for (const unlink of html.match(/<button[^>]*data-action="unlink"[^>]*>/g)) assert(unlink.includes("jn-quiet") && !unlink.includes("jn-danger"), "quiet, never red at rest");
  assert(!html.includes("jn-danger") && !html.includes("jn-card"), "a row is not a card");
});

test("S6: one primary button reads « Tout synchroniser » and « Synchroniser les personnages affichés » once a filter is on; the count leaves out what is managed on the site", async () => {
  world();
  const app = await openedOnCharacters();
  assert.deepEqual(bright(app.html), ["syncAll"]);
  assert(has(app.html, FR("atlas.app.syncAll")));
  assert.equal(app.lastContext.footer.note, FR("sync.characters.shown").replace("{count}", "3"));
  await app._onChange({ target: { dataset: { control: "scope" }, value: "unlinked" } });
  await app.render();
  assert.deepEqual(app.lastContext.characters.rows.filter(row => !row.hidden).map(row => row.actorId), ["free"]);
  assert(has(app.html, FR("atlas.app.syncShown")));
  assert.equal(app.lastContext.characters.sendable, 0);
  assert(/data-action="syncAll"[^>]*disabled/.test(app.html));
  await app._onChange({ target: { dataset: { control: "scope" }, value: "all" } });
  app._onInput({ target: { dataset: { control: "search" }, value: "MAELLE" } });
  await app.render();
  assert.deepEqual(app.lastContext.characters.rows.filter(row => !row.hidden).map(row => row.actorId), ["elsewhere"], "case and accents ignored");
});

test("S6: typing in the search hides the drawn rows in place and updates the count, without a redraw", async () => {
  world();
  const app = await openedOnCharacters();
  const make = (id, search, sendable) => ({ dataset: { actorId: id, search, scope: "campaign", folder: "none", sendable: String(sendable) }, hidden: false });
  const rows = [make("synced", "aldric venn", true), make("managed", "thorn valdris", false), make("waiting", "frere osk", true)];
  const label = (name, hidden) => ({ dataset: { syncLabel: name }, hidden });
  const labels = [label("all", false), label("shown", true)], count = { textContent: "" }, empty = { hidden: true };
  app.element = { querySelectorAll: selector => selector === ".jn-char-row[data-actor-id]" ? rows : selector === "[data-sync-label]" ? labels : [],
    querySelector: selector => selector === "[data-sync-count]" ? count : selector === "[data-filter-empty]" ? empty : null };
  const renders = app.renders;
  app._onInput({ target: { dataset: { control: "search" }, value: "o" } });
  assert.deepEqual(rows.map(row => row.hidden), [true, false, false]);
  assert.equal(count.textContent, FR("sync.characters.shown").replace("{count}", "1"));
  assert.deepEqual(labels.map(item => item.hidden), [true, false], "the label says « affichés » as soon as a filter is on");
  app._onInput({ target: { dataset: { control: "search" }, value: "zzz" } });
  assert.equal(empty.hidden, false);
  assert.equal(app.renders, renders, "not redrawn");
});

test("S6: « Tout synchroniser » sends the linked characters one by one at the pace the site asks, and never one managed on the site", async () => {
  world();
  const app = await openedOnCharacters();
  site.push = (_body, url) => json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged", retryAfterMs: url.endsWith("atlas-synced") ? 60 : 0 });
  requests.length = 0;
  await app._syncAll();
  const pushes = requests.filter(request => /\/characters\/atlas-/.test(request.url));
  assert.deepEqual(pushes.map(request => request.url.split("/").pop()).sort(), ["atlas-elsewhere", "atlas-synced", "atlas-waiting"]);
  assert(!pushes.some(request => request.url.endsWith("atlas-managed")), "nothing is sent for a managed character");
  assert(pushes.every(request => !("takeOver" in request.body)), "a routine sync never takes over");
  assert.equal(pushes[0].url.split("/").pop(), "atlas-synced");
  assert(pushes[1].at - pushes[0].at >= 50, "the second push waits for the pace the first answer named");
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.batchDone").replace("{ok}", "3").replace("{failed}", "0"), "reported in the window");
  assert.deepEqual(env.notices, []);
  assert(getLink(env.actors.get("waiting")).syncedAtUtc, "the link is marked synced");
});

test("S6: a push answered with a ticket is waited out before the link is marked synced", async () => {
  addActor(env, "ticketed");
  site.targets.set("atlas-ticketed", target("ticketed"));
  const app = await openedOnCharacters();
  site.push = () => json({ status: "QUEUED", ticket: "t1", pollAfterMs: 1 }, 202);
  site.tickets.set("t1", () => json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" }));
  await app._sendCharacter(null, { closest: () => ({ dataset: { actorId: "ticketed" } }) });
  assert(requests.some(request => request.url.includes("/sync/tickets/t1")));
  assert.equal(getLink(env.actors.get("ticketed")).syncedAtUtc, "2026-11-28T12:00:00Z");
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.synced"));
});

test("S6: a rate limit is waited out and asked again; an early call that stays refused names the sentence under the row", async () => {
  addActor(env, "paced");
  site.targets.set("atlas-paced", target("paced"));
  const app = await openedOnCharacters();
  let calls = 0;
  site.push = () => (++calls === 1 ? json({ status: "TOO_MANY_REQUESTS", retryAfterMs: 20 }, 429) : json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z" }));
  await app._sendCharacter(null, { closest: () => ({ dataset: { actorId: "paced" } }) });
  assert.equal(calls, 2);
  site.push = () => json({ status: "NETWORK_ERROR" }, 500);
  await app._sendCharacter(null, { closest: () => ({ dataset: { actorId: "paced" } }) });
  assert(has(app.html, FR("atlas.status.SERVER_ERROR")) || has(app.html, FR("atlas.status.NETWORK_ERROR")));
});

test("S6: a send for a character managed on the site writes nothing and says why", async () => {
  addActor(env, "managed");
  site.targets.set("atlas-managed", target("managed", { managedBy: "site" }));
  const app = await openedOnCharacters();
  requests.length = 0;
  await app._sendCharacter(null, { closest: () => ({ dataset: { actorId: "managed" } }) });
  assert(!requests.some(request => /\/characters\/atlas-managed/.test(request.url)), "no request leaves");
  assert.equal(app.lastContext.footer.note, FR("sync.characters.managedOnSiteHint"));
  assert(has(app.html, FR("sync.characters.managedOnSiteHint")));
});

test("S6: linking to a character managed on the site asks first, and only the confirmed push carries the take-over", async () => {
  addActor(env, "free", { linked: false });
  site.characters = [{ id: "pcS", name: "Thorn", managedBy: "site" }, { id: "pcF", name: "<img src=x onerror=fixture()>", managedBy: "foundry" }];
  const app = await openedOnCharacters();
  const link = async () => { requests.length = 0; await app._linkCharacter(null, { closest: () => ({ dataset: { actorId: "free" } }) }); };
  env.picks.push("pcS"); env.answers.push(false);
  await link();
  assert.equal(env.dialogs.at(-1).window.title, FR("sync.characters.takeOverTitle"));
  assert.equal(env.dialogs.at(-1).content, `<p>${escape(FR("sync.characters.takeOverText")).replace(/&#x3D;/g, "=")}</p>`.replace(/&#x27;/g, "&#39;"));
  assert.equal(env.dialogs.at(-1).yes.label, FR("sync.characters.takeOverButton"));
  assert.equal(getLink(env.actors.get("free")), null, "declined: no link");
  assert(!requests.some(request => request.method === "POST"), "declined: nothing is sent");
  env.picks.push("pcS"); env.answers.push(true);
  await link();
  assert.equal(getLink(env.actors.get("free")).atlasCharacterId, "pcS");
  const push = requests.find(request => request.method === "POST" && request.url.endsWith("/characters/pcS"));
  assert.equal(push.body.takeOver, true, "that push takes over");
  // A character managed by Foundry is linked with no question and no push.
  await env.actors.get("free").update({ flags: { "jdr-ninja": { atlasLink: 1 } } });
  env.picks.push("pcF");
  const before = env.dialogs.length;
  await link();
  assert.equal(env.dialogs.length, before + 1, "only the picker: nothing to confirm");
  assert.equal(getLink(env.actors.get("free")).atlasCharacterId, "pcF");
  assert(!requests.some(request => request.method === "POST" && /\/characters\/pc/.test(request.url)), "no push");
  assert(env.dialogs.at(-1).content.includes("&lt;img src=x onerror=fixture()&gt;"), "names are escaped in the picker");
});

test("S6: the link picker follows the pages of the campaign", async () => {
  addActor(env, "free", { linked: false });
  site.characters = Array.from({ length: 201 }, (_, i) => ({ id: `pc-${i}`, name: `Character ${i}`, managedBy: "foundry" }));
  const app = await openedOnCharacters();
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url, method: options.method ?? "GET" });
    if (url.endsWith("/campaigns")) return json({ status: "OK", items: [{ id: "campaign", name: "Les Cendres" }] });
    const first = url.includes("page=1&");
    return json({ status: "OK", total: 201, items: first ? site.characters.slice(0, 200) : site.characters.slice(200) });
  };
  env.picks.push(null);
  await app._linkCharacter(null, { closest: () => ({ dataset: { actorId: "free" } }) });
  assert.equal(requests.filter(request => request.url.includes("/characters?")).length, 2);
  assert.equal((env.dialogs.at(-1).content.match(/<option/g) ?? []).length, 201);
});

test("S6: creating an actor in Atlas sends the campaign, the name and the claimable choice, and a portrait left out is said under the row", async () => {
  const actor = addActor(env, "new", { linked: false });
  actor.img = "portraits/new.webp";
  const app = await openedOnCharacters();
  const image = new Uint8Array(3 * 1024 * 1024).fill(1);
  const served = globalThis.fetch;
  globalThis.fetch = async (url, options) => (url === actor.img ? new Response(image) : served(url, options));
  await app._onChange({ target: { dataset: { control: "claimable" }, type: "checkbox", checked: true } });
  await app._createCharacter(null, { closest: () => ({ dataset: { actorId: "new" } }) });
  const create = requests.find(request => request.method === "POST" && /\/campaigns\/campaign\/characters$/.test(request.url));
  assert.equal(create.body.name, actor.name);
  assert.equal(create.body.markClaimable, true);
  assert.equal("portraitBase64" in create.body, false);
  assert.equal(getLink(actor).atlasCharacterId, "created-1");
  assert(has(app.html, FR("atlas.notify.portraitTooLarge").replace("{size}", "2")));
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.created"));
});

test("S6: creating or linking needs a campaign, said in the window", async () => {
  addActor(env, "free", { linked: false });
  env.settings.set("atlasCampaignId", "");
  const app = await openedOnCharacters();
  assert(/data-action="create"[^>]*disabled/.test(app.html));
  requests.length = 0;
  await app._createCharacter(null, { closest: () => ({ dataset: { actorId: "free" } }) });
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.pickCampaign"));
  assert(!requests.some(request => request.method === "POST"));
});

test("S6: « Retirer le lien » keeps its confirmation, and an actor that is not a player character is never reached", async () => {
  addActor(env, "linked"); addActor(env, "beast", { type: "npc" });
  site.targets.set("atlas-linked", target("linked"));
  const app = await openedOnCharacters();
  env.answers.push(false);
  await app._unlinkCharacter(null, { closest: () => ({ dataset: { actorId: "linked" } }) });
  assert.equal(env.dialogs.at(-1).window.title, FR("atlas.row.unlink"));
  assert(getLink(env.actors.get("linked")), "declined: still linked");
  env.answers.push(true);
  await app._unlinkCharacter(null, { closest: () => ({ dataset: { actorId: "linked" } }) });
  assert.equal(getLink(env.actors.get("linked")), null);
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.unlinked"));
  assert.equal(app._actorFromTarget({ closest: () => ({ dataset: { actorId: "beast" } }) }), null);
});

test("S6: a send stops before the next character when Atlas is switched off meanwhile, and closing the window stops it too", async () => {
  const first = addActor(env, "first"); addActor(env, "second");
  const app = await openedOnCharacters();
  const setFlag = first.setFlag;
  first.setFlag = async (...args) => { await setFlag(...args); env.settings.set("atlasEnabled", false); };
  requests.length = 0;
  await app._syncAll();
  assert.equal(requests.filter(request => /\/characters\/atlas-/.test(request.url)).length, 1);
  assert.equal(app.lastContext.footer.note, FR("atlas.status.OPERATION_CANCELLED"));
  assert.equal(app._roster, null);
  env.settings.set("atlasEnabled", true);
  const slow = new AtlasSyncApp();
  apps.push(slow);
  await slow.render(); await slow.load();
  globalThis.fetch = async () => { await slow.close(); return json({ status: "OK" }); };
  await slow._syncAll();
  assert.equal(slow._closed, true);
});

test("S6: the character a place names is shown with its row selected, whatever the filters were", async () => {
  world();
  const app = await openedOnCharacters();
  await app._onChange({ target: { dataset: { control: "scope" }, value: "unlinked" } });
  app._place = { actorId: "elsewhere" };
  await app._applyPlace();
  assert.equal(app._s.section, "characters");
  assert.deepEqual(app._selected, { kind: "actor", id: "elsewhere" });
  assert.equal(app.lastContext.characters.rows.find(row => row.actorId === "elsewhere").hidden, false);
  assert(/data-actor-id="elsewhere"[^>]*aria-selected="true"/.test(app.html));
});
