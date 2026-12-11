// The article, ticket and job calls of the API client, the characters' managedBy / takeOver / rulesEdition rules, and the
// real adapter against fake Foundry globals (lot M3). Plain Node.
//   node --test tests/article-sync-api.test.mjs

import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { AtlasApi, atlasRequest, cancelAtlasRequests } from "../scripts/atlas/api.js";
import { pushActor, createActor } from "../scripts/atlas/sync.js";
import { rulesEdition } from "../scripts/atlas/converter.js";
import { stubFullSheets } from "./full-sheet-stub.mjs";
import { managedByOf, characterPushOptions, routineCharacterPlan, isManagedOnSite } from "../scripts/atlas/sync/characters.js";
import { createTransport } from "../scripts/atlas/sync/transport.js";
import { refusalKey, cursorExpiredKey } from "../scripts/atlas/sync/keys.js";
import { buildReport, localizedReportLabels, REPORT_LABELS } from "../scripts/atlas/sync/report.js";

globalThis.foundry = { applications: { api: {} }, data: { operators: { ForcedDeletion: class {} } }, utils: { isNewerVersion: (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0 } };
const originalFetch = globalThis.fetch;
let settings, requests, rules;

const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
const actor = (id, flagLink = { atlasCharacterId: `atlas-${id}` }) => {
  const flags = { "jdr-ninja": { atlasLink: flagLink } };
  return { id, name: id, type: "character", system: {}, itemTypes: {}, img: null, flags, getFlag: (s, k) => flags[s]?.[k],
    setFlag: async (s, k, v) => { (flags[s] ??= {})[k] = v; } };
};

beforeEach(() => {
  settings = new Map([["atlasEnabled", true], ["accountToken", "fixture-account-token"], ["accountOrigin", "https://www.jdr.ninja"], ["atlasWorldId", "w 1"]]);
  rules = "modern"; requests = [];
  globalThis.game = {
    user: { isGM: true }, modules: new Map(), system: { id: "dnd5e", version: "5.3.0" },
    settings: { get: (m, key) => { if (m === "dnd5e") { if (rules === undefined) throw new Error("not registered"); return rules; } return settings.get(key); }, set: async (_m, key, value) => { settings.set(key, value); } },
    i18n: { localize: key => key, format: key => key, lang: "fr" }
  };
  globalThis.fetch = async (url, options) => { requests.push({ url, options, body: options?.body ? JSON.parse(options.body) : null }); return reply({ contractVersion: 2, status: "OK", syncedAtUtc: "2026-11-28T12:00:00Z" }); };
  stubFullSheets();
});
afterEach(() => { cancelAtlasRequests(); globalThis.fetch = originalFetch; });

test("the article calls go to the world's routes with the right method and body", async () => {
  await AtlasApi.manifest({ includeSecrets: true });
  await AtlasApi.manifest({ cursor: "b3Bh", limit: 100 });
  await AtlasApi.readArticles(["a", "b"], { includeSecrets: false });
  await AtlasApi.saveArticle("a/1", { expectedRowVersion: 3, title: "T" });
  await AtlasApi.createArticle({ title: "T", access: "draft" });
  await AtlasApi.ticket("t_1");
  await AtlasApi.startJob({ includeSecrets: true });
  await AtlasApi.job("j1");
  await AtlasApi.job();
  await AtlasApi.cancelJob("j1");
  const seen = requests.map(r => `${r.options.method} ${r.url.replace("https://www.jdr.ninja/api/foundry/v1/atlas/worlds/w%201", "")}`);
  assert.deepEqual(seen, [
    "GET /articles?includeSecrets=true", "GET /articles?includeSecrets=false&cursor=b3Bh&limit=100", "POST /articles/read", "PUT /articles/a%2F1",
    "POST /articles", "GET /sync/tickets/t_1", "POST /sync/jobs", "GET /sync/jobs/j1", "GET /sync/jobs/current", "DELETE /sync/jobs/j1"
  ]);
  assert.deepEqual(requests[2].body, { ids: ["a", "b"], includeSecrets: false });
  assert.deepEqual(requests[6].body, { kind: "fullRead", includeSecrets: true });
  assert.ok(requests.every(r => r.options.headers["X-Jdr-Ninja-Client"] === "foundry-module"));
});

test("without a chosen world the article calls answer WORLD_REQUIRED and send nothing", async () => {
  settings.set("atlasWorldId", "");
  const res = await AtlasApi.manifest();
  assert.equal(res.status, "WORLD_REQUIRED");
  assert.equal(requests.length, 0);
});

// ── the transport ───────────────────────────────────────────────────────────

test("a 429 is waited out for the time the site gave and asked again; one without a wait is returned", async () => {
  const sleeps = [];
  let calls = 0, clock = 0;
  const api = { ticket: async () => ({}) };
  const transport = createTransport({ sleep: async ms => { sleeps.push(ms); clock += ms; }, now: () => clock, api });
  const res = await transport.call(async () => (++calls < 3 ? { ok: false, status: "TOO_MANY_REQUESTS", body: {}, retryAfterMs: 7000 } : { ok: true, status: "OK", body: {}, retryAfterMs: 0 }));
  assert.equal(res.status, "OK");
  assert.deepEqual(sleeps, [7000, 7000]);
  const bare = await transport.call(async () => ({ ok: false, status: "TOO_MANY_REQUESTS", body: {}, retryAfterMs: 0 }));
  assert.equal(bare.status, "TOO_MANY_REQUESTS");
});

test("a ticket the site no longer knows is asked again once; a ticket that never settles is given up", async () => {
  const sleeps = [];
  let first = 0;
  const api = { ticket: async () => ({ ok: false, status: "TICKET_NOT_FOUND", http: 404, body: {}, retryAfterMs: 0 }) };
  const transport = createTransport({ sleep: async ms => { sleeps.push(ms); }, now: () => 0, api });
  const res = await transport.call(async () => (first++ === 0 ? { ok: false, status: "QUEUED", body: { ticket: "t", pollAfterMs: 1500 }, retryAfterMs: 0 } : { ok: true, status: "OK", body: {}, retryAfterMs: 0 }));
  assert.equal(res.status, "OK");
  assert.deepEqual(sleeps, [1500]);
  const stuck = createTransport({ sleep: async () => {}, now: () => 0, api: { ticket: async () => ({ ok: false, status: "QUEUED", body: { ticket: "t", pollAfterMs: 1 }, retryAfterMs: 0 }) } });
  assert.equal((await stuck.call(async () => ({ ok: false, status: "QUEUED", body: { ticket: "t" }, retryAfterMs: 0 }))).status, "TICKET_TIMEOUT");
});

// ── characters ──────────────────────────────────────────────────────────────

test("managedBy is read from a list or lookup item; a missing field is managed by Foundry", () => {
  assert.equal(managedByOf({ managedBy: "site" }), "site");
  assert.equal(managedByOf({ managedBy: "foundry" }), "foundry");
  assert.equal(managedByOf({}), "foundry");
  assert.equal(managedByOf(undefined), "foundry");
  assert.equal(isManagedOnSite({ managedBy: "site" }), true);
});

test("a character managed on the site is never pushed in a routine sync: no request leaves", async () => {
  const pc = actor("pc");
  const plan = routineCharacterPlan([{ actor: pc, target: { managedBy: "site" } }, { actor: actor("other"), target: { managedBy: "foundry" } }]);
  assert.deepEqual([plan.push.length, plan.skipped.length], [1, 1]);
  const result = await pushActor(pc, characterPushOptions({ managedBy: "site" }));
  assert.equal(result.ok, false);
  assert.equal(result.status, "CHARACTER_MANAGED_ON_SITE");
  assert.equal(requests.length, 0);
});

test("the push that follows a link the GM just confirmed carries takeOver, and only that one", async () => {
  const pc = actor("pc");
  const routine = await pushActor(pc, characterPushOptions({ managedBy: "foundry" }));
  assert.equal(routine.ok, true);
  assert.equal(requests[0].body.takeOver, undefined);
  assert.equal(characterPushOptions({ managedBy: "foundry" }, { confirmedLink: true }).takeOver, false, "a character managed by Foundry needs no take-over");
  const taken = await pushActor(pc, characterPushOptions({ managedBy: "site" }, { confirmedLink: true }));
  assert.equal(taken.ok, true);
  assert.equal(requests[1].body.takeOver, true);
  assert.equal(requests[1].url.includes("/worlds/w%201/characters/atlas-pc"), true);
});

test("the site's 409 CHARACTER_MANAGED_ON_SITE comes back as a status, nothing is marked synced", async () => {
  globalThis.fetch = async () => reply({ contractVersion: 2, status: "CHARACTER_MANAGED_ON_SITE" }, 409);
  const pc = actor("pc");
  const result = await pushActor(pc);
  assert.equal(result.status, "CHARACTER_MANAGED_ON_SITE");
  assert.equal(pc.flags["jdr-ninja"].atlasLink.syncedAtUtc, undefined);
});

test("a dnd5e push carries rulesEdition: 2024 for modern, 2014 for legacy or a missing setting; and its full sheet", async () => {
  const pc = actor("pc");
  await pushActor(pc);
  rules = "legacy"; await pushActor(pc);
  rules = undefined; await pushActor(pc);
  await createActor(actor("new", null), "campaign", false);
  assert.deepEqual(requests.map(r => r.body.rulesEdition), ["2024", "2014", "2014", "2014"]);
  assert.ok(requests.every(r => r.body.fullSheet.system === "dnd5e" && r.body.fullSheet.version === 1));
  assert.equal(rulesEdition("pf2e"), undefined);
});

test("a refusal's language key: a converter code, the site's secret and first-sync codes, the generic validation", () => {
  assert.equal(refusalKey({ code: "boxInBox", kind: "converter" }), "JDRNINJA.sync.refusal.boxInBox");
  assert.equal(refusalKey({ code: "SECRET_NOT_ALLOWED", kind: "site" }), "JDRNINJA.sync.refusal.secretNotAllowed");
  assert.equal(refusalKey({ code: "FIRST_SYNC_REQUIRED", kind: "site" }), "JDRNINJA.sync.refusal.firstSyncRequired");
  assert.equal(refusalKey({ code: "MALFORMED_BODY", kind: "site", status: "VALIDATION_FAILED" }), "JDRNINJA.sync.refusal.validation");
  assert.equal(refusalKey({ code: "LIMIT_REACHED", kind: "site", status: "LIMIT_REACHED" }), "JDRNINJA.sync.refusal.limitReached");
  assert.equal(refusalKey({ code: "unknownNode", kind: "converter" }), "JDRNINJA.sync.refusal.unknownBlock");
  assert.equal(refusalKey({ code: "conversionFailed", kind: "converter" }), "JDRNINJA.sync.refusal.unknownBlock");
  assert.equal(refusalKey({ code: "TICKET_NOT_FOUND", kind: "site", status: "TICKET_NOT_FOUND" }), null);
  assert.equal(cursorExpiredKey(), "JDRNINJA.sync.cursorExpired");
});

test("article bodies and tickets are read with a 2 MiB response cap; every other call keeps the default 1 MiB", async () => {
  const big = (bytes) => reply({ contractVersion: 2, status: "OK", items: [{ id: "a", text: "x".repeat(bytes) }] });
  globalThis.fetch = async () => big(1.5 * 1024 * 1024);
  const read = await AtlasApi.readArticles(["a"]);
  assert.equal(read.ok, true, "a 1.5 MiB article body is accepted");
  const ticket = await AtlasApi.ticket("t_1");
  assert.equal(ticket.ok, true, "so is the ticket that carries it");
  const manifest = await AtlasApi.manifest();
  assert.equal(manifest.ok, false, "the manifest keeps the 1 MiB cap");
  globalThis.fetch = async () => big(2.5 * 1024 * 1024);
  assert.equal((await AtlasApi.readArticles(["a"])).ok, false, "beyond 2 MiB is refused");
  const custom = await atlasRequest("/articles", { world: true, maxResponseBytes: 3 * 1024 * 1024 });
  assert.equal(custom.ok, true, "atlasRequest passes maxResponseBytes on");
});

test("the report labels read the interface language, and keep the French default for a missing string", () => {
  const fr = { "JDRNINJA.report.site": "Website", "JDRNINJA.report.state.upToDate": "aktuell" };
  const labels = localizedReportLabels(key => fr[key] ?? key);
  assert.equal(labels.site, "Website");
  assert.equal(labels.account, REPORT_LABELS.account);
  assert.equal(labels.state.upToDate, "aktuell");
  assert.equal(labels.state.excluded, REPORT_LABELS.state.excluded);
  assert.equal(buildReport({ origin: "https://x", moduleVersion: "1" }, labels).split(/\r?\n/)[2], "Website : https://x");
});

test("the language files carry the new sync keys in the five languages, and the French fallback table says the site's words", async () => {
  const { readFileSync } = await import("node:fs");
  const { ENTRY_TYPE_LABELS } = await import("../scripts/atlas/sync/foundry-adapter.js");
  const files = Object.fromEntries(["fr", "en", "es", "de", "it"].map(l => [l, JSON.parse(readFileSync(new URL(`../lang/${l}.json`, import.meta.url), "utf8"))]));
  const keys = ["sync.folderName", "sync.cursorExpired", "sync.refusal.unknownBlock", "sync.refusal.limitReached",
    ...Object.keys(ENTRY_TYPE_LABELS).flatMap(type => [`sync.entryType.${type}`, `sync.entryType.${type}Plural`]),
    ...Object.keys(REPORT_LABELS).filter(k => k !== "state" && k !== "job").map(k => `report.${k}`),
    ...Object.keys(REPORT_LABELS.state).map(k => `report.state.${k}`)];
  for (const [lang, file] of Object.entries(files)) for (const key of keys) assert.ok(file[`JDRNINJA.${key}`], `${lang} lacks ${key}`);
  for (const [type, [one, many]] of Object.entries(ENTRY_TYPE_LABELS)) {
    assert.equal(files.fr[`JDRNINJA.sync.entryType.${type}`], one);
    assert.equal(files.fr[`JDRNINJA.sync.entryType.${type}Plural`], many);
  }
  for (const [name, text] of Object.entries(REPORT_LABELS)) if (typeof text === "string" && name !== "title" && name !== "job") assert.equal(files.fr[`JDRNINJA.report.${name}`], text);
});
