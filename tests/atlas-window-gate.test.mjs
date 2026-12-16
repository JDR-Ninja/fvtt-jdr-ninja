// The first import and a bulk job stand in front of « À traiter » and « Articles » only (the state's `gate`): « Personnages »,
// the campaign picker, « File d'attente » and « Options » work the whole time, and nothing reads the world around the duplicates check.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createEnv, fakeEngine, addActor, sampleRows, FR } from "./atlas-window-fixture.mjs";

createEnv();
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { setAtlasEngineProvider } = await import("../scripts/atlas/window/engine.js");
const { cancelAtlasRequests } = await import("../scripts/atlas/api.js");
const { getLink } = await import("../scripts/atlas/flags.js");

const originalFetch = globalThis.fetch;
let env, engine, apps, requests, targets;
const json = (data, status = 200) => new Response(JSON.stringify({ contractVersion: 2, ...data }), { status });
const escape = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/=/g, "&#x3D;");
const has = (html, text) => html.replace(/\s+/g, " ").includes(escape(text));
const bright = html => [...html.matchAll(/<button[^>]*class="bright"[^>]*data-action="(\w+)"[^>]*>/g)].map(match => match[1]);
const importScreen = html => html.includes('data-state="import"');
const jobScreen = html => html.includes('data-state="job"');
const tick = () => new Promise(resolve => setImmediate(resolve));

beforeEach(() => {
  env = createEnv(); engine = fakeEngine(); apps = []; requests = []; targets = new Map();
  setAtlasEngineProvider(() => engine);
  AtlasSyncApp.instance = null;
  globalThis.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : null;
    requests.push({ url, body });
    if (url.endsWith("/campaigns")) return json({ status: "OK", items: [{ id: "campaign", name: "Les Cendres", characterCount: 3 }, { id: "other", name: "Brume", characterCount: 0 }] });
    if (url.endsWith("/characters/lookup")) return json({ status: "OK", items: body.ids.map(id => targets.get(id)).filter(Boolean) });
    if (/\/characters\/atlas-/.test(url)) return json({ status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z", portrait: "unchanged" });
    return json({ status: "OK" });
  };
  addActor(env, "aldric", { name: "Aldric Venn" });
  targets.set("atlas-aldric", { id: "atlas-aldric", name: "Atlas aldric", campaignId: "campaign", campaignName: "Les Cendres", managedBy: "foundry",
    publicUrl: "https://www.jdr.ninja/p", workshopUrl: "https://www.jdr.ninja/w" });
});
afterEach(async () => {
  for (const app of apps) await app.close();
  setAtlasEngineProvider(); cancelAtlasRequests(); globalThis.fetch = originalFetch;
});

async function opened({ place } = {}) {
  const app = new AtlasSyncApp();
  apps.push(app);
  if (place) app._place = place;
  await app.render();
  await app.load();
  return app;
}
const goTo = (app, section) => app._section(null, { dataset: { section } });
const sendTarget = id => ({ closest: () => ({ dataset: { actorId: id } }) });
const firstImport = () => { engine.state.plan = { ok: true, status: "OK", mode: "firstImport" }; };

test("gate: before the first import the window is on its sections, with the campaigns and the linked characters read", async () => {
  firstImport();
  const app = await opened();
  assert.deepEqual([app._s.stage, app._s.gate, app._s.section], ["main", "import", "todo"]);
  assert(app.html.includes("jn-rail"));
  assert(requests.some(request => request.url.endsWith("/campaigns")) && requests.some(request => request.url.endsWith("/characters/lookup")));
  assert.equal(app.lastContext.bar.refresh, true);
  assert.equal(app.lastContext.bar.campaign.options.length, 2, "the campaign picker is there");
});

test("gate: « À traiter » and « Articles » show the first import screen with « Importer le monde » as the one primary; the manifest is not read", async () => {
  firstImport();
  const app = await opened();
  for (const section of ["todo", "articles"]) {
    if (app._s.section !== section) await goTo(app, section);
    assert(importScreen(app.html), `${section}: the import screen`);
    assert.deepEqual(bright(app.html), ["importWorld"]);
    assert(has(app.html, FR("sync.first.button")) && has(app.html, FR("sync.first.nothingSent")));
    assert(!app.html.includes("jn-todo") && !app.html.includes("jn-articles"));
  }
  assert(!engine.calls.some(call => call[0] === "loadFullManifest"), "« Articles » does not read the manifest before the import");
  assert.equal(app.lastContext.rail.find(item => item.section === "todo").count, "");
  assert.equal(app.lastContext.rail.find(item => item.section === "articles").count, "");
  await app._importOptions();
  assert(has(app.html, FR("sync.options.includeSecrets")), "the secrets link and its back toggle still work");
  await app._importOptions();
  assert(importScreen(app.html));
});

test("gate: « Personnages » is usable before the first import and shows no import screen: send, create, link, unlink, sync all", async () => {
  firstImport();
  addActor(env, "free", { name: "Sefa", linked: false });
  const app = await opened();
  await goTo(app, "characters");
  assert(!importScreen(app.html) && !jobScreen(app.html));
  assert.deepEqual(bright(app.html), ["syncAll"]);
  assert(app.html.includes('data-action="sync"') && app.html.includes('data-action="create"') && app.html.includes('data-action="link"'));
  requests.length = 0;
  await app._sendCharacter(null, sendTarget("aldric"));
  assert(requests.some(request => /\/characters\/atlas-aldric/.test(request.url)), "the character was pushed");
  assert(getLink(env.actors.get("aldric")).syncedAtUtc);
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.synced"));
  await app._syncAll();
  assert(app.lastContext.footer.note.length > 0);
  await app._createCharacter(null, sendTarget("free"));
  assert.equal(app._s.stage, "main");
  await app._unlinkCharacter(null, sendTarget("aldric"));
  assert.equal(getLink(env.actors.get("aldric")), null, "unlinked");
  await app._linkCharacter(null, sendTarget("free"));
  assert.equal(app._s.gate, "import", "still before the import");
});

test("gate: the campaign can be picked before the first import, and the choice is saved", async () => {
  firstImport();
  const app = await opened();
  await app._onChange({ target: { dataset: { control: "campaign" }, value: "other" } });
  assert.equal(env.settings.get("atlasCampaignId"), "other");
  assert.equal(app.lastContext.bar.campaign.options.find(option => option.id === "other").selected, true);
});

test("gate: an actor place opens « Personnages » on that row before the first import; a journal place shows the import screen without reading the manifest", async () => {
  firstImport();
  const app = await opened({ place: { section: "characters", actorId: "aldric" } });
  assert.equal(app._s.section, "characters");
  assert.deepEqual(app._selected, { kind: "actor", id: "aldric" });
  assert(!importScreen(app.html));
  await app.close(); AtlasSyncApp.instance = null;
  const second = await opened({ place: { section: "todo", journalId: "J1" } });
  assert.equal(second._s.section, "todo");
  assert(importScreen(second.html));
  second._place = { section: "articles", entryId: "e1" };
  await second._applyPlace();
  assert.equal(second._s.section, "articles");
  assert(importScreen(second.html));
  assert(!engine.calls.some(call => call[0] === "loadFullManifest"));
});

test("gate: the rail counts nothing for « À traiter » and « Articles » behind the import screen, and the characters keep their count", async () => {
  firstImport();
  const app = await opened();
  assert.equal(app.lastContext.rail.find(item => item.section === "todo").count, "");
  assert.equal(app.lastContext.rail.find(item => item.section === "characters").count, 1);
});

test("gate: « Tout revérifier » is not offered before the first import, in the header, in the options or by the action", async () => {
  firstImport();
  const app = await opened();
  assert(!app._getHeaderControls().some(control => control.action === "recheckAll"));
  assert(app._getHeaderControls().some(control => control.action === "copyReport"));
  await goTo(app, "options");
  assert(!app.html.includes('data-action="recheckAll"'));
  await app._recheckAll();
  assert(!engine.calls.some(call => call[0] === "startImport"), "nothing reads the world around the duplicates check");
  assert.equal(app._s.gate, "import");
});

test("gate: « Options » and « File d'attente » work before the first import; the secrets switch only saves the setting and refreshes the summary", async () => {
  firstImport();
  const app = await opened();
  await goTo(app, "queue");
  assert(!importScreen(app.html));
  await goTo(app, "options");
  assert(has(app.html, FR("sync.options.includeSecrets")));
  engine.state.secrets = { ok: true, status: "OK", started: false };
  engine.state.summary = { ...engine.state.summary, includeSecrets: true };
  await app._onChange({ target: { dataset: { control: "includeSecrets" }, type: "checkbox", checked: true } });
  assert.deepEqual(engine.calls.find(call => call[0] === "setIncludeSecrets"), ["setIncludeSecrets", true]);
  assert.equal(app._s.gate, "import");
  assert.equal(app._s.summary.includeSecrets, true);
  assert(!engine.calls.some(call => call[0] === "startImport"));
});

for (const [name, job] of [["running", { jobId: "job-1", state: "running", done: 10, total: 480, kind: "import" }],
  ["stopped", { jobId: "job-1", state: "failed", done: 212, total: 480, failure: { code: "STORAGE" }, error: "STORAGE", resumable: true, kind: "import" }]]) {
  test(`gate: with a ${name} job « À traiter » and « Articles » show it with its footer; « Personnages » stays usable; recheck is unavailable`, async () => {
    engine.state.job = job;
    const app = await opened();
    assert.deepEqual([app._s.stage, app._s.gate], ["main", "job"]);
    for (const section of ["todo", "articles"]) {
      if (app._s.section !== section) await goTo(app, section);
      assert(jobScreen(app.html), `${section}: the job screen`);
      assert(app.html.includes(name === "running" ? 'data-action="cancelJob"' : 'data-action="retryJob"'));
    }
    assert(!engine.calls.some(call => call[0] === "loadFullManifest"));
    await goTo(app, "characters");
    assert(!jobScreen(app.html) && !importScreen(app.html));
    assert.deepEqual(bright(app.html), ["syncAll"]);
    requests.length = 0;
    await app._sendCharacter(null, sendTarget("aldric"));
    assert(requests.some(request => /\/characters\/atlas-aldric/.test(request.url)));
    assert(!app._getHeaderControls().some(control => control.action === "recheckAll"));
    await goTo(app, "options");
    assert(!app.html.includes('data-action="recheckAll"'));
    await app._recheckAll();
    assert(!engine.calls.some(call => call[0] === "startImport"));
  });
}

test("gate: a recheck started from the routine lists puts the job in front of « À traiter » only", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  assert.equal(app._s.gate, null);
  await app._recheckAll();
  assert.equal(app._s.gate, "job");
  assert(jobScreen(app.html));
  await goTo(app, "characters");
  assert(!jobScreen(app.html));
});

test("gate: the end of a job reloads softly on the section the GM is in", async () => {
  engine.state.job = { jobId: "job-1", state: "running", done: 5, total: 10, kind: "import" };
  engine.state.rows = sampleRows();
  const app = await opened();
  await goTo(app, "options");
  engine.state.job = { jobId: "job-1", state: "done", done: 10, total: 10, kind: "import" };
  engine.emit();
  await tick();
  assert.deepEqual([app._s.gate, app._s.section, app._s.stage], [null, "options", "main"]);
});

test("gate: a job that ends during a character send waits for the send; the window keeps its state and the result note", async () => {
  engine.state.job = { jobId: "job-1", state: "running", done: 5, total: 10, kind: "import" };
  const app = await opened();
  await goTo(app, "characters");
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const fetchBefore = globalThis.fetch;
  globalThis.fetch = async (url, options) => { if (/\/characters\/atlas-aldric/.test(url)) await held; return fetchBefore(url, options); };
  const sending = app._sendCharacter(null, sendTarget("aldric"));
  await tick();
  assert.equal(app._busy, true);
  const loads = () => engine.calls.filter(call => call[0] === "context").length;
  const before = loads();
  engine.state.job = { jobId: "job-1", state: "done", done: 10, total: 10, kind: "import" };
  engine.emit();
  await tick();
  assert.equal(loads(), before, "no reload while the send runs");
  assert.equal(app._s.stage, "main");
  assert.equal(app._reloadPending, true);
  release();
  await sending;
  await tick(); await tick();
  assert.equal(loads(), before + 1, "reloaded once the send ended");
  assert.equal(app._reloadPending, false);
  assert.equal(app._s.gate, null);
  assert.equal(app._s.section, "characters");
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.synced"), "the result note survives the reload");
});

// ── what a pending job holds: the world, the secrets setting, and the reloads that wait for a send ──

const runningJob = { jobId: "job-1", state: "running", done: 5, total: 10, kind: "import" };
const doneJob = { jobId: "job-1", state: "done", done: 10, total: 10, kind: "import" };
const contexts = () => engine.calls.filter(call => call[0] === "context").length;
const holdFetch = pattern => {
  const before = globalThis.fetch; let release;
  const held = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async (url, options) => { if (pattern.test(url)) await held; return before(url, options); };
  return release;
};

test("job: while a job is pending the world picker gives way to the world's name, the campaign picker stays, and choosing a world changes nothing", async () => {
  engine.state.job = runningJob;
  const app = await opened();
  assert.equal(app.lastContext.bar.worlds, null);
  assert(app.html.includes("Althar") && !app.html.includes('data-control="world"'));
  assert(app.html.includes('data-control="campaign"'));
  await app._chooseWorld("world-2");
  assert(!engine.calls.some(call => call[0] === "chooseWorld"));
  assert.equal(env.settings.get("atlasWorldId"), "world-1");
});

test("job: a job that failed for good holds nothing: the world picker is back", async () => {
  engine.state.job = { jobId: "job-1", state: "failed", done: 2, total: 10, failure: { code: "STORAGE" }, error: "STORAGE", resumable: false, kind: "import" };
  const app = await opened();
  assert.equal(app._s.gate, "job");
  assert(app.html.includes('data-control="world"'));
});

test("job: the secrets box is disabled while a job is pending, and a change asks nothing and writes nothing; it works before the first import", async () => {
  engine.state.job = runningJob;
  const app = await opened();
  await goTo(app, "options");
  assert(/data-control="includeSecrets"[^>]*disabled/.test(app.html));
  await app._onChange({ target: { dataset: { control: "includeSecrets" }, type: "checkbox", checked: true } });
  assert.deepEqual(env.dialogs, [], "no dialog");
  assert(!engine.calls.some(call => call[0] === "setIncludeSecrets"));
  assert.equal(env.settings.get("atlasIncludeSecrets"), false);
  await app.close(); AtlasSyncApp.instance = null; engine.state.job = null; engine.calls.length = 0;
  firstImport();
  const free = await opened();
  await goTo(free, "options");
  assert(!/data-control="includeSecrets"[^>]*disabled/.test(free.html));
  engine.state.secrets = { ok: true, status: "OK", started: false };
  await free._onChange({ target: { dataset: { control: "includeSecrets" }, type: "checkbox", checked: true } });
  assert(engine.calls.some(call => call[0] === "setIncludeSecrets"));
});

test("job: cancelling a job while a character send runs waits for the send before reloading", async () => {
  engine.state.job = runningJob;
  const app = await opened();
  await goTo(app, "characters");
  const release = holdFetch(/\/characters\/atlas-aldric/);
  const sending = app._sendCharacter(null, sendTarget("aldric"));
  await tick();
  const before = contexts();
  await app._cancelJob();
  assert.equal(contexts(), before, "no reload during the send");
  assert.equal(app._reloadPending, true);
  assert.equal(app._busy, true);
  release();
  await sending; await tick(); await tick();
  assert.equal(contexts(), before + 1);
  assert.equal(app._s.gate, null);
  assert.equal(app.lastContext.footer.note, FR("atlas.notify.synced"));
});

test("job: a job that ends while « Importer le monde » is answering leaves no job screen over a finished job", async () => {
  firstImport();
  const app = await opened();
  engine.startImport = async options => {
    engine.calls.push(["startImport", options]);
    engine.state.job = runningJob; engine.emit();
    engine.state.job = doneJob; engine.emit();
    engine.state.plan = { ok: true, status: "OK", mode: "routine" };
    return { ok: true, status: "OK", jobId: "job-1" };
  };
  await app._importWorld();
  await tick(); await tick();
  assert.equal(app._s.gate, null);
  assert.equal(app._reloadPending, false);
  assert(!jobScreen(app.html));
});

test("job: a job that ends while a load is reading is answered by one more load, and no more", async () => {
  engine.state.job = runningJob;
  const app = await opened();
  const before = contexts();
  const before_fetch = globalThis.fetch;
  let flipped = false;
  globalThis.fetch = async (url, options) => {
    if (!flipped && url.endsWith("/campaigns")) { flipped = true; engine.state.job = doneJob; engine.emit(); }
    return before_fetch(url, options);
  };
  await app.load(null, null, { soft: true });
  await tick(); await tick();
  assert.equal(contexts() - before, 2, "the load and the one it asked for");
  assert.equal(app._s.gate, null);
  assert.equal(app._reloadPending, false);
});

test("job: the automatic choice of the only world is refused while a job is pending: said once, never reported as chosen", async () => {
  env.settings.set("atlasWorldId", "");
  engine.state.job = { jobId: "job-1", state: "failed", done: 2, total: 10, error: "STORAGE", resumable: true, kind: "import" };
  const app = await opened();
  assert.equal(app._s.stage, "blocked");
  assert.equal(engine.calls.filter(call => call[0] === "chooseWorld").length, 1, "asked once, no loop");
  assert.equal(env.settings.get("atlasWorldId"), "");
  assert(app.html.includes(FR("sync.job.pill")));
});
