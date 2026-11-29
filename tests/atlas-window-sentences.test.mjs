// The sentences of the Atlas window that came with the follow-up of lots M4 and M6: the three confirmations, the per-row results,
// the history detail of an import, the reason a stopped import gives, the duplicates list, the empty lists and the two hints.

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createEnv, fakeEngine, sampleRows, articleRow as fixtureRow, FR } from "./atlas-window-fixture.mjs";

createEnv();
const { AtlasSyncApp } = await import("../scripts/atlas/sync-app.js");
const { setAtlasEngineProvider } = await import("../scripts/atlas/window/engine.js");
const { cancelAtlasRequests } = await import("../scripts/atlas/api.js");
const { articleRow, failureText, jobModel } = await import("../scripts/atlas/window/model.js");

const originalFetch = globalThis.fetch;
let env, engine, apps;

beforeEach(() => {
  env = createEnv(); engine = fakeEngine(); apps = [];
  setAtlasEngineProvider(() => engine);
  AtlasSyncApp.instance = null;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }));
});
afterEach(async () => {
  for (const app of apps) await app.close();
  setAtlasEngineProvider(); cancelAtlasRequests(); globalThis.fetch = originalFetch;
});

async function opened() {
  const app = new AtlasSyncApp();
  apps.push(app);
  await app.render();
  await app.load();
  return app;
}
const escape = text => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/=/g, "&#x3D;");
const has = (html, text) => html.replace(/\s+/g, " ").includes(escape(text));

test("the confirmation of « Supprimer le journal » and the one of « Retirer le lien » say what stays and what goes, under the journal's name", async () => {
  engine.state.rows = [fixtureRow({ entryId: "gone", title: "Vieille note", state: "deletedOnSite", action: "unlink", actions: ["unlink", "deleteJournal"], journalId: "J9" })];
  const app = await opened();
  env.answers.push(false);
  await app._onChange({ target: { dataset: { control: "rowAction", id: "article:gone" }, value: "deleteJournal" } });
  assert.equal(env.dialogs.at(-1).content, `<p><strong>Vieille note</strong></p><p>${escape(FR("sync.confirm.deleteJournal")).replace(/&#x27;/g, "&#39;").replace(/&#x3D;/g, "=")}</p>`);
  assert.equal(env.dialogs.at(-1).yes.label, FR("sync.action.deleteJournal"));
  env.answers.push(false);
  await app._unlinkRow(null, { dataset: { id: "article:gone" } });
  assert.equal(env.dialogs.at(-1).window.title, FR("sync.action.unlink"));
  assert(env.dialogs.at(-1).content.includes(FR("sync.confirm.unlinkJournal").replace(/'/g, "&#39;")));
  assert(env.dialogs.at(-1).content.includes("<strong>Vieille note</strong>"));
});

test("every result of a row has its own word, and a refused row from a character push says its own reason", () => {
  const row = fixtureRow({ entryId: "a", state: "siteNewer", action: "receive", actions: ["receive", "ignore"] });
  const word = result => articleRow(row, { result: { result } }).pill.label;
  assert.equal(word("received"), FR("sync.result.received"));
  assert.equal(word("sent"), FR("sync.result.sent"));
  assert.equal(word("refused"), FR("sync.result.refused"));
  assert.equal(word("unchanged"), FR("sync.result.unchanged"));
  assert.equal(word("unlinked"), FR("sync.result.unlinked"));
  assert.equal(word("deleted"), FR("sync.result.deleted"));
  assert.equal(word("excluded"), FR("sync.result.excluded"));
  assert.equal(word("conflict"), FR("sync.result.conflict"));
  assert.equal(articleRow(row, { result: { result: "skipped" } }).hasResult, false, "a row that was not reached keeps its state");
  const refused = articleRow(row, { result: { result: "refused", message: "La fiche est trop volumineuse." } });
  assert.deepEqual(refused.notices.map(notice => notice.text), ["La fiche est trop volumineuse."]);
});

test("the history says how many articles an import brought and how long it took", async () => {
  engine.state.rows = sampleRows();
  engine.state.queue = { live: null, history: [
    { id: "h1", atUtc: "2026-11-12T01:05:00Z", kind: "import", state: "done", articles: 480, seconds: 361 },
    { id: "h2", atUtc: "2026-11-11T01:05:00Z", kind: "recheck", state: "done", articles: 12, seconds: 20 },
    { id: "h3", atUtc: "2026-11-10T01:05:00Z", kind: "import", state: "error", articles: 3, seconds: 20, failures: [{ id: null, code: "STORAGE" }] }] };
  const app = await opened();
  await app._section(null, { dataset: { section: "queue" } });
  assert(has(app.html, FR("sync.queue.importDetail").replace("{count}", "480").replace("{minutes}", "6")));
  assert(has(app.html, FR("sync.queue.importDetail").replace("{count}", "12").replace("{minutes}", "1")), "never « 0 min »");
  assert.equal((app.html.match(/<span class="jn-muted jn-small">[^<]*min<\/span>/g) ?? []).length, 2, "a failed import has no figures");
});

test("a stopped import gives its reason under the sentence: the site's code, or what the package reading found", () => {
  const stopped = failure => ({ state: "failed", done: 212, total: 480, failure: failure ? { code: failure } : null, error: failure ?? null });
  for (const [code, key] of [["STORAGE", "STORAGE"], ["TOO_LARGE", "TOO_LARGE"], ["INTERRUPTED", "INTERRUPTED"],
    ["noPackage", "unreadable"], ["format", "unreadable"], ["badLine", "unreadable"], ["unreadable", "unreadable"], ["empty", "unreadable"], ["PACKAGE_UNREADABLE", "unreadable"],
    ["otherWorld", "otherWorld"], ["secretsMismatch", "otherWorld"]]) {
    assert.equal(failureText(stopped(code)), FR(`sync.job.failure.${key}`), code);
  }
  assert.equal(failureText(stopped("NETWORK_ERROR")), FR("atlas.status.NETWORK_ERROR"), "a poll that stopped answering reads the status sentence");
  assert.equal(failureText({ state: "cancelled", failure: null, error: null }), "");
  assert.equal(failureText({ state: "cancelled", failure: { code: "cancelled" } }), "", "the word of a state is not a reason");
  assert.equal(jobModel(stopped("STORAGE"), { worldName: "Althar" }).reason, FR("sync.job.failure.STORAGE"));
});

test("the stopped import's screen shows the reason under the sentence", async () => {
  engine.state.job = { jobId: "job-1", state: "failed", done: 212, total: 480, failure: { code: "TOO_LARGE" }, error: "TOO_LARGE", resumable: true, kind: "import" };
  const app = await opened();
  const html = app.html.replace(/\s+/g, " ");
  const sentence = html.indexOf(escape(FR("sync.job.stopped").replace("{name}", "Althar").replace("{done}", "212").replace("{total}", "480")));
  const reason = html.indexOf(escape(FR("sync.job.failure.TOO_LARGE")));
  assert(sentence > 0 && reason > sentence, "the reason comes after the sentence");
});

test("the duplicates list names the folder with one sentence, and « Sans dossier » when a journal has none", async () => {
  engine.state.plan = { ok: true, status: "OK", mode: "firstImport" };
  engine.state.summary.duplicates = [
    { entryId: "e1", title: "La Cité d'Althar", entryType: "Place", candidates: [{ journalId: "J1", folderName: "Lieux" }], defaultChoice: { mode: "link", journalId: "J1" } },
    { entryId: "e2", title: "Guilde des Lames", entryType: "Faction", candidates: [{ journalId: "J2", folderName: null }, { journalId: "J2b", folderName: "Divers" }], defaultChoice: { mode: "link", journalId: "J2" } }
  ];
  const app = await opened();
  assert(has(app.html, `· ${FR("sync.first.inFolder").replace("{name}", "Lieux")}`));
  assert(has(app.html, `${FR("sync.first.duplicateLink")} · ${FR("sync.first.noFolder")}`));
  assert(has(app.html, `${FR("sync.first.duplicateLink")} · ${FR("sync.first.inFolder").replace("{name}", "Divers")}`));
});

test("a filter that keeps no row of « À traiter » says so", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  assert(!app.html.includes("data-todo-empty"), "nothing said while rows show");
  await app._onInput({ target: { dataset: { control: "todoSearch" }, value: "introuvable" } });
  await app.render();
  assert(has(app.html, FR("sync.list.noMatch")));
});

test("the options say under the excluded types and under the secrets that what was received stays in Foundry", async () => {
  engine.state.rows = sampleRows();
  const app = await opened();
  await app._section(null, { dataset: { section: "options" } });
  assert.equal((app.html.match(new RegExp(escape(FR("sync.options.keptHint")), "g")) ?? []).length, 2);
});

test("the language files carry the new sentences, in the five languages, with the same placeholders", async () => {
  const { readFile } = await import("node:fs/promises");
  const keys = ["sync.confirm.unlinkJournal", "sync.confirm.unlinkCharacter", "sync.confirm.deleteJournal", "sync.result.unchanged", "sync.result.unlinked", "sync.result.deleted",
    "sync.result.excluded", "sync.result.conflict", "sync.queue.importDetail", "sync.job.failure.STORAGE", "sync.job.failure.TOO_LARGE", "sync.job.failure.INTERRUPTED",
    "sync.job.failure.unreadable", "sync.job.failure.otherWorld", "sync.first.inFolder", "sync.first.noFolder", "sync.list.noMatch", "sync.characters.none",
    "sync.options.keptHint", "sync.notify.markedToSend", "sync.link.article", "sync.link.noArticle", "editor.menu.noFactBox"];
  const files = {};
  for (const lang of ["fr", "en", "es", "de", "it"]) files[lang] = JSON.parse(await readFile(new URL(`../lang/${lang}.json`, import.meta.url), "utf8"));
  const slots = text => (text.match(/\{\w+\}/g) ?? []).sort().join();
  for (const key of keys) {
    for (const lang of ["en", "es", "de", "it"]) {
      assert(files[lang][`JDRNINJA.${key}`], `${lang} ${key}`);
      assert.equal(slots(files[lang][`JDRNINJA.${key}`]), slots(files.fr[`JDRNINJA.${key}`]), `${lang} ${key}: same placeholders`);
    }
  }
});
