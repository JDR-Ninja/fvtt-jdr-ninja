import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

globalThis.foundry = { utils: { isNewerVersion: (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0 } };
const { AtlasApi, atlasRequest, atlasWorldId, cancelAtlasRequests } = await import("../scripts/atlas/api.js");
const { connectionStamp } = await import("../scripts/atlas/availability.js");
const { STATUS, STATUS_TEXT, SYNC_STATUS, CONTRACT_VERSION, localizeStatus } = await import("../scripts/atlas/constants.js");
const { checkAccountNotice, hasRetiredAtlasToken } = await import("../scripts/atlas/account-notice.js");

const copy = JSON.parse(await readFile(new URL("../lang/fr.json", import.meta.url), "utf8"));
const originalFetch = globalThis.fetch;
let settings, requests, notices, documents, deleted;
const reply = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers });

beforeEach(() => {
  settings = new Map([["atlasEnabled", true], ["accountToken", "account-token"], ["accountOrigin", "https://www.jdr.ninja"],
    ["atlasWorldId", "world 1"], ["atlasAccountNotice", ""]]);
  requests = []; notices = []; deleted = []; documents = new Map();
  globalThis.game = {
    user: { isGM: true, id: "gm" }, users: { activeGM: { id: "gm" } },
    modules: new Map([["jdr-ninja", { version: "0.7.0" }]]), system: { id: "dnd5e", version: "5.3.0" },
    settings: { get: (_module, key) => settings.get(key), set: async (_module, key, value) => settings.set(key, value),
      storage: new Map([["world", { getSetting: key => documents.get(key) }]]) },
    i18n: { localize: key => copy[key] ?? key },
  };
  globalThis.ui = { notifications: { info: (message, options) => notices.push(["info", message, options]),
    warn: (message, options) => notices.push(["warn", message, options]) } };
  globalThis.fetch = async (url, options) => { requests.push({ url, options }); return reply({ contractVersion: 2, status: "OK", items: [] }); };
});
afterEach(() => { cancelAtlasRequests(); globalThis.fetch = originalFetch; });

// ── the request layer of the Atlas client ───────────────────────────────────

test("Atlas speaks with the account's token and address, the module's version and the chosen world in the path", async () => {
  settings.set("accountOrigin", "http://localhost:7111");
  assert.equal(atlasWorldId(), "world 1");
  await AtlasApi.worlds();
  await AtlasApi.whoami();
  await AtlasApi.campaigns();
  await AtlasApi.characters("camp/1", { q: "al", page: 2, pageSize: 10 });
  await AtlasApi.lookup(["a", "b"]);
  await AtlasApi.push("char 1", { name: "Aldric" });
  await AtlasApi.create("camp", { name: "Aldric" });
  assert.deepEqual(requests.map(({ url, options }) => [options.method, url.replace("http://localhost:7111/api/foundry/v1/atlas", "")]), [
    ["GET", "/worlds"], ["GET", "/whoami"], ["GET", "/worlds/world%201/campaigns"],
    ["GET", "/worlds/world%201/campaigns/camp%2F1/characters?page=2&pageSize=10&q=al"], ["POST", "/worlds/world%201/characters/lookup"],
    ["POST", "/worlds/world%201/characters/char%201"], ["POST", "/worlds/world%201/campaigns/camp/characters"]]);
  for (const { options } of requests) {
    assert.equal(options.headers.Authorization, "Bearer account-token");
    assert.equal(options.headers["X-Jdr-Ninja-Client"], "foundry-module");
    assert.equal(options.headers["X-Jdr-Ninja-Client-Version"], "0.7.0");
  }
  // The bodies carry the envelope's contract version.
  assert.equal(CONTRACT_VERSION, 2);
  assert.deepEqual(JSON.parse(requests[4].options.body), { contractVersion: 2, ids: ["a", "b"] });
  assert.equal(JSON.parse(requests[5].options.body).contractVersion, 2);
});

test("a world-level route waits for a world, any route for an account, and neither sends anything without them", async () => {
  settings.set("atlasWorldId", "");
  assert.deepEqual((({ ok, status }) => ({ ok, status }))(await AtlasApi.campaigns()), { ok: false, status: STATUS.WORLD_REQUIRED });
  assert.equal((await AtlasApi.worlds()).ok, true, "the list of worlds does not need one");
  settings.set("atlasWorldId", false);
  assert.equal(atlasWorldId(), "", "a setting that is not a string is no world");
  settings.set("atlasWorldId", "w"); settings.set("accountToken", "");
  assert.equal(AtlasApi.hasAccount(), false);
  assert.equal((await AtlasApi.worlds()).status, STATUS.INVALID_TOKEN);
  settings.set("accountToken", "t");
  assert.equal(AtlasApi.hasAccount(), true);
  assert.equal(requests.length, 1, "only the list of worlds went out");
  // A player, a world switched off: the gate of every Atlas entry point is unchanged.
  settings.set("atlasEnabled", false);
  assert.equal((await AtlasApi.worlds()).status, STATUS.INTEGRATION_DISABLED);
  assert.equal(requests.length, 1);
});

test("the contract's answers: the envelope's status wins, an unknown contract or a 426 asks for an update, the pace is read", async () => {
  const answer = (data, status, headers) => { globalThis.fetch = async () => reply(data, status, headers); return AtlasApi.worlds(); };
  const ok = await answer({ contractVersion: 2, status: "OK", items: [{ id: "w" }], retryAfterMs: 4200 });
  assert.deepEqual([ok.ok, ok.status, ok.http, ok.retryAfterMs, ok.body.items.length], [true, "OK", 200, 4200, 1]);
  for (const [data, status, expected] of [
    [{ contractVersion: 2, status: "WORLD_NOT_FOUND" }, 404, "WORLD_NOT_FOUND"],
    [{ contractVersion: 2, status: "CHARACTER_MANAGED_ON_SITE" }, 409, "CHARACTER_MANAGED_ON_SITE"],
    [{ contractVersion: 2, status: "ARTICLE_CONFLICT", currentRowVersion: 3 }, 409, "ARTICLE_CONFLICT"],
    [{ contractVersion: 2, status: "WRONG_DEVICE_KIND" }, 403, "WRONG_DEVICE_KIND"],
    [{ contractVersion: 2, status: "INVALID_TOKEN" }, 401, "INVALID_TOKEN"],
    [{ contractVersion: 2, status: "MODULE_OUTDATED" }, 426, "MODULE_OUTDATED"],
    [{ contractVersion: 2, status: "QUEUED", ticket: "t_1", pollAfterMs: 2000 }, 202, "QUEUED"],
    [{ contractVersion: 1, status: "OK", items: [] }, 200, "MODULE_OUTDATED"],
    [{ contractVersion: 3, status: "OK" }, 200, "MODULE_OUTDATED"],
    [{ message: "Upgrade Required" }, 426, "MODULE_OUTDATED"],
    [{ contractVersion: 1, status: "INVALID_CLIENT_HEADER" }, 403, "MODULE_OUTDATED"],
    [{ error: { code: "invalidClientHeader" } }, 403, "INVALID_CLIENT_HEADER"],
  ]) {
    const result = await answer(data, status);
    assert.equal(result.status, expected, JSON.stringify(data));
    assert.equal(result.ok, false);
    assert.equal(result.http, status);
  }
  const limited = await answer({ contractVersion: 2, status: "TOO_MANY_REQUESTS" }, 429, { "Retry-After": "7" });
  assert.deepEqual([limited.status, limited.retryAfterMs], ["TOO_MANY_REQUESTS", 7000]);
  assert.equal((await answer("<html>", 502)).status, STATUS.SERVER_ERROR);
});

test("atlasRequest is the one door for the article routes: world prefix, PUT and DELETE, a signal of its own", async () => {
  await atlasRequest("/articles/a1", { world: true, method: "PUT", body: { expectedRowVersion: 9 } });
  await atlasRequest("/sync/jobs/j1", { world: true, method: "DELETE" });
  globalThis.fetch = (_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  const controller = new AbortController();
  const aborted = atlasRequest("/worlds", { signal: controller.signal });
  controller.abort();
  assert.deepEqual(requests.slice(0, 2).map(({ url, options }) => [options.method, url.split("/atlas")[1], options.body ?? null]),
    [["PUT", "/worlds/world%201/articles/a1", '{"expectedRowVersion":9}'], ["DELETE", "/worlds/world%201/sync/jobs/j1", null]]);
  assert.equal((await aborted).status, STATUS.OPERATION_CANCELLED);
});

test("every status the GM can read has a sentence, from atlas.status or from the group that already says it", () => {
  for (const status of Object.values(STATUS)) {
    const key = STATUS_TEXT[status] ?? `JDRNINJA.atlas.status.${status}`;
    assert(key in copy, status);
    assert.equal(localizeStatus(status), copy[key]);
  }
  assert.equal(localizeStatus("MODULE_OUTDATED"), copy["JDRNINJA.status.moduleOutdated"]);
  assert.equal(localizeStatus("WORLD_NOT_FOUND"), copy["JDRNINJA.sync.blocked.notOwner"]);
  assert.equal(localizeStatus("SOMETHING_NEW"), copy["JDRNINJA.atlas.status.UNKNOWN"]);
  // The retired world token has no status of its own any more, and the sync codes are states, not sentences.
  assert.equal("TOKEN_REVOKED" in STATUS, false);
  assert.deepEqual(Object.keys(SYNC_STATUS).filter(code => code in STATUS), []);
});

test("the connection stamp follows the account's address and token and the chosen world, so a switch cancels what was in flight", () => {
  const before = connectionStamp();
  settings.set("atlasWorldId", "another");
  const world = connectionStamp();
  settings.set("accountToken", "other-token");
  const token = connectionStamp();
  settings.set("accountOrigin", "https://other.example");
  assert.equal(new Set([before, world, token, connectionStamp()]).size, 4);
});

// ── the one-time notice of the update ───────────────────────────────────────

const retired = (key, value) => documents.set(`jdr-ninja.${key}`, { value, delete: async () => { deleted.push(key); documents.delete(`jdr-ninja.${key}`); } });

test("a world that still holds the old world token is told once, then the retired settings are deleted", async () => {
  retired("atlasToken", "old-world-token"); retired("atlasOrigin", "https://www.jdr.ninja");
  assert.equal(hasRetiredAtlasToken(), true);
  await checkAccountNotice();
  assert.equal(notices.length, 1);
  assert.deepEqual([notices[0][0], notices[0][2]], ["info", { permanent: true }]);
  assert.equal(notices[0][1], copy["JDRNINJA.atlas.accountNotice"]);
  assert.deepEqual(deleted.sort(), ["atlasOrigin", "atlasToken"]);
  assert.match(settings.get("atlasAccountNotice"), /^\d{4}-\d\d-\d\dT/);
  // The next load finds nothing: no second notice.
  await checkAccountNotice();
  assert.equal(notices.length, 1);
  assert.equal(hasRetiredAtlasToken(), false);
});

test("no notice without an old token, for a player, or for a GM who is not the active one; an old origin alone is cleaned up quietly", async () => {
  await checkAccountNotice();
  retired("atlasToken", "   ");
  await checkAccountNotice();
  assert.deepEqual([notices.length, deleted], [0, ["atlasToken"]], "an empty token tells nothing but is deleted");
  retired("atlasOrigin", "https://www.jdr.ninja");
  await checkAccountNotice();
  assert.deepEqual([notices.length, deleted.at(-1)], [0, "atlasOrigin"]);
  retired("atlasToken", "old-world-token");
  game.user.isGM = false;
  await checkAccountNotice();
  game.user.isGM = true; game.users.activeGM = { id: "other" };
  await checkAccountNotice();
  assert.deepEqual([notices.length, documents.has("jdr-ninja.atlasToken")], [0, true], "only the active GM acts");
  // The notice was already shown (a deletion that failed last time): the settings go, the sentence is not repeated.
  game.users.activeGM = { id: "gm" };
  settings.set("atlasAccountNotice", "2026-11-28T10:00:00.000Z");
  await checkAccountNotice();
  assert.deepEqual([notices.length, documents.has("jdr-ninja.atlasToken")], [0, false]);
});

test("the old standalone Atlas module still active is warned about, as before", async () => {
  game.modules.set("jdr-ninja-atlas-sync", { active: true });
  await checkAccountNotice();
  assert.deepEqual(notices, [["warn", copy["JDRNINJA.atlas.status.LEGACY_MODULE_ACTIVE"], { permanent: true }]]);
});
