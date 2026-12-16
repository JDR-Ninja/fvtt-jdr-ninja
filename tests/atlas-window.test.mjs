// The all-in-one Atlas sync window, every state of the eleven mocks (S1 to S11) reached with a fake engine. The window
// takes its engine from `window/engine.js`, which these tests replace; the fake Foundry renders the real templates.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createEnv, fakeEngine, sampleRows, articleRow, FR, WORLD } from "./atlas-window-fixture.mjs";

const env0 = createEnv();
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { setAtlasEngineProvider } = await import("../scripts/atlas/window/engine.js");
const { cancelAtlasRequests, AtlasApi } = await import("../scripts/atlas/api.js");
void env0;

const originalFetch = globalThis.fetch;
let env, engine, apps;
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });

beforeEach(() => {
  env = createEnv(); engine = fakeEngine(); apps = [];
  setAtlasEngineProvider(() => engine);
  AtlasSyncApp.instance = null;
  globalThis.fetch = async () => reply({ ok: true, tokenKind: "foundry", account: "Miguel", entitled: true });
});
afterEach(async () => {
  for (const app of apps) await app.close();
  setAtlasEngineProvider(); cancelAtlasRequests(); globalThis.fetch = originalFetch;
});

/** A window opened as `open()` leaves it: rendered, then loaded. */
async function opened({ before } = {}) {
  const app = new AtlasSyncApp();
  apps.push(app);
  before?.(app);
  await app.render();
  await app.load();
  return app;
}
const bright = html => [...html.matchAll(/<button[^>]*class="bright"[^>]*data-action="(\w+)"[^>]*>/g)].map(match => match[1]);
const brightDisabled = html => /<button[^>]*class="bright"[^>]*data-action="\w+"[^>]*disabled/.test(html);
const flat = html => html.replace(/\s+/g, " ");
const has = (html, text) => flat(html).includes(Handlebars_escape(text));
const Handlebars_escape = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/`/g, "&#x60;").replace(/=/g, "&#x3D;");
const pill = (html, level, label) => flat(html).match(new RegExp(`jn-pill--${level}"[^>]*><i [^>]*></i> ${Handlebars_escape(label).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</span>`));

/** The rule of every window: one primary button at most, whatever the state. */
function onePrimary(html, expected) {
  const found = bright(html);
  assert(found.length <= 1, `at most one primary button, found ${found.join(", ")}`);
  if (expected !== undefined) assert.deepEqual(found, expected);
}

// ── S1: connect ─────────────────────────────────────────────────────────────

test("S1: no account saved shows the heading, the sentence of what one approval grants and one primary button, with no header and no list", async () => {
  env.settings.set("accountToken", "");
  const app = await opened();
  assert.equal(app._s.stage, "connect");
  const html = app.html;
  assert(has(html, FR("sync.connect.heading")));
  assert(has(html, FR("sync.connect.grants")));
  onePrimary(html, ["pair"]);
  assert(has(html, FR("account.connect")));
  assert(!html.includes("jn-atlas-bar") && !html.includes("jn-rail"), "nothing is known yet: no header, no rail");
  assert(!html.includes('name="accountOrigin"') && !html.includes("type=\"url\""), "no site address field");
  assert(!engine.calls.some(call => call[0] === "context"), "no request before an account");
});

test("S1: a refused token reads « Reconnectez votre compte » with the same button", async () => {
  engine.state.context = { ok: false, status: "INVALID_TOKEN" };
  const app = await opened();
  assert.equal(app._s.stage, "connect");
  assert(has(app.html, FR("sync.connect.reconnect")));
  onePrimary(app.html, ["pair"]);
  engine.state.context = { ok: false, status: "WRONG_DEVICE_KIND" };
  await app.load();
  assert(has(app.html, FR("sync.connect.reconnect")));
});

test("S1: the code and link come from the shared pairing component, with « Annuler » and no other primary button; closing cancels", async () => {
  env.settings.set("accountToken", "");
  const app = await opened();
  let cancelled = 0;
  app._flow.cancel = () => { cancelled++; };
  Object.assign(app._flow, { active: true, challenge: { userCode: "KTRW-4829", verificationUrl: "https://www.jdr.ninja/appareil?code=KTRW-4829" } });
  await app.render();
  const html = app.html;
  assert(html.includes("KTRW-4829") && html.includes(Handlebars_escape("https://www.jdr.ninja/appareil?code=KTRW-4829")));
  assert(has(html, FR("pairing.open")) && has(html, FR("pairing.waiting")));
  assert(has(html, FR("sync.connect.instruction")), "the window's own instruction goes through the component");
  assert(has(html, FR("sync.connect.grants")), "the grants sentence is the component's, once");
  assert.equal(flat(html).split(Handlebars_escape(FR("sync.connect.grants"))).length - 1, 1);
  onePrimary(html, []);
  assert(html.includes('data-action="cancelPairing"'));
  app._cancelPairing();
  await app.close();
  assert.equal(cancelled, 2, "the cancel button and closing the window both cancel");
});

test("S1: a successful pairing in place loads the window", async () => {
  env.settings.set("accountToken", "");
  const app = await opened();
  app._flow.connections = { pairAccount: async ({ onChallenge }) => {
    await onChallenge({ userCode: "KTRW-4829", verificationUrl: "https://www.jdr.ninja/appareil" });
    env.settings.set("accountToken", "new-token");
    return { ok: true };
  } };
  await app._pair();
  assert.equal(app._s.stage, "main");
  assert(has(app.html, FR("sync.rail.todo")));
  app._flow.connections = { pairAccount: async () => ({ ok: false, reason: "denied" }) };
  env.settings.set("accountToken", "");
  await app.load();
  await app._pair();
  assert.equal(app._s.stage, "connect");
  assert(has(app.html, FR("error.denied")), "a denial shows its sentence, as in Connections");
});

// ── S2: Atlas switched off ──────────────────────────────────────────────────

test("S2: Atlas off shows « Désactivé », the account, the two facts and one button that writes the same world setting", async () => {
  env.settings.set("atlasEnabled", false);
  const app = await opened();
  assert.equal(app._s.stage, "enable");
  const html = app.html;
  assert(pill(html, "neutral", FR("panel.state.disabled")));
  assert(has(html, FR("sync.header.account").replace("{name}", "Miguel")));
  assert(has(html, FR("sync.enable.heading")) && has(html, FR("sync.enable.text")));
  onePrimary(html, ["enable"]);
  assert(!html.includes('data-control="world"'));
  assert.equal(engine.calls.filter(call => call[0] === "context").length, 0, "nothing is asked of Atlas while it is off");
});

test("S2: switching Atlas on keeps the window open although the switch's own hook closes it, then loads", async () => {
  env.settings.set("atlasEnabled", false);
  const app = await opened();
  env.setHook = key => { if (key === "atlasEnabled") void app.close(); };
  await app._enable();
  assert.equal(env.settings.get("atlasEnabled"), true);
  assert.equal(app._closed, false);
  assert.equal(app._s.stage, "main");
  env.setHook = null;
  await app.close();
  assert.equal(app._closed, true, "a later close is a close");
});

// ── S3: world and first import ──────────────────────────────────────────────

test("S3: no Atlas world on the account says so and links to the site", async () => {
  engine.state.context = { ok: true, status: "noWorld", account: { displayName: "Miguel" }, worlds: [], world: null };
  const app = await opened();
  assert.equal(app._s.stage, "world");
  assert(has(app.html, FR("sync.noWorld")) && has(app.html, FR("sync.noWorldLink")));
  onePrimary(app.html, []);
});

test("S3: several worlds and none chosen shows the picker; choosing one asks first when journals are linked to another world", async () => {
  env.settings.set("atlasWorldId", "");
  const other = { ...WORLD, id: "world-2", title: "Brume" };
  engine.state.context = { ok: true, status: "ok", account: { displayName: "Miguel" }, worlds: [WORLD, other], world: null };
  const app = await opened();
  assert.equal(app._s.stage, "world");
  assert(app.html.includes(`<option value="">${FR("sync.header.pickWorld")}</option>`));
  assert(has(app.html, "Monde : Althar") && has(app.html, "Monde : Brume"));
  assert(pill(app.html, "success", FR("panel.state.active")));
  engine.state.impact = 3; env.answers.push(false);
  await app._chooseWorld("world-2");
  assert.equal(env.dialogs.length, 1);
  assert.equal(env.dialogs[0].window.title, FR("sync.header.changeWorldTitle"));
  assert(env.dialogs[0].content.includes(FR("sync.header.changeWorldText").replace(/'/g, "&#39;")));
  assert.equal(engine.calls.filter(call => call[0] === "chooseWorld").length, 0, "declined: nothing changes");
  env.answers.push(true);
  engine.state.plan = { ok: true, status: "OK", mode: "firstImport" };
  await app._chooseWorld("world-2");
  assert.deepEqual(engine.calls.find(call => call[0] === "chooseWorld"), ["chooseWorld", "world-2"]);
  assert.equal(env.settings.get("atlasCampaignId"), "", "the campaign belongs to a world: forgotten");
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "import"]);
});

test("S3: one world is preselected, and the first import shows its summary with one primary button", async () => {
  env.settings.set("atlasWorldId", "");
  engine.state.plan = { ok: true, status: "OK", mode: "firstImport" };
  const app = await opened();
  assert.deepEqual(engine.calls.find(call => call[0] === "chooseWorld"), ["chooseWorld", "world-1"]);
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "import"]);
  const html = app.html;
  assert(has(html, FR("sync.first.heading").replace("{name}", "Althar")));
  assert(has(html, FR("sync.first.articles").replace("{count}", "480").replace("{drafts}", "14")));
  assert(has(html, FR("sync.first.secretsOff").replace("{count}", "38")));
  assert(has(html, FR("sync.first.durationText").replace("{minutes}", "6")));
  assert(has(html, FR("sync.first.folderText").replace("{name}", "Althar")));
  assert(has(html, FR("sync.first.nothingSent")));
  onePrimary(html, ["importWorld"]);
  assert(has(html, FR("sync.first.button")));
  assert(html.includes("jn-rail"), "the window is on its sections: the first import stands in front of two of them only");
  assert(!html.includes("jn-todo") && !html.includes("jn-articles"), "no list before the first import");
});

test("S3: the duplicates check lists the matching journals with « Lier » preselected, and « Importer le monde » sends the answers", async () => {
  engine.state.plan = { ok: true, status: "OK", mode: "firstImport" };
  engine.state.summary.duplicates = [
    { entryId: "e1", title: "La Cité d'Althar", entryType: "Place", candidates: [{ journalId: "J1", folderName: "Lieux" }], defaultChoice: { mode: "link", journalId: "J1" } },
    { entryId: "e2", title: "Guilde des Lames", entryType: "Faction", candidates: [{ journalId: "J2", folderName: null }, { journalId: "J2b", folderName: "Divers" }], defaultChoice: { mode: "link", journalId: "J2" } }
  ];
  const app = await opened();
  const html = app.html;
  assert(has(html, FR("sync.first.duplicates").replace("{count}", "2")));
  assert(has(html, FR("sync.first.duplicateHint")));
  assert(html.includes('<option value="link:J1" selected>'), "the default is « Lier ce journal à l'article »");
  assert(has(html, `${FR("sync.first.duplicateLink")} · ${FR("sync.first.noFolder")}`) && has(html, `${FR("sync.first.duplicateLink")} · ${FR("sync.first.inFolder").replace("{name}", "Divers")}`));
  await app._onChange({ target: { dataset: { control: "duplicate", id: "e1" }, value: "create" } });
  await app._importWorld();
  const [, options] = engine.calls.find(call => call[0] === "startImport");
  assert.deepEqual(options.duplicateChoices, { e1: { mode: "create" }, e2: { mode: "link", journalId: "J2" } });
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "job"]);
});

test("S3: a refused start says why; the cooldown names the wait", async () => {
  engine.state.plan = { ok: true, status: "OK", mode: "firstImport" };
  const app = await opened();
  engine.state.startImport = { ok: false, status: "BULK_COOLDOWN", retryAfterMs: 24 * 60000 };
  await app._importWorld();
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "import"]);
  assert(has(app.html, FR("sync.options.recheckWait").replace("{minutes}", "24")));
  engine.state.startImport = { ok: false, status: "NETWORK_ERROR" };
  await app._importWorld();
  assert(has(app.html, FR("atlas.status.NETWORK_ERROR")));
});

test("S3: the secrets line opens the options in place, the switch there changes only the setting, and the summary is read again", async () => {
  engine.state.plan = { ok: true, status: "OK", mode: "firstImport" };
  const app = await opened();
  await app._importOptions();
  assert(has(app.html, FR("sync.options.includeSecrets")) && has(app.html, FR("sync.options.secretsWarning")));
  assert(!app.html.includes('data-action="recheckAll"'), "nothing to read again before the first import");
  onePrimary(app.html, ["importWorld"]);
  engine.state.secrets = { ok: true, status: "OK", started: false };
  engine.state.summary = { ...engine.state.summary, includeSecrets: true };
  await app._onChange({ target: { dataset: { control: "includeSecrets" }, type: "checkbox", checked: true } });
  assert.deepEqual(engine.calls.find(call => call[0] === "setIncludeSecrets"), ["setIncludeSecrets", true]);
  assert.equal(app._s.gate, "import", "no job: the import itself reads with the new setting");
  await app._importOptions();
  assert(has(app.html, FR("sync.first.secretsOn")));
});

// ── S4: the job ─────────────────────────────────────────────────────────────

test("S4: a queued job shows its position and an empty bar, a running one its progress and the time left, with « Annuler l'importation » and no primary button", async () => {
  engine.state.job = { jobId: "job-1", state: "queued", position: 2, done: 0, total: 0, kind: "import" };
  const app = await opened();
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "job"]);
  let html = app.html;
  assert(pill(html, "info", FR("sync.job.pill")));
  assert(has(html, FR("sync.job.waiting").replace("{position}", "2")));
  assert(html.includes('aria-valuenow="0"'));
  assert(has(html, FR("sync.job.canClose")));
  onePrimary(html, []);
  assert(html.includes('data-action="cancelJob"') && has(html, FR("sync.job.cancel")));
  engine.state.job = { jobId: "job-1", state: "running", position: 0, done: 125, total: 480, minutesLeft: 4, kind: "import" };
  engine.emit(); await Promise.resolve(); await Promise.resolve();
  html = app.html;
  assert(has(html, FR("sync.job.progress").replace("{done}", "125").replace("{total}", "480")));
  assert(has(html, FR("sync.job.remaining").replace("{minutes}", "4")));
  assert(html.includes('aria-valuenow="26"'));
});

test("S4: the job goes on in the engine with the window closed: closing leaves it, reopening shows it again", async () => {
  engine.state.job = { jobId: "job-1", state: "running", position: 0, done: 10, total: 480, kind: "import" };
  env.settings.set("atlasLiveJobId", "job-1");
  const first = await opened();
  await first.close();
  assert(!engine.calls.some(call => call[0] === "cancelJob"), "closing never cancels the job");
  assert.equal(engine.listeners.size, 0, "the closed window stops listening");
  AtlasSyncApp.instance = null;
  engine.state.job = null;
  engine.follow = () => { engine.calls.push(["follow"]); engine.state.job = { jobId: "job-1", state: "running", done: 10, total: 480, kind: "import" }; return Promise.resolve(null); };
  const second = await opened();
  assert.deepEqual([second._s.stage, second._s.gate], ["main", "job"]);
  assert(engine.calls.some(call => call[0] === "follow"), "a job saved with the world and not followed yet is followed");
});

test("S4: the end of the job moves the window to « À traiter », and « Annuler l'importation » leaves it", async () => {
  engine.state.job = { jobId: "job-1", state: "running", done: 5, total: 10, kind: "import" };
  engine.state.rows = sampleRows();
  const app = await opened();
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "job"]);
  engine.state.job = { jobId: "job-1", state: "done", done: 10, total: 10, kind: "import" };
  engine.emit();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(app._s.stage, "main");
  engine.state.job = { jobId: "job-2", state: "queued", position: 1, kind: "recheck" };
  engine.emit(); await Promise.resolve(); await Promise.resolve();
  assert.equal(app._s.gate, "job", "a re-check started elsewhere shows as the same screen");
  await app._cancelJob();
  assert(engine.calls.some(call => call[0] === "cancelJob"));
  assert.equal(app._s.stage, "main");
});

test("S4: a failed job shows « Erreur », what was received, and « Réessayer », which reads the package again when it can and starts over when not", async () => {
  engine.state.job = { jobId: "job-1", state: "failed", done: 212, total: 480, failure: { code: "STORAGE" }, error: "STORAGE", resumable: true, kind: "import" };
  const app = await opened();
  const html = app.html;
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "job"]);
  assert(pill(html, "error", FR("panel.state.error")));
  assert(has(html, FR("sync.job.stopped").replace("{name}", "Althar").replace("{done}", "212").replace("{total}", "480")));
  onePrimary(html, ["retryJob"]);
  assert(has(html, FR("button.retry")));
  await app._retryJob();
  assert(engine.calls.some(call => call[0] === "resume"));
  engine.state.job = { jobId: "job-1", state: "failed", done: 212, total: 480, failure: { code: "INTERRUPTED" }, resumable: false, kind: "import" };
  await app._retryJob();
  assert(engine.calls.some(call => call[0] === "startImport"));
});

// ── S5 and S10: « À traiter » ───────────────────────────────────────────────

test("S5: every state of the table has its pill and its action, a reason sits under the row, and the new journals share one control", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  assert.equal(app._s.stage, "main");
  const html = app.html;
  assert(pill(html, "error", FR("sync.state.both")) && pill(html, "info", FR("sync.state.siteNewer")) && pill(html, "success", FR("sync.state.foundryNewer")));
  assert(pill(html, "warning", FR("sync.state.cannotSend")) && pill(html, "neutral", FR("sync.state.newInFoundry")));
  assert(pill(html, "success", FR("panel.state.active")), "the working state is « Actif »");
  assert(has(html, FR("sync.row.bothDetail").replace("{siteDate}", "27 nov. 2026, 23:02").replace("{foundryDate}", "28 nov. 2026, 14:15")) || has(html, FR("sync.row.bothDetail").slice(0, 8)));
  assert(has(html, FR("sync.action.choose")) && has(html, FR("sync.action.keepSite")) && has(html, FR("sync.action.keepFoundry")));
  assert(has(html, FR("sync.action.seeBelow")) && has(html, FR("sync.refusal.secretNotAllowed")), "a row that cannot go says why and how out");
  assert(has(html, FR("sync.warn.pagesMerged").replace("{count}", "3")), "a change the conversion makes is shown before");
  assert(has(html, FR("sync.row.newGroup")) && has(html, FR("sync.row.newAccess")));
  assert(html.includes('<option value="draft" selected>'), "preset to the default of the options");
  assert(!html.includes('<option value="gmSecret"'), "« Secret du MJ » only while the secrets are included");
  const order = ["La Cité d'Althar", "Guilde des Lames", "Le Pont brisé", "Journal de bord", "Notes de voyage"].map(title => html.indexOf(title));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "choice first, then receive, then send, the new ones last");
  assert(html.includes('data-action="refresh"') && has(html, FR("atlas.app.refresh")));
  assert(has(html, FR("sync.header.lastSync").replace("{date}", "27 nov. 2026, 02:40")) || html.includes("jn-atlas-last"));
});

test("S5: the footer counts the ticked rows, « Synchroniser » waits for a choice, and a pick ticks or unticks its row", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  const footer = () => app.lastContext.footer;
  assert.equal(footer().note, FR("sync.footer.summary").replace("{receive}", "1").replace("{send}", "2").replace("{choose}", "1"));
  assert.equal(footer().primary.disabled, true, "a ticked row still reads « À choisir »");
  assert(brightDisabled(app.html));
  onePrimary(app.html, ["syncTodo"]);
  await app._onChange({ target: { dataset: { control: "rowAction", id: "article:both" }, value: "keepFoundry" } });
  assert.equal(footer().primary.disabled, false);
  assert.equal(footer().note, FR("sync.footer.summary").replace("{receive}", "1").replace("{send}", "3").replace("{choose}", "0"));
  await app._onChange({ target: { dataset: { control: "rowAction", id: "journal:J6" }, value: "send" } });
  assert.equal(app.lastContext.todo.fresh.find(row => row.id === "journal:J6").ticked, true, "choosing « Envoyer » ticks the merged-pages row");
  await app._onChange({ target: { dataset: { control: "rowAction", id: "journal:J6" }, value: "ignore" } });
  assert.equal(app.lastContext.todo.fresh.find(row => row.id === "journal:J6").ticked, false);
  await app._onChange({ target: { dataset: { control: "tick", id: "article:site" }, type: "checkbox", checked: false } });
  assert.equal(footer().note, FR("sync.footer.summary").replace("{receive}", "0").replace("{send}", "3").replace("{choose}", "0"));
});

test("S5: « Synchroniser » sends the ticked rows with the shared state of the new articles, shows each result as it comes, and reports in the window", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  await app._onChange({ target: { dataset: { control: "rowAction", id: "article:both" }, value: "keepSite" } });
  await app._onChange({ target: { dataset: { control: "freshAccess" }, value: "members" } });
  const seen = [];
  const draw = app.render.bind(app);
  app.render = async () => { await draw(); if (app._run) seen.push(app.lastContext.footer.progress); return app; };
  await app._syncTodo();
  const [, sent] = engine.calls.find(call => call[0] === "sync");
  assert.deepEqual(sent, [["article:both", "keepSite", null], ["article:site", "receive", null], ["article:fnd", "send", null], ["journal:J5", "send", "members"]]);
  assert(seen.some(text => text?.includes(FR("atlas.notify.batchProgress").slice(0, 12))), "a progress line with « Annuler » while it runs");
  assert.equal(app._run, null);
  assert.equal(notesOf(app), FR("sync.queue.summary").replace("{received}", "2").replace("{sent}", "2"), "the result is reported in the window, not in a notification");
  assert.deepEqual(env.notices, []);
  assert.equal(app.lastContext.todo.rows.length, 1, "what was done is gone from the list");
});

const notesOf = app => app.lastContext.footer.note;

test("S5: a refused row keeps its result and its reason; a stop that is not about one row is told in the window", async () => {
  engine.state.rows = sampleRows().slice(1, 4);
  engine.state.syncResult = [{ rowId: "article:site", result: "received" }, { rowId: "article:fnd", result: "refused", refusal: { code: "VALIDATION_FAILED", kind: "site", status: "VALIDATION_FAILED" } }];
  const app = await opened();
  await app._syncTodo();
  assert(pill(app.html, "error", FR("sync.result.refused")));
  assert(has(app.html, FR("sync.refusal.validation")), "the reason stays under the row");
  assert.equal(notesOf(app), FR("sync.queue.refused").replace("{refused}", "1").replace("{total}", "2"));
  engine.sync = async () => ({ ok: false, status: "NETWORK_ERROR", results: [], summary: { received: 0, sent: 0, refused: 0, unchanged: 0, conflicts: 0, total: 0 }, rows: [] });
  engine.state.rows = sampleRows().slice(1, 3);
  await app.load();
  await app._syncTodo();
  assert.equal(notesOf(app), FR("atlas.status.NETWORK_ERROR"));
});

test("S5: « Supprimer le journal » is confirmed, « Retirer le lien » of a row too, and nothing is deleted by default", async () => {
  engine.state.rows = [articleRow({ entryId: "gone", title: "Vieille note", state: "deletedOnSite", action: "unlink", actions: ["unlink", "deleteJournal"], journalId: "J9" })];
  const app = await opened();
  assert(has(app.html, FR("sync.action.unlink")), "the default is to remove the link");
  env.answers.push(false);
  await app._onChange({ target: { dataset: { control: "rowAction", id: "article:gone" }, value: "deleteJournal" } });
  assert.equal(env.dialogs[0].window.title, FR("sync.action.deleteJournal"));
  assert.equal(app._edits.size, 0, "declined: the row keeps « Retirer le lien »");
  env.answers.push(true);
  await app._onChange({ target: { dataset: { control: "rowAction", id: "article:gone" }, value: "deleteJournal" } });
  assert.equal(app._edits.get("article:gone").action, "deleteJournal");
  env.answers.push(false);
  await app._unlinkRow(null, { dataset: { id: "article:gone" } });
  assert(!engine.calls.some(call => call[0] === "unlink"));
  env.answers.push(true);
  await app._unlinkRow(null, { dataset: { id: "article:gone" } });
  assert.deepEqual(engine.calls.find(call => call[0] === "unlink"), ["unlink", "J9"]);
});

test("S5: the row menu holds the four entries, exclusion goes through the engine, and the filters narrow the rows without a redraw", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  const html = app.html;
  for (const label of ["sync.row.menu.openJournal", "sync.row.menu.openAtlas", "sync.row.menu.exclude", "sync.action.unlink"]) assert(has(html, FR(label)), label);
  await app._excludeRow(null, { dataset: { id: "article:site" } });
  assert.deepEqual(engine.calls.find(call => call[0] === "excludeArticle"), ["excludeArticle", "site"]);
  await app._openJournal(null, { dataset: { id: "article:fnd" } });
  env.journals.set("J3", { sheet: { render: options => env.opened.push(["sheet", options]) } });
  await app._openJournal(null, { dataset: { id: "article:fnd" } });
  assert.deepEqual(env.opened.at(-1)[0], "sheet");
  await app._openArticle(null, { dataset: { id: "article:site" } });
  assert.equal(env.opened.at(-1)[0], "https://www.jdr.ninja/atlas/monde/althar/la-cite");
  await app._onChange({ target: { dataset: { control: "todoState" }, value: "siteNewer" } });
  app._onInput({ target: { dataset: { control: "todoSearch" }, value: "guilde" } });
  await app.render();
  assert.deepEqual(app.lastContext.todo.rows.map(row => row.title), ["Guilde des Lames"]);
  assert.equal(app.lastContext.todo.fresh.length, 0);
  assert.equal(app.lastContext.footer.note, FR("sync.footer.summary").replace("{receive}", "1").replace("{send}", "2").replace("{choose}", "1"), "the footer still counts every ticked row");
});

test("S5: a long list is never drawn whole: the first rows, then the rest on a click, and a filter looks through all of them", async () => {
  engine.state.rows = manyArticles(130).filter(row => row.state === "siteNewer").concat(Array.from({ length: 80 }, (_, i) => articleRow({ entryId: `n${i}`, title: `Nouveau ${i}`, state: "newOnSite", action: "receive", actions: ["receive", "ignore"] })));
  const app = await opened();
  const drawn = () => app.lastContext.todo.rows.length + app.lastContext.todo.fresh.length;
  assert.equal(drawn(), 50);
  assert(has(app.html, FR("sync.list.more").replace("{count}", String(app.lastContext.todo.remaining))));
  await app._moreTodo();
  assert.equal(drawn(), 100);
  app._onInput({ target: { dataset: { control: "todoSearch" }, value: "nouveau 79" } });
  await app.render();
  assert.deepEqual(app.lastContext.todo.rows.map(row => row.title), ["Nouveau 79"], "a row beyond the first page is found");
});

test("S10: nothing to do says what is true and what to do, and keeps the primary button in place, disabled", async () => {
  engine.state.rows = [];
  const app = await opened();
  const html = app.html;
  assert(has(html, FR("sync.empty.heading")) && has(html, FR("sync.empty.text")));
  assert(has(html, FR("sync.footer.nothing")));
  onePrimary(html, ["syncTodo"]);
  assert(brightDisabled(html));
  assert(has(html, FR("sync.rail.todo")) && flat(html).includes('jn-rail-count">0<'));
});

test("S5: the cursor the site no longer honours says where to go, and the rows are still listed", async () => {
  engine.state.rows = sampleRows();
  engine.state.plan = { ok: false, status: "CURSOR_EXPIRED", needsBulk: true };
  const app = await opened();
  assert.equal(app._s.stage, "main");
  assert(has(app.html, FR("sync.cursorExpired")));
});

// ── S7: « Articles » ────────────────────────────────────────────────────────

const manyArticles = count => Array.from({ length: count }, (_, i) => articleRow({ entryId: `a${i}`, title: `Article ${i}`, state: i % 3 ? "upToDate" : "siteNewer",
  action: i % 3 ? null : "receive", actions: i % 3 ? [] : ["receive", "ignore"], entryType: i % 2 ? "Place" : "Faction", access: ["draft", "members", "public", "gmSecret"][i % 4] }));

test("S7: « Articles » is a read-only list, paged: 500 rows are never drawn at once, and the rest loads on a click", async () => {
  engine.state.rows = manyArticles(120);
  const app = await opened();
  await app._section(null, { dataset: { section: "articles" } });
  assert(engine.calls.some(call => call[0] === "loadFullManifest"), "the whole list is asked only when the GM looks at it");
  let html = app.html;
  assert.equal(app.lastContext.articles.rows.length, 50);
  assert(has(html, FR("sync.list.more").replace("{count}", "70")));
  assert(has(html, FR("sync.access.column")) && has(html, FR("sync.access.public")));
  onePrimary(html, []);
  assert(has(html, FR("sync.footer.actionsHint")), "the actions are decided in « À traiter »");
  assert(!html.includes('data-control="tick"'), "no tick in a list for looking");
  await app._moreArticles();
  assert.equal(app.lastContext.articles.rows.length, 100);
  await app._onChange({ target: { dataset: { control: "articleType" }, value: "Faction" } });
  assert(app.lastContext.articles.rows.every(row => row.typeLabel === FR("sync.entryType.Faction")));
  app._onInput({ target: { dataset: { control: "articleSearch" }, value: "article 12" } });
  await app.render();
  assert(app.lastContext.articles.rows.length <= 11);
});

test("S7: « Exclu » and « Non inclus » rows are listed with their menu entry, and the access is plain text", async () => {
  engine.state.rows = [articleRow({ entryId: "x", title: "Carte des Marches", state: "excluded", entryType: "Map" }),
    articleRow({ entryId: "n", title: "L'Ordre du Voile", state: "notIncluded", access: "gmSecret", entryType: "Faction" }),
    articleRow({ entryId: "u", title: "Le Roi sans visage", state: "upToDate", access: "draft", entryType: "Character" })];
  const app = await opened();
  await app._section(null, { dataset: { section: "articles" } });
  const html = app.html;
  assert(pill(html, "neutral", FR("sync.state.excluded")) && pill(html, "neutral", FR("sync.state.notIncluded")) && pill(html, "neutral", FR("sync.state.upToDate")));
  assert(has(html, FR("sync.access.gmSecret")) && has(html, FR("sync.row.menu.include")), "an excluded row offers « Ne plus exclure »");
  await app._includeRow(null, { dataset: { id: "article:x" } });
  assert.deepEqual(engine.calls.find(call => call[0] === "includeArticle"), ["includeArticle", "x"]);
});

// ── S8: « File d'attente » ──────────────────────────────────────────────────

test("S8: the queue shows the live job with its position and « Annuler », then the history, with the reasons of a failed operation under the row", async () => {
  engine.state.rows = sampleRows();
  engine.state.queue = { live: { jobId: "j", state: "queued", position: 2, kind: "recheck" }, history: [
    { id: "h1", atUtc: "2026-11-27T02:40:11Z", kind: "sync", state: "done", received: 4, sent: 2, refused: 0, total: 6 },
    { id: "h2", atUtc: "2026-11-12T01:05:00Z", kind: "import", state: "done", articles: 480, seconds: 360 },
    { id: "h3", atUtc: "2026-11-10T03:12:00Z", kind: "sync", state: "error", received: 0, sent: 2, refused: 1, total: 3, failures: [{ id: "0198c4f1-aaaa-bbbb-cccc-000000000001", code: "VALIDATION_FAILED" }] }] };
  const app = await opened();
  await app._section(null, { dataset: { section: "queue" } });
  const html = app.html;
  assert(has(html, FR("sync.options.recheck")) && pill(html, "info", FR("panel.state.pending")));
  assert(has(html, FR("sync.queue.position").replace("{position}", "2")));
  assert(html.includes('data-action="cancelJob"'));
  assert(has(html, FR("sync.queue.summary").replace("{received}", "4").replace("{sent}", "2")));
  assert(has(html, FR("sync.queue.refused").replace("{refused}", "1").replace("{total}", "3")) && pill(html, "error", FR("panel.state.error")));
  assert(!html.includes("0198c4f1-aaaa"), "reasons stay closed until « Détail »");
  onePrimary(html, []);
  await app._queueDetail(null, { dataset: { id: "h3" } });
  assert(has(app.html, "0198c4f1-…") && has(app.html, FR("sync.refusal.validation")), "an id shortened and the code's sentence, never a title");
});

test("S8: with nothing live the queue says so and shows the history below", async () => {
  engine.state.rows = sampleRows();
  engine.state.queue = { live: null, history: [{ id: "h1", atUtc: "2026-11-27T02:40:11Z", kind: "sync", state: "done", received: 1, sent: 0, total: 1 }] };
  const app = await opened();
  await app._section(null, { dataset: { section: "queue" } });
  assert(has(app.html, FR("sync.queue.empty")) && has(app.html, FR("sync.queue.done")));
});

// ── S9: « Options » ─────────────────────────────────────────────────────────

test("S9: the options hold the exclusions, the state of a new article, the secrets switch with its warning always visible, « Tout revérifier » and the report", async () => {
  engine.state.rows = sampleRows();
  env.settings.set("atlasExclusions", { types: ["Map"], articles: [] });
  const app = await opened();
  await app._section(null, { dataset: { section: "options" } });
  const html = app.html;
  for (const key of ["sync.options.articles", "sync.options.excludedTypes", "sync.options.newArticles", "sync.options.newArticlesHint", "sync.options.secrets",
    "sync.options.includeSecrets", "sync.options.secretsWarning", "sync.options.recheck", "sync.options.recheckHint", "sync.options.characters", "sync.options.creation",
    "sync.options.claimableDefault", "sync.options.help", "sync.options.report", "sync.options.copyReport", "sync.options.reportHint"]) assert(has(html, FR(key)), key);
  assert(has(html, FR("sync.options.andMore").replace("{count}", "12")));
  assert(html.includes('role="switch"') && html.includes('data-control="includeSecrets"'));
  assert(!/data-control="includeSecrets"[^>]*checked/.test(html), "off by default");
  assert(/data-type="Map"[^>]*checked/.test(html) || /data-type="Map" checked/.test(html));
  onePrimary(html, []);
  await app._onChange({ target: { dataset: { control: "excludeType", type: "Place" }, type: "checkbox", checked: true } });
  assert.deepEqual(engine.calls.find(call => call[0] === "setTypeExcluded"), ["setTypeExcluded", "Place", true]);
  await app._onChange({ target: { dataset: { control: "newAccess" }, value: "members" } });
  assert.equal(env.settings.get("atlasNewArticleAccess"), "members");
  await app._onChange({ target: { dataset: { control: "newAccess" }, value: "banana" } });
  assert.equal(env.settings.get("atlasNewArticleAccess"), "members", "only the site's values");
  await app._onChange({ target: { dataset: { control: "claimable" }, type: "checkbox", checked: true } });
  assert.equal(env.settings.get("atlasMarkClaimable"), true);
});

test("S9: « Inclure les secrets » asks first and starts the bulk read; « Secret du MJ » joins the choices only while it is on", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  await app._section(null, { dataset: { section: "options" } });
  env.answers.push(false);
  await app._onChange({ target: { dataset: { control: "includeSecrets" }, type: "checkbox", checked: true } });
  assert.equal(env.dialogs[0].window.title, FR("sync.options.secretsConfirmTitle"));
  assert.equal(engine.calls.filter(call => call[0] === "setIncludeSecrets").length, 0, "declined: nothing changes");
  assert(!app.html.includes('<option value="gmSecret"'));
  env.answers.push(true);
  await app._onChange({ target: { dataset: { control: "includeSecrets" }, type: "checkbox", checked: true } });
  assert.deepEqual(engine.calls.find(call => call[0] === "setIncludeSecrets"), ["setIncludeSecrets", true]);
  assert.equal(app._s.gate, "job", "the bulk read shows as the import screen");
});

test("S9: « Inclure les secrets » refused by the site's one-hour rule says the wait, not a generic error", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  await app._section(null, { dataset: { section: "options" } });
  engine.state.secrets = { ok: false, status: "BULK_COOLDOWN", retryAfterMs: 41 * 60000 };
  env.answers.push(true);
  await app._onChange({ target: { dataset: { control: "includeSecrets" }, type: "checkbox", checked: true } });
  assert(has(app.html, FR("sync.options.recheckWait").replace("{minutes}", "41")), "the cooldown sentence");
  assert(!has(app.html, FR("atlas.status.UNKNOWN")), "not the generic error");
  assert(/data-action="recheckAll"[^>]*disabled/.test(app.html), "the answer of the site holds « Tout revérifier » too");
  engine.state.secrets = { ok: true, status: "OK" };
});

test("S9: « Tout revérifier » waits an hour: disabled with the wait said, and the site's cooldown holds it too", async () => {
  engine.state.rows = sampleRows();
  engine.state.queue = { live: null, history: [{ id: "h", atUtc: new Date(Date.now() - 24 * 60000).toISOString(), kind: "import", state: "done", articles: 3 }] };
  const app = await opened();
  await app._section(null, { dataset: { section: "options" } });
  assert(brightDisabled(app.html) === false);
  assert(/data-action="recheckAll"[^>]*disabled/.test(app.html));
  assert(/Possible à nouveau dans 3[56] min\./.test(flat(app.html)));
  await app._recheckAll();
  assert(!engine.calls.some(call => call[0] === "startImport"), "no request while the wait lasts");
  engine.state.queue = { live: null, history: [] };
  await app._recheckAll();
  assert.deepEqual(engine.calls.find(call => call[0] === "startImport"), ["startImport", {}]);
  assert.deepEqual([app._s.stage, app._s.gate], ["main", "job"]);
  engine.state.job = null; engine.state.startImport = { ok: false, status: "BULK_COOLDOWN", retryAfterMs: 20 * 60000 };
  await app.load();
  await app._section(null, { dataset: { section: "options" } });
  await app._recheckAll();
  assert(/data-action="recheckAll"[^>]*disabled/.test(app.html), "the answer of the site holds the button");
  assert(/Possible à nouveau dans 20 min\./.test(flat(app.html)));
});

test("S9: « Copier le rapport » copies through the engine and says so on the button itself", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  await app._section(null, { dataset: { section: "options" } });
  await app._copyReport();
  assert(engine.calls.some(call => call[0] === "copyReport"));
  assert(has(app.html, FR("sync.options.reportCopied")));
  engine.state.copy = { ok: false, text: "" };
  clearTimeout(app._copiedTimer); app._copied = false;
  await app._copyReport();
  assert(!has(app.html, FR("sync.options.reportCopied")));
  assert.deepEqual(app._getHeaderControls().map(control => control.action), ["recheckAll", "copyReport"], "also in the window's own menu");
});

// ── S11: blocked ────────────────────────────────────────────────────────────

test("S11: a plan without the sync reads « Abonnement requis », keeps the account connected and links to the subscriptions", async () => {
  engine.state.context = { ok: true, status: "subscription", account: { displayName: "Miguel" }, worlds: [{ ...WORLD, canSync: false }], world: { ...WORLD, canSync: false } };
  const app = await opened();
  const html = app.html;
  assert.equal(app._s.stage, "blocked");
  assert(pill(html, "warning", FR("panel.state.subscriptionRequired")));
  assert(has(html, FR("sync.header.account").replace("{name}", "Miguel")), "never shown as a failed sign-in");
  assert(has(html, FR("sync.blocked.subscription")) && has(html, FR("sync.blocked.kept")));
  assert(html.includes('href="https://www.jdr.ninja/abonnements"') && has(html, FR("creatures.subscription")));
  onePrimary(html, []);
});

test("S11: a GM who is not the owner reads « Action requise » and one sentence, with no button", async () => {
  engine.state.context = { ok: true, status: "notOwner", account: { displayName: "Miguel" }, worlds: [WORLD], world: null };
  const app = await opened();
  assert(pill(app.html, "warning", FR("panel.state.attention")));
  assert(has(app.html, FR("sync.blocked.notOwner")));
  assert(!app.html.includes("<button"), "no button");
});

test("S11: a site that cannot be reached reads « Erreur » with its sentence and « Réessayer »", async () => {
  engine.state.context = { ok: false, status: "NETWORK_ERROR" };
  const app = await opened();
  assert(pill(app.html, "error", FR("panel.state.error")));
  assert(has(app.html, FR("atlas.status.NETWORK_ERROR")));
  onePrimary(app.html, ["retryLoad"]);
  engine.state.context = { ok: true, status: "ok", account: { displayName: "Miguel" }, worlds: [WORLD], world: WORLD };
  await app.load();
  assert.equal(app._s.stage, "main");
  engine.state.context = { ok: false, status: "MODULE_OUTDATED" };
  await app.load();
  assert(has(app.html, FR("status.moduleOutdated")));
});

test("S11: an unsupported game system or the old standalone module reads « Indisponible » with the existing sentence and no button", async () => {
  game.system = { id: "swade", version: "5.0.0", title: "SWADE" };
  const app = await opened();
  assert.equal(app._s.stage, "blocked");
  assert(pill(app.html, "neutral", FR("panel.state.unavailable")));
  assert(app.html.includes("swade"));
  assert(!app.html.includes("<button"));
  assert(!engine.calls.length, "no request is made");
  game.system = { id: "dnd5e", version: "5.3.0", title: "D&D 5e" };
  game.modules = new Map([["jdr-ninja-atlas-sync", { active: true }]]);
  await app.load();
  assert(has(app.html, FR("atlas.status.LEGACY_MODULE_ACTIVE")));
});

// ── entering the window ─────────────────────────────────────────────────────

test("opening is a GM's: a player is told, a GM gets the one window, and a second opening brings it to the front", async () => {
  game.user.isGM = false;
  assert.equal(AtlasSyncApp.open(), null);
  assert.deepEqual(env.notices, [FR("atlas.status.GM_REQUIRED")]);
  game.user.isGM = true;
  env.settings.set("atlasEnabled", false);
  env.settings.set("accountToken", "");
  const app = AtlasSyncApp.open();
  apps.push(app);
  assert(app instanceof AtlasSyncApp, "it opens with no account and with Atlas off: it handles both itself");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(AtlasSyncApp.open(), app);
  assert.equal(AtlasSyncApp.isOpen(), true);
  await app.close();
  assert.equal(AtlasSyncApp.isOpen(), false);
  assert.equal(AtlasSyncApp.instance, null, "the next opening is a fresh window");
});

test("open({ journalId }) shows that row of « À traiter », selected and set to be focused; an article not listed there opens « Articles »", async () => {
  engine.state.rows = sampleRows();
  engine.state.all = [...sampleRows(), articleRow({ entryId: "quiet", title: "Article à jour", state: "upToDate", journalId: "J77" })];
  const app = await opened();
  app._place = { journalId: "J3" };
  await app._applyPlace();
  assert.equal(app._s.section, "todo");
  assert.deepEqual(app._selected, { kind: "article", id: "article:fnd" });
  assert.deepEqual(app._pendingFocus, { kind: "article", id: "article:fnd" });
  assert(/data-row-id="article:fnd"[^>]*aria-selected="true"/.test(app.html));
  app._place = { entryId: "quiet" };
  await app._applyPlace();
  assert.equal(app._s.section, "articles");
  assert.deepEqual(app._selected, { kind: "article", id: "article:quiet" });
  app._place = { section: "options" };
  await app._applyPlace();
  assert.equal(app._s.section, "options");
});

test("every string the window reads is in the language files, and no sentence of the old window's layout is read any more", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const files = ["scripts/atlas/sync-app.js", ...(await readdir(new URL("../scripts/atlas/window/", import.meta.url))).map(name => `scripts/atlas/window/${name}`)];
  const missing = [];
  for (const file of files) {
    const source = await readFile(new URL(`../${file}`, import.meta.url), "utf8");
    for (const match of source.matchAll(/\b(?:tr|trf)\("([\w.]+)"/g)) if (!(`JDRNINJA.${match[1]}` in (await import("./atlas-window-fixture.mjs")).french)) missing.push(`${file}: ${match[1]}`);
  }
  assert.deepEqual(missing, []);
});

test("closing the window never aborts what the engine has in flight: the import goes on with the window closed", async () => {
  const app = await opened();
  let signal;
  globalThis.fetch = async (_url, options) => { signal = options.signal; return new Promise(() => {}); };
  void AtlasApi.worlds();
  await new Promise(resolve => setImmediate(resolve));
  await app.close();
  assert(signal, "a request is in flight");
  assert.equal(signal.aborted, false);
});
