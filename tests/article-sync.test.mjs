// The article sync engine (lot M3), against a fake site and a fake Foundry. Plain Node, no Foundry global.
//   node --test tests/article-sync.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, firstImport, doc, p, secret, mention, guidN, WORLD } from "./article-sync-fixture.mjs";
import { ACTION, STATE, RESULT, JOB_STATE, IMPORT_SECONDS_PER_ARTICLE } from "../scripts/atlas/sync/constants.js";
import { SETTINGS } from "../scripts/atlas/constants.js";
import { journalIdFor } from "../scripts/atlas/sync/visibility.js";
import { journalToArticle, toHtml } from "../scripts/atlas/lore/index.js";
import { parseTree } from "./article-dom.mjs";

const A = guidN(1), B = guidN(2), C = guidN(3), D = guidN(4);
const world = () => {
  const ctx = setup();
  ctx.site.add({ id: A, title: "La Cité d'Althar", entryType: "Place", access: "public", doc: doc(p("Une grande cité.")) });
  ctx.site.add({ id: B, title: "Guilde des Lames", entryType: "Faction", access: "members", doc: doc(p("Des lames.")) });
  ctx.site.add({ id: C, title: "Brouillon du roi", entryType: "Character", access: "draft", doc: doc(p("Un roi.")) });
  return ctx;
};
const rowOf = (view, entryId) => view.all.find(r => r.entryId === entryId);
const journalOf = (foundry, entryId) => [...foundry.journals.values()].find(j => j.link?.atlasEntryId === entryId);
const tick = (rows, entryId, action) => rows.map(r => (r.entryId === entryId ? { ...r, action, ticked: true } : r));

test("a first import reads the manifest, shows the summary and the duplicates, and writes nothing before the job", async () => {
  const ctx = world();
  ctx.site.add({ id: D, title: "Rumeurs", entryType: "Note", access: "gmSecret" });
  ctx.foundry.addJournal({ name: "la cite d'althar" });
  assert.equal((await ctx.engine.context()).status, "ok");
  const first = await ctx.engine.refresh();
  assert.equal(first.mode, "firstImport");
  assert.equal(first.firstImport.articleCount, 4);
  assert.equal(first.firstImport.gmSecrets, 1);
  assert.equal(first.firstImport.toImport, 3);
  // An estimate from the count (0.75 s an article) until the site answers with its own figure: 3 articles, 3 seconds, 1 minute.
  assert.equal(first.firstImport.estimatedSeconds, Math.ceil(3 * IMPORT_SECONDS_PER_ARTICLE));
  assert.equal(first.firstImport.estimatedMinutes, 1);
  assert.equal(first.firstImport.folderName, "Atlas : Althar");
  assert.deepEqual(first.firstImport.duplicates.map(d => d.entryId), [A]);
  assert.equal(first.firstImport.duplicates[0].defaultChoice.mode, "link");
  assert.equal(ctx.foundry.journals.size, 1);
  assert.deepEqual(first.rows, [], "nothing is proposed before the first import is done");
});

test("the import creates journals 50 at a time with ids chosen in advance, so mentions resolve in one pass", async () => {
  const ctx = setup();
  ctx.site.add({ id: A, title: "Premier", doc: doc(p("Voir ", mention(B, "Second"))) });
  for (let i = 0; i < 119; i++) ctx.site.add({ id: guidN(100 + i), title: `Article ${i}` });
  ctx.site.add({ id: B, title: "Second", doc: doc(p("Fin.")) });
  await firstImport(ctx);
  assert.deepEqual(ctx.foundry.createBatches, [50, 50, 21]);
  assert.equal(ctx.foundry.journals.size, 121);
  const first = ctx.foundry.journals.get(journalIdFor(A));
  assert.match(first.pages[0].text.content, new RegExp(`@UUID\\[JournalEntry\\.${journalIdFor(B)}\\]\\{Second\\}`));
  assert.ok(ctx.foundry.journals.has(journalIdFor(B)), "the mention's target exists");
  const state = ctx.engine.inspect().state;
  assert.ok(state.firstImportAtUtc);
  assert.equal(state.knownIds.length, 121);
});

test("the access of a journal follows the article: Public and Membres readable, Brouillon GM only", async () => {
  const ctx = world();
  await firstImport(ctx);
  assert.equal(journalOf(ctx.foundry, A).ownership, 2);
  assert.equal(journalOf(ctx.foundry, B).ownership, 2);
  assert.equal(journalOf(ctx.foundry, C).ownership, 0);
  assert.equal(journalOf(ctx.foundry, A).link.baseRowVersion, 1);
  assert.equal(journalOf(ctx.foundry, A).link.secretsIncluded, false);
});

// ── the state table, row by row ─────────────────────────────────────────────

test("state table: in sync, and the access of every linked journal is re-applied even when nothing changed", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, C).ownership = 2; // a GM opens a draft in Foundry
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, A).state, STATE.upToDate);
  assert.equal(view.rows.length, 0);
  assert.equal(view.canSync, false);
  ctx.site.edit(C, { access: "draft" }); // an access-only touch moves the delta, not the version
  await ctx.engine.refresh();
  ctx.foundry.journals.get(journalIdFor(C)).ownership = 2;
  const run = await ctx.engine.sync({ rows: [] });
  assert.equal(run.ok, true);
  assert.equal(journalOf(ctx.foundry, C).ownership, 0, "put back by the sync, whatever the state");
});

test("state table: site newer is received, Foundry newer is sent", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.edit(A, { doc: doc(p("Une cité changée.")) });
  const j = journalOf(ctx.foundry, B);
  j.pages[0].text.content = "<p>Des lames, côté Foundry.</p>";
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, A).state, STATE.siteNewer);
  assert.equal(rowOf(view, A).action, ACTION.receive);
  assert.equal(rowOf(view, B).state, STATE.foundryNewer);
  assert.equal(rowOf(view, B).action, ACTION.send);
  assert.deepEqual(view.footer, { receive: 1, send: 1, choose: 0 });
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.ok, true);
  assert.deepEqual([run.summary.received, run.summary.sent], [1, 1]);
  assert.match(journalOf(ctx.foundry, A).pages[0].text.content, /Une cité changée/);
  assert.equal(ctx.site.articles.get(B).rowVersion, 2);
  assert.equal(ctx.site.lastSave.expectedRowVersion, 1);
  assert.equal(ctx.site.lastSave.secretsIncluded, false);
  assert.ok(ctx.site.lastSave.clientRequestId);
  assert.equal(journalOf(ctx.foundry, B).link.baseRowVersion, 2);
  const after = await ctx.engine.refresh();
  assert.ok(after.all.every(r => r.state === STATE.upToDate));
});

test("state table: both changed is « À choisir » and « Synchroniser » waits for the pick", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.edit(A, { doc: doc(p("Côté site.")) });
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Côté Foundry.</p>";
  const view = await ctx.engine.refresh();
  const row = rowOf(view, A);
  assert.equal(row.state, STATE.both);
  assert.equal(row.action, ACTION.choose);
  assert.deepEqual(row.actions, [ACTION.keepSite, ACTION.keepFoundry]);
  assert.equal(view.canSync, false);
  assert.equal((await ctx.engine.sync({ rows: view.rows })).status, "CHOICE_REQUIRED");
  const keepFoundry = await ctx.engine.sync({ rows: tick(view.rows, A, ACTION.keepFoundry) });
  assert.equal(keepFoundry.summary.sent, 1);
  assert.equal(ctx.site.articles.get(A).rowVersion, 3, "the save was made against the version the site has now");
  assert.match(JSON.stringify(ctx.site.articles.get(A).doc), /Côté Foundry/);
});

test("state table: both changed, keep the site's version overwrites the journal", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.edit(A, { doc: doc(p("Côté site.")) });
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Côté Foundry.</p>";
  const view = await ctx.engine.refresh();
  const run = await ctx.engine.sync({ rows: tick(view.rows, A, ACTION.keepSite) });
  assert.equal(run.summary.received, 1);
  assert.match(journalOf(ctx.foundry, A).pages[0].text.content, /Côté site/);
});

test("state table: new on the site is received into the folder of its type, with its ownership from the start", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.add({ id: D, title: "Nouveau lieu", entryType: "Place", access: "draft" });
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, D).state, STATE.newOnSite);
  assert.equal(rowOf(view, D).action, ACTION.receive);
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.summary.received, 1);
  const created = journalOf(ctx.foundry, D);
  assert.equal(created.folderId, "type-Place");
  assert.equal(created.ownership, 0);
  assert.equal(created.id, journalIdFor(D));
  assert.ok(ctx.engine.inspect().state.knownIds.includes(D));
});

test("state table: new in Foundry is sent as a draft by default, with the type of its Atlas subfolder, and the link is written", async () => {
  const ctx = world();
  await firstImport(ctx);
  const id = ctx.foundry.addJournal({ name: "Notes de voyage", html: "<p>Un voyage.</p>", folderId: "type-Place" });
  const other = ctx.foundry.addJournal({ name: "Ailleurs", html: "<p>Autre.</p>" });
  assert.equal((await ctx.engine.markToSend(other)).ok, true);
  const view = await ctx.engine.refresh();
  const row = view.rows.find(r => r.journalId === id);
  assert.equal(row.state, STATE.newInFoundry);
  assert.equal(row.action, ACTION.send);
  assert.equal(row.entryType, "Place");
  assert.equal(row.newAccess, "draft");
  assert.equal(view.rows.find(r => r.journalId === other).entryType, "Note");
  const run = await ctx.engine.sync({ rows: view.rows, newArticleAccess: "members" });
  assert.equal(run.summary.sent, 2);
  assert.equal(ctx.site.lastCreate.access, "draft", "the row's own control (preset to the default) wins; the batch value is for rows without one");
  const link = ctx.foundry.journals.get(id).link;
  assert.ok(link.atlasEntryId);
  assert.equal(link.baseRowVersion, 1);
  assert.equal(ctx.foundry.journals.get(id).ownership, 0);
  assert.equal(ctx.foundry.journals.get(other).send, false);
});

test("a journal can be linked by hand to an article of the world, and then reads « Modifié des deux côtés »", async () => {
  const ctx = world();
  await firstImport(ctx);
  const id = ctx.foundry.addJournal({ name: "Mon double", html: "<p>Autre texte.</p>" });
  ctx.foundry.journals.delete(journalIdFor(A));
  ctx.site.edit(A, { access: "public" });
  await ctx.engine.loadFullManifest();
  assert.deepEqual(ctx.engine.articleChoices().map(c => c.id).sort(), [A, B, C].sort());
  assert.equal((await ctx.engine.linkJournal(id, A)).ok, true);
  const view = await ctx.engine.refresh();
  assert.equal(view.all.find(r => r.journalId === id).state, STATE.both);
  assert.equal((await ctx.engine.unlink(id)).ok, true);
  assert.equal(ctx.foundry.journals.get(id).link, null);
});

test("state table: a new article is not proposed, and cannot be sent, before the first import is done", async () => {
  const ctx = world();
  ctx.foundry.addJournal({ name: "Notes", folderId: "type-Place" });
  const view = await ctx.engine.refresh();
  assert.equal(view.rows.length, 0);
  const marked = await ctx.engine.markToSend("nothing");
  assert.equal(marked.ok, false);
  assert.equal(marked.status, "FIRST_SYNC_REQUIRED");
});

test("state table: deleted on the site is offered as unlink, never deleted; deleting the journal needs the GM's pick", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.remove(A);
  const view = await ctx.engine.refresh();
  const row = rowOf(view, A);
  assert.equal(row.state, STATE.deletedOnSite);
  assert.equal(row.action, ACTION.unlink);
  assert.deepEqual(row.actions, [ACTION.unlink, ACTION.deleteJournal]);
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.results[0].result, RESULT.unlinked);
  assert.deepEqual(ctx.foundry.deleteCalls, [], "no automatic deletion");
  assert.equal(ctx.foundry.journals.get(journalIdFor(A)).link, null);
  ctx.site.remove(B);
  const view2 = await ctx.engine.refresh();
  const run2 = await ctx.engine.sync({ rows: tick(view2.rows, B, ACTION.deleteJournal) });
  assert.equal(run2.results[0].result, RESULT.deleted);
  assert.deepEqual(ctx.foundry.deleteCalls, [journalIdFor(B)]);
});

test("state table: deleted in Foundry asks to bring it back or exclude it", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.foundry.journals.delete(journalIdFor(A));
  ctx.site.edit(A, { access: "public" });
  const view = await ctx.engine.refresh();
  const row = rowOf(view, A);
  assert.equal(row.state, STATE.deletedInFoundry);
  assert.equal(row.action, ACTION.choose);
  assert.deepEqual(row.actions, [ACTION.receiveAgain, ACTION.exclude]);
  const again = await ctx.engine.sync({ rows: tick(view.rows, A, ACTION.receiveAgain) });
  assert.equal(again.summary.received, 1);
  assert.ok(journalOf(ctx.foundry, A));
  ctx.foundry.journals.delete(journalIdFor(B));
  ctx.site.edit(B, { access: "members" });
  const view2 = await ctx.engine.refresh();
  const excluded = await ctx.engine.sync({ rows: tick(view2.rows, B, ACTION.exclude) });
  assert.equal(excluded.results[0].result, RESULT.excluded);
  assert.deepEqual(ctx.foundry.settings.get(SETTINGS.exclusions).articles, [B]);
  assert.equal(journalOf(ctx.foundry, B), undefined, "excluding does not bring it back");
});

test("state table: cannot send (a refused conversion), excluded, not included", async () => {
  const ctx = world();
  ctx.site.add({ id: D, title: "Secret", entryType: "Note", access: "gmSecret" });
  await firstImport(ctx);
  // a section written in Foundry while the box is unticked cannot be pushed
  journalOf(ctx.foundry, A).pages[0].text.content = '<section class="secret" id="00000000-0000-4000-8000-0000000000aa"><p>Mon secret</p></section>';
  await ctx.engine.setTypeExcluded("Faction", true);
  const view = await ctx.engine.refresh();
  const refused = rowOf(view, A);
  assert.equal(refused.state, STATE.cannotSend);
  assert.equal(refused.refusal.code, "secretNotAllowed");
  assert.equal(refused.ticked, false);
  assert.equal(rowOf(view, B).state, STATE.excluded);
  assert.equal(rowOf(view, D).state, STATE.notIncluded);
  assert.equal(rowOf(view, D).access, "gmSecret");
  assert.equal(view.rows.some(r => [STATE.excluded, STATE.notIncluded].includes(r.state)), false, "not listed in À traiter");
  assert.ok(view.all.some(r => r.state === STATE.notIncluded), "listed in Articles");
});

test("an unchanged save of Foundry's text is not an error: the site answers UNCHANGED and the row is in sync", async () => {
  const ctx = world();
  await firstImport(ctx);
  // the GM edits the journal's HTML without changing the document it converts to
  journalOf(ctx.foundry, A).pages[0].text.content += " ";
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, A).state, STATE.upToDate, "whitespace is not a change: the fingerprint is taken on the converted form");
});

// ── conflicts ───────────────────────────────────────────────────────────────

test("a push refused because the article moved writes nothing and turns the row into « Modifié des deux côtés »", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Côté Foundry.</p>";
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, A).state, STATE.foundryNewer);
  ctx.site.edit(A, { doc: doc(p("Entre-temps, sur le site.")) }); // moved after the plan
  const before = ctx.site.articles.get(A).rowVersion;
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.results[0].result, RESULT.conflict);
  assert.equal(ctx.site.articles.get(A).rowVersion, before, "the site wrote nothing");
  assert.match(JSON.stringify(ctx.site.articles.get(A).doc), /Entre-temps/);
  const after = rowOf(await ctx.engine.refresh(), A);
  assert.equal(after.state, STATE.both);
});

test("a push asked twice (the first answer was lost) finds the site equal to the journal and records it in sync", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Côté Foundry.</p>";
  const view = await ctx.engine.refresh();
  // the site took the first push, but its answer never reached the module
  const first = journalToArticle({ name: "La Cité d'Althar", pages: ctx.foundry.journals.get(journalIdFor(A)).pages }, { parseHtml: parseTree });
  ctx.site.edit(A, { doc: first.doc });
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.results[0].result, RESULT.unchanged);
  assert.equal(journalOf(ctx.foundry, A).link.baseRowVersion, 2);
  assert.equal(rowOf(await ctx.engine.refresh(), A).state, STATE.upToDate);
});

test("a save the site refuses for a secret, or for validation, is refused for that article and the run goes on", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Changé A.</p>";
  journalOf(ctx.foundry, B).pages[0].text.content = "<p>Changé B.</p>";
  const view = await ctx.engine.refresh();
  ctx.site.failNext = { name: "save", status: "VALIDATION_FAILED", http: 422, body: { errors: [{ code: "MALFORMED_BODY", path: "contentDocument" }] } };
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.ok, true);
  assert.deepEqual(run.results.map(r => r.result).sort(), [RESULT.refused, RESULT.sent]);
  assert.equal(run.results.find(r => r.result === RESULT.refused).refusal.code, "MALFORMED_BODY");
});

test("a failure that is not about one row (revoked token, outdated module) stops the run and skips the rows not reached", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Changé A.</p>";
  journalOf(ctx.foundry, B).pages[0].text.content = "<p>Changé B.</p>";
  const view = await ctx.engine.refresh();
  ctx.site.failNext = { name: "save", status: "INVALID_TOKEN", http: 401 };
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.ok, false);
  assert.equal(run.status, "INVALID_TOKEN");
  assert.deepEqual(run.results.map(r => r.result), [RESULT.skipped, RESULT.skipped]);
});

// ── the pace ────────────────────────────────────────────────────────────────

test("the module waits what the site answers: retryAfterMs between calls, pollAfterMs on a ticket, and never a pace of its own", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Changé A.</p>";
  journalOf(ctx.foundry, B).pages[0].text.content = "<p>Changé B.</p>";
  const view = await ctx.engine.refresh();
  ctx.sleeps.length = 0;
  ctx.site.retryAfterMs = 4200;
  await ctx.engine.sync({ rows: view.rows });
  assert.ok(ctx.sleeps.includes(4200) || ctx.sleeps.some(ms => ms > 0 && ms <= 4200), "waited the answered pace before the second push");
  assert.ok(ctx.sleeps.every(ms => ms <= 4200), "never longer than the site asked");
});

test("a queued ticket is polled after pollAfterMs until the route's own answer comes", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Changé A.</p>";
  const view = await ctx.engine.refresh();
  ctx.site.tickets = new Map([["t_1", { polls: 2, final: { ok: true, status: "OK", http: 200, body: { contractVersion: 2, status: "OK", rowVersion: 2 }, retryAfterMs: 0 } }]]);
  const realSave = ctx.site.api.saveArticle;
  let asked = 0;
  ctx.site.api.saveArticle = async (...args) => { if (asked++ === 0) return { ok: false, status: "QUEUED", http: 202, body: { contractVersion: 2, status: "QUEUED", ticket: "t_1", pollAfterMs: 2000 }, retryAfterMs: 0 }; return realSave(...args); };
  ctx.sleeps.length = 0;
  const run = await ctx.engine.sync({ rows: view.rows });
  assert.equal(run.summary.sent, 1);
  assert.deepEqual(ctx.sleeps.filter(ms => ms === 2000), [2000, 2000, 2000].slice(0, 3));
  assert.equal(ctx.site.calls.filter(c => c === "ticket").length, 3);
});

// ── the delta ───────────────────────────────────────────────────────────────

test("a routine refresh asks the delta from the saved cursor and keeps the cursor while a site change waits", async () => {
  const ctx = world();
  await firstImport(ctx);
  const cursor = ctx.engine.inspect().state.cursor;
  assert.ok(cursor);
  ctx.site.edit(A, { doc: doc(p("Changé.")) });
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, A).state, STATE.siteNewer);
  assert.equal(ctx.engine.inspect().state.cursor, cursor, "the change is not settled: the cursor stays so a reload still shows it");
  const reloaded = ctx.make();
  assert.equal(rowOf(await reloaded.refresh(), A).state, STATE.siteNewer);
  await reloaded.sync({ rows: (await reloaded.refresh()).rows });
  assert.notEqual(reloaded.inspect().state.cursor, cursor, "settled: the cursor moves");
});

test("a cursor the site no longer honours asks for a bulk read", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.cursorExpired = true;
  const view = await ctx.engine.refresh();
  assert.equal(view.ok, false);
  assert.equal(view.needsBulk, true);
});

test("a tombstone in the delta marks a linked article deleted on the site", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.remove(B);
  assert.equal(rowOf(await ctx.engine.refresh(), B).state, STATE.deletedOnSite);
});

// ── the first import: duplicates, secrets, the job ──────────────────────────

test("duplicates: link the existing journal (no base, so « Modifié des deux côtés »), or create a new one", async () => {
  const ctx = world();
  const existing = ctx.foundry.addJournal({ name: "LA CITÉ D'ALTHAR", html: "<p>Mon texte.</p>" });
  const twin = ctx.foundry.addJournal({ name: "Guilde des Lames", html: "<p>Autre.</p>" });
  const first = await ctx.engine.refresh();
  assert.equal(first.firstImport.duplicates.length, 2);
  await ctx.engine.startImport({ duplicateChoices: { [A]: { mode: "link", journalId: existing }, [B]: { mode: "create" } } });
  await ctx.engine.whenIdle();
  const linked = ctx.foundry.journals.get(existing);
  assert.equal(linked.link.atlasEntryId, A);
  assert.equal(linked.link.baseHash, null);
  assert.equal(linked.link.baseRowVersion, null);
  assert.match(linked.pages[0].text.content, /Mon texte/, "nothing overwritten silently");
  assert.equal(ctx.foundry.journals.get(twin).link, null);
  assert.ok(journalOf(ctx.foundry, B).id !== twin, "a new journal was created beside it");
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, A).state, STATE.both);
  assert.equal(ctx.engine.inspect().state.pendingLinks[A], undefined, "settled");
  const kept = await ctx.engine.sync({ rows: tick(view.rows, A, ACTION.keepSite) });
  assert.equal(kept.summary.received, 1);
  assert.match(journalOf(ctx.foundry, A).pages[0].text.content, /Une grande cité/);
});

test("a package built without secrets holds no gmSecret article and no gm block, and nothing of the kind is written", async () => {
  const ctx = world();
  ctx.site.add({ id: D, title: "Secret du roi", entryType: "Note", access: "gmSecret", doc: doc(p("Caché.")) });
  ctx.site.articles.get(A).doc = doc(p("Public."), secret(7, "Réservé au MJ."), secret(8, "Pour les membres.", "members"));
  await firstImport(ctx);
  assert.equal(journalOf(ctx.foundry, D), undefined);
  const a = journalOf(ctx.foundry, A).pages[0].text.content;
  assert.doesNotMatch(a, /Réservé au MJ/);
  assert.match(a, /Pour les membres/, "a members block stays: the players at the table are the members");
  assert.equal(journalOf(ctx.foundry, A).link.hasGmSecret, true);
  assert.equal(journalOf(ctx.foundry, A).ownership, 2, "unticked, no journal holds a GM secret: the journal follows the article's access");
  // a defective package line must not be written either
  const lines = ctx.site.packages.get([...ctx.site.packages.keys()][0]).trim().split("\n").map(l => JSON.parse(l));
  assert.ok(lines.every(l => l.access !== "gmSecret" && !JSON.stringify(l).includes("Réservé au MJ")));
});

test("a package line that carries a gm secret while the box is off is refused, not written", async () => {
  const ctx = world();
  ctx.site.add({ id: D, title: "Piégé", entryType: "Note", access: "public", doc: doc(p("Ok."), secret(9, "Fuite.")) });
  const realStart = ctx.site.api.startJob;
  ctx.site.api.startJob = async (args) => {
    const res = await realStart(args);
    const id = res.body.jobId, text = ctx.site.packages.get(id);
    ctx.site.packages.set(id, text + JSON.stringify({ ...ctx.site.body(ctx.site.articles.get(D), true), id: guidN(777), title: "Fuite" }) + "\n");
    return res;
  };
  await firstImport(ctx);
  assert.equal(journalOf(ctx.foundry, guidN(777)), undefined);
  assert.doesNotMatch([...ctx.foundry.journals.values()].map(j => j.pages[0].text.content).join(""), /Fuite/);
  assert.equal(ctx.engine.inspect().lastPackage.refused[0].code, "SECRET_NOT_ALLOWED");
});

test("with « Inclure les secrets » the secret articles and blocks come, and a readable article holding a gm block is GM only", async () => {
  const ctx = world();
  ctx.foundry.settings.set(SETTINGS.includeSecrets, true);
  ctx.site.add({ id: D, title: "Secret du roi", entryType: "Note", access: "gmSecret", doc: doc(p("Caché.")) });
  ctx.site.articles.get(A).doc = doc(p("Public."), secret(7, "Réservé au MJ."));
  await firstImport(ctx);
  assert.ok(journalOf(ctx.foundry, D));
  assert.equal(journalOf(ctx.foundry, D).ownership, 0);
  assert.match(journalOf(ctx.foundry, A).pages[0].text.content, /Réservé au MJ/);
  assert.equal(journalOf(ctx.foundry, A).ownership, 0, "the journal is closed while it holds a GM secret");
  assert.equal(journalOf(ctx.foundry, B).ownership, 2);
  assert.equal(journalOf(ctx.foundry, A).link.secretsIncluded, true);
  assert.equal(await ctx.engine.closeIfGmSecret(journalIdFor(B)), false);
  journalOf(ctx.foundry, B).pages[0].text.content = '<section class="secret" id="00000000-0000-4000-8000-0000000000bb"><p>Nouveau secret</p></section>';
  assert.equal(await ctx.engine.closeIfGmSecret(journalIdFor(B)), true);
  assert.equal(journalOf(ctx.foundry, B).ownership, 0);
});

test("a push without secrets sends secretsIncluded false and a gm section written in Foundry is refused before any request", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = '<p>Ok.</p><section class="secret" id="00000000-0000-4000-8000-0000000000cc"><p>Mon secret</p></section>';
  const view = await ctx.engine.refresh();
  assert.equal(rowOf(view, A).state, STATE.cannotSend);
  assert.equal(ctx.site.saved ?? 0, 0);
});

test("changing « Inclure les secrets » starts a bulk read for the new setting and re-pulls only the untouched journals", async () => {
  const ctx = world();
  ctx.site.articles.get(A).doc = doc(p("Public."), secret(7, "Réservé au MJ."));
  await firstImport(ctx);
  journalOf(ctx.foundry, B).pages[0].text.content = "<p>Touché par le MJ.</p>";
  const started = await ctx.engine.setIncludeSecrets(true);
  assert.equal(started.ok, true);
  await ctx.engine.whenIdle();
  assert.equal(ctx.foundry.settings.get(SETTINGS.includeSecrets), true);
  assert.match(journalOf(ctx.foundry, A).pages[0].text.content, /Réservé au MJ/);
  assert.equal(journalOf(ctx.foundry, A).ownership, 0);
  assert.match(journalOf(ctx.foundry, B).pages[0].text.content, /Touché par le MJ/, "a journal the GM touched is left for the plan");
  assert.equal(ctx.foundry.deleteCalls.length, 0);
  assert.equal(ctx.engine.inspect().state.history[0].kind, "recheck");
});

// ── the job ─────────────────────────────────────────────────────────────────

test("the job is followed at the site's pace, with its position and progress, and ends with a notification when the window is closed", async () => {
  const ctx = world();
  ctx.site.jobScript = ["queued", "running", "running"];
  const seen = [];
  ctx.engine.subscribe(() => { const j = ctx.engine.jobView(); if (j) seen.push(`${j.state}:${j.position}:${j.done}`); });
  await ctx.engine.refresh();
  const started = await ctx.engine.startImport();
  assert.equal(started.ok, true);
  assert.equal(started.estimatedSeconds, 360);
  assert.equal(ctx.foundry.settings.get(SETTINGS.liveJobId), started.jobId, "saved with the world so a reload finds it again");
  await ctx.engine.whenIdle();
  assert.ok(seen.some(s => s.startsWith("queued:2")));
  assert.ok(seen.some(s => s.startsWith("running:0")));
  assert.equal(ctx.sleeps.filter(ms => ms === 5000).length, 3, "waited pollAfterMs as answered");
  assert.equal(ctx.foundry.settings.get(SETTINGS.liveJobId), "");
  assert.equal(ctx.engine.jobView().state, JOB_STATE.done);
  assert.deepEqual(ctx.foundry.notices.map(n => [n.state, n.count]), [["done", 3]]);
  ctx.foundry.windowIsOpen = true;
  const ctx2 = world(); ctx2.foundry.windowIsOpen = true;
  await firstImport(ctx2);
  assert.deepEqual(ctx2.foundry.notices, [], "no notification while the window is open");
});

test("a failed job ends with a notification that says what was received, and keeps what was received", async () => {
  const ctx = world();
  ctx.site.jobScript = ["running", { state: "failed", done: 2, failure: { code: "STORAGE" } }];
  await ctx.engine.refresh();
  await ctx.engine.startImport();
  await ctx.engine.whenIdle();
  assert.deepEqual(ctx.foundry.notices.map(n => [n.state, n.done, n.total]), [["stopped", 2, 3]]);
  assert.equal(ctx.foundry.settings.get(SETTINGS.liveJobId), "");
  assert.equal(ctx.engine.jobView().failure.code, "STORAGE");
  assert.equal(ctx.engine.queueView().history[0].state, "error");
});

test("a second bulk job on one world is adopted, and a cooldown is reported, not started", async () => {
  const ctx = world();
  await ctx.engine.refresh();
  ctx.site.running = "job-live";
  ctx.site.jobs.set("job-live", { id: "job-live", polls: 0, total: 3 });
  ctx.site.packages.set("job-live", `${JSON.stringify({ formatVersion: 1, worldId: WORLD, includeSecrets: false, count: 0, cursor: "1" })}\n`);
  const adopted = await ctx.engine.startImport();
  assert.equal(adopted.adopted, true);
  assert.equal(adopted.jobId, "job-live");
  await ctx.engine.whenIdle();
  const ctx2 = world();
  await ctx2.engine.refresh();
  ctx2.site.cooldown = true;
  const refused = await ctx2.engine.startImport();
  assert.equal(refused.ok, false);
  assert.equal(refused.status, "BULK_COOLDOWN");
  assert.equal(refused.retryAfterMs, 1_500_000);
  assert.equal(ctx2.foundry.settings.get(SETTINGS.liveJobId), "");
});

test("a resumed job: the package read stops half way, a reload picks the job up from its id and finishes without duplicates", async () => {
  const ctx = setup({ chunk: 200 });
  for (let i = 0; i < 70; i++) ctx.site.add({ id: guidN(50 + i), title: `Article ${i}`, doc: doc(p(`Texte ${i}.`)) });
  ctx.foundry.brokenAfterLines = 60;
  await ctx.engine.refresh();
  await ctx.engine.startImport();
  await ctx.engine.whenIdle();
  const job = ctx.engine.jobView();
  assert.equal(job.state, JOB_STATE.failed);
  assert.equal(job.resumable, true);
  assert.notEqual(ctx.foundry.settings.get(SETTINGS.liveJobId), "", "the id stays saved");
  assert.equal(ctx.foundry.journals.size, 50, "the first group arrived and stays");
  assert.equal(ctx.engine.inspect().state.firstImportAtUtc, undefined, "not done: « Envoyer vers Atlas » stays off");
  assert.deepEqual(ctx.foundry.notices.map(n => n.state), ["stopped"]);
  // Foundry reloads: a new engine, the same world data
  ctx.foundry.brokenAfterLines = null;
  ctx.foundry.notices.length = 0;
  ctx.site.running = ctx.foundry.settings.get(SETTINGS.liveJobId);
  const reloaded = ctx.make();
  await reloaded.resume();
  assert.equal(ctx.foundry.journals.size, 70);
  assert.equal(reloaded.jobView().state, JOB_STATE.done);
  assert.ok(reloaded.inspect().state.firstImportAtUtc);
  assert.equal(ctx.foundry.settings.get(SETTINGS.liveJobId), "");
  assert.equal([...ctx.foundry.journals.values()].filter(j => j.link).length, 70);
  assert.deepEqual(ctx.foundry.createBatches, [50, 20]);
});

test("a package that cannot be read keeps its real cause: logged to the console and written in the report", async () => {
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    // The download itself fails, as a browser does when storage refuses the cross-origin request.
    const blocked = world();
    blocked.foundry.adapter.fetchPackage = () => (async function* () { throw new TypeError("Failed to fetch"); })();
    await blocked.engine.refresh();
    await blocked.engine.startImport();
    await blocked.engine.whenIdle();
    assert.equal(blocked.engine.jobView().failure.code, "unreadable", "the window's sentence is unchanged");
    assert.equal(logged.length, 1);
    assert.match(String(logged[0][0]), /could not be read into journals \(unreadable\)/);
    assert.equal(logged[0][1].cause.message, "Failed to fetch", "the error underneath travels with it");
    assert.match(blocked.engine.report(), / · unreadable · Failed to fetch$/m);

    // Foundry refuses to create the journals (another module's hook, a validation): the same sentence, another cause.
    const refused = world();
    refused.foundry.adapter.journals.createMany = async () => { throw new Error("JournalEntry validation errors: name: may not be undefined"); };
    await refused.engine.refresh();
    await refused.engine.startImport();
    await refused.engine.whenIdle();
    assert.equal(logged.length, 2);
    assert.match(refused.engine.report(), / · unreadable · JournalEntry validation errors: name: may not be undefined$/m);
  } finally { console.error = originalError; }
});

test("cancelling the job clears it", async () => {
  const ctx = world();
  ctx.site.jobScript = ["running", "running", "running"];
  await ctx.engine.refresh();
  await ctx.engine.startImport();
  assert.ok(ctx.engine.jobView().jobId);
  const cancelled = await ctx.engine.cancelJob();
  assert.equal(cancelled.ok, true);
  assert.equal(ctx.engine.jobView(), null);
  assert.equal(ctx.foundry.settings.get(SETTINGS.liveJobId), "");
});

// ── the queue and the report ────────────────────────────────────────────────

test("the queue keeps the last twenty operations with the Foundry world", async () => {
  const ctx = world();
  await firstImport(ctx);
  for (let i = 0; i < 22; i++) {
    journalOf(ctx.foundry, A).pages[0].text.content = `<p>Version ${i}.</p>`;
    const view = await ctx.engine.refresh();
    await ctx.engine.sync({ rows: view.rows });
  }
  const queue = ctx.engine.queueView();
  assert.equal(queue.history.length, 20);
  assert.equal(queue.history[0].kind, "sync");
  assert.equal(queue.history[0].sent, 1);
  assert.equal(queue.live, null);
});

test("the report holds versions, ids, counts and codes, never a title, a name or a text", async () => {
  const ctx = world();
  await firstImport(ctx);
  journalOf(ctx.foundry, A).pages[0].text.content = "<p>Texte privé du MJ.</p>";
  await ctx.engine.refresh();
  ctx.site.failNext = { name: "save", status: "VALIDATION_FAILED", http: 422, body: { errors: [{ code: "MALFORMED_BODY" }] } };
  await ctx.engine.sync({ rows: (await ctx.engine.refresh()).rows });
  const text = ctx.engine.report();
  assert.match(text, /rapport de synchronisation/);
  assert.match(text, /Module 0\.7\.0 · Foundry 14\.371 · dnd5e 6\.0\.6/);
  assert.match(text, /Site : https:\/\/www\.jdr\.ninja/);
  assert.match(text, new RegExp(`Monde Atlas : ${WORLD}`));
  assert.match(text, /Articles : 3 \(/);
  assert.match(text, /Personnages : 12 \(liés 9\)/);
  assert.match(text, /Dernière erreur : \S+ · MALFORMED_BODY · article 00000000-…/);
  for (const forbidden of ["Althar", "Cité", "Guilde", "Brouillon du roi", "Texte privé", "Une grande cité", "Bearer"]) {
    assert.ok(!text.includes(forbidden), `the report must not contain "${forbidden}"`);
  }
  const copied = await ctx.engine.copyReport();
  assert.equal(copied.ok, true);
  assert.deepEqual(ctx.foundry.copied, [copied.text]);
});

test("no automatic deletion anywhere: a whole run over deleted, excluded and refused rows never deletes a journal", async () => {
  const ctx = world();
  await firstImport(ctx);
  ctx.site.remove(A);
  ctx.site.remove(C);
  ctx.foundry.journals.delete(journalIdFor(B));
  const view = await ctx.engine.refresh();
  await ctx.engine.sync({ rows: view.rows.map(r => ({ ...r, ticked: true, action: r.action === ACTION.choose ? ACTION.receiveAgain : r.action })) });
  assert.deepEqual(ctx.foundry.deleteCalls, []);
});

test("the engine's own files never name a Foundry global", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const dir = new URL("../scripts/atlas/sync/", import.meta.url);
  for (const name of await readdir(dir)) {
    if (!name.endsWith(".js") || name === "foundry-adapter.js" || name === "index.js") continue;
    const source = (await readFile(new URL(name, dir), "utf8")).split("\n").filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    assert.doesNotMatch(source, /(?<![.\w])(game|ui|Hooks|foundry|canvas|CONFIG|JournalEntry|Folder)\s*[.?\[(]/, name);
    assert.doesNotMatch(source, /navigator\.clipboard|crypto\.subtle|randomUUID|\bdocument\./, name);
  }
});

test("toHtml and the stored journal agree: a received article is « À jour » at once", async () => {
  const ctx = world();
  await firstImport(ctx);
  const html = toHtml(ctx.site.articles.get(A).doc, { journalIdOfEntry: () => null });
  assert.equal(journalOf(ctx.foundry, A).pages[0].text.content, html);
  assert.ok(rowOf(await ctx.engine.refresh(), A).state === STATE.upToDate);
});

test("the first-import estimate is the count times 0.75 s, the contract's own example (480 articles, 360 seconds)", async () => {
  const ctx = world();
  for (let i = 0; i < 480; i += 1) ctx.site.add({ id: guidN(1000 + i), title: `Article ${i}`, doc: doc(p("Texte")) });
  await ctx.engine.context();
  const first = await ctx.engine.refresh();
  const count = first.firstImport.toImport;
  assert.equal(first.firstImport.estimatedSeconds, Math.ceil(count * IMPORT_SECONDS_PER_ARTICLE));
  assert.equal(Math.ceil(480 * IMPORT_SECONDS_PER_ARTICLE), 360);
  assert.equal(first.firstImport.estimatedMinutes, Math.max(1, Math.round(first.firstImport.estimatedSeconds / 60)));
});

// ── a pending bulk job holds the world and the secrets setting ──────────────

const untouched = (ctx, call) => {
  const before = [ctx.foundry.settings.get(SETTINGS.worldId), ctx.foundry.settings.get(SETTINGS.includeSecrets)];
  return call().then(result => {
    assert.deepEqual(result, { ok: false, status: "JOB_ALREADY_RUNNING" });
    assert.deepEqual([ctx.foundry.settings.get(SETTINGS.worldId), ctx.foundry.settings.get(SETTINGS.includeSecrets)], before, "no setting written");
  });
};
const refusedBoth = async ctx => {
  await untouched(ctx, () => ctx.engine.chooseWorld("world-2"));
  await untouched(ctx, () => ctx.engine.setIncludeSecrets(true));
};
const allowedBoth = async ctx => {
  assert.equal(ctx.engine.jobPending(), false);
  assert.deepEqual(await ctx.engine.chooseWorld("world-2"), { ok: true, status: "OK" });
  assert.equal(ctx.foundry.settings.get(SETTINGS.worldId), "world-2");
  assert.equal((await ctx.engine.setIncludeSecrets(false)).ok, true);
};

test("a job that is queued or running holds the world and the secrets setting; once done they are free", async () => {
  const ctx = world();
  ctx.site.jobScript = ["queued", "running"];
  await ctx.engine.refresh();
  await ctx.engine.startImport();
  assert.equal(ctx.engine.jobPending(), true);
  await refusedBoth(ctx);
  await ctx.engine.whenIdle();
  assert.equal(ctx.engine.jobView().state, JOB_STATE.done);
  await allowedBoth(ctx);
});

test("a stopped job that can resume holds them; one that failed for good, or was cancelled, does not", async () => {
  const resumable = setup({ chunk: 200 });
  for (let i = 0; i < 70; i++) resumable.site.add({ id: guidN(50 + i), title: `Article ${i}`, doc: doc(p(`Texte ${i}.`)) });
  resumable.foundry.brokenAfterLines = 60;
  await resumable.engine.refresh();
  await resumable.engine.startImport();
  await resumable.engine.whenIdle();
  assert.equal(resumable.engine.jobView().resumable, true);
  await refusedBoth(resumable);

  const failed = world();
  failed.site.jobScript = ["running", { state: "failed", done: 2, failure: { code: "STORAGE" } }];
  await failed.engine.refresh();
  await failed.engine.startImport();
  await failed.engine.whenIdle();
  assert.equal(failed.engine.jobView().state, JOB_STATE.failed);
  await allowedBoth(failed);

  const cancelled = world();
  cancelled.site.jobScript = ["queued", "queued", "queued"];
  await cancelled.engine.refresh();
  await cancelled.engine.startImport();
  assert.equal(cancelled.engine.jobPending(), true);
  assert.equal((await cancelled.engine.cancelJob()).ok, true);
  await cancelled.engine.whenIdle();
  await allowedBoth(cancelled);
});

test("a job id saved with the world and not followed yet (a reload) holds them too", async () => {
  const ctx = world();
  ctx.foundry.settings.set(SETTINGS.liveJobId, "job-saved");
  assert.equal(ctx.engine.jobPending(), true);
  await refusedBoth(ctx);
  ctx.foundry.settings.set(SETTINGS.liveJobId, "");
  await allowedBoth(ctx);
});
