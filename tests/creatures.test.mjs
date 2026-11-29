import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { requestJson } from "../scripts/auth/http.js";
import { pairDevice } from "../scripts/auth/device-flow.js";
import { CreatureClient } from "../scripts/creatures/api.js";
import { catalog, optionErrors, capabilities, selectedSource, generation, compatibilityCode, siteRangeOf, rangeLabels } from "../scripts/creatures/contract.js";
import { creatureMessage } from "../scripts/ui/states.js";
import { buildActor } from "../scripts/creatures/generated/dnd-foundry/export.mjs";
import { MAPPER_VERSION } from "../scripts/creatures/generated/dnd-foundry/version.mjs";
import { actorId, importCreature } from "../scripts/creatures/import.js";
import { gameFixture, capabilityFixture, catalogFixture, sourceFixture, resultFixture, requestId, identity } from "./creatures-fixture.mjs";
const websiteOutputs = JSON.parse(await readFile(new URL("./fixtures/creatures-native.json", import.meta.url), "utf8"));

test("all five API routes send the fixed header, generation has no retrieval mode, legacy endpoints remain independent", async () => {
  for (const path of ["/capabilities", "/generators/dnd/monsters/options", "/generators/dnd/npcs/options", "/generators/dnd/monsters/generate", "/generators/dnd/npcs/generate"]) {
    let headers;
    await requestJson({ origin: "https://www.jdr.ninja", path: `/api/foundry/v1${path}`,
      fetchImpl: async (_url, options) => { headers = options.headers; return new Response('{}'); } });
    assert.equal(headers["X-Jdr-Ninja-Client"], "foundry-module");
    assert.equal(headers["Idempotency-Replay-Only"], undefined);
  }
  let headers;
  await requestJson({ origin: "https://www.jdr.ninja", path: "/api/vtt-overlay/device/authorize",
    fetchImpl: async (_url, options) => { headers = options.headers; return new Response('{}'); } });
  assert(!headers["X-Jdr-Ninja-Client"]); assert(!headers["Idempotency-Replay-Only"]);
});
test("decompressed response limit rejects oversized and malformed streamed JSON", async () => {
  for (const body of ['{"text":"' + "a".repeat(200) + '"}', '{"bad":']) {
    const response = await requestJson({ origin: "https://www.jdr.ninja", path: "/api/foundry/v1/capabilities", maxResponseBytes: 100,
      fetchImpl: async () => new Response(body) });
    assert.equal(response.reason, "invalidResponse");
  }
});
test("pairing asks for no capability: one approval grants every feature", async () => {
  let body;
  await pairDevice({ origin: "https://www.jdr.ninja", request: async options => {
    body = options.body; return { ok: false, reason: "server" };
  } });
  assert.deepEqual(body, { kind: "foundry", deviceName: undefined });
});
test("capability validation reads the subscription alone (one approval grants everything), rejects inconsistent access", () => {
  for (const paid of [false, true]) assert(capabilities(capabilityFixture(paid)));
  const malformed = capabilityFixture(false); malformed.features.dndCreatures.allowed = true;
  assert.throws(() => capabilities(malformed));
  const notGranted = capabilityFixture(true); notGranted.features.dndCreatures.granted = false; notGranted.features.dndCreatures.allowed = false;
  notGranted.features.dndCreatures.reason = "devicePermissionRequired";
  assert.throws(() => capabilities(notGranted), error => error.code === "invalidResponse", "a permission to ask for no longer exists");
});
test("authoritative monster matrix preserves fractional CR and rejects unsupported legendary combinations", () => {
  const data = catalog(catalogFixture(), "monster");
  assert.deepEqual(optionErrors(data, data.defaults, "monster"), []);
  assert(optionErrors(data, { ...data.defaults, combatProfile: "legendaryLair" }, "monster").includes("challengeRating"));
  assert.deepEqual(optionErrors(data, { ...data.defaults, challengeRating: "15", combatProfile: "legendaryLair" }, "monster"), []);
  assert.deepEqual(optionErrors(data, { ...data.defaults, challengeRating: "quart" }, "monster"), ["challengeRating"]);
});
test("NPC random/preset/variant/role validation keeps an explicit requested CR", () => {
  const data = catalog(catalogFixture("npc"), "npc"), options = { ...data.defaults, challengeRating: "15" };
  assert.deepEqual(optionErrors(data, options, "npc"), []);
  assert(optionErrors(data, { ...options, variantId: "defender" }, "npc").includes("variantId"));
  assert.deepEqual(optionErrors(data, { ...options, presetId: "guard", variantId: "defender", role: "defense" }, "npc"), []);
  assert(optionErrors(data, { ...options, role: "support" }, "npc").includes("role"));
  assert.equal(options.challengeRating, "15");
});
test("selected-source validation and packaged mapping preserve website native output and shared pools", () => {
  assert.equal(websiteOutputs.mapperVersion, MAPPER_VERSION, "Refresh canonical fixtures when updating the mapper");
  for (const kind of ["monster", "npc"]) {
    const source = selectedSource(sourceFixture(kind), identity);
    assert.deepEqual(buildActor(source), websiteOutputs.actors[kind]);
    const actor = buildActor(source);
    const owner = actor.items.find(item => item.name === "venom1"), consumer = actor.items.find(item => item.name === "venom2");
    assert.equal(Object.values(consumer.system.activities)[0].consumption.targets[0].target, owner._id);
    assert.equal(actor.ownership.default, 0); assert.equal(actor.system.details.biography.public, "");
  }
});
test("selected-source rejects arbitrary native fields, unsafe attribution, dangling and duplicate records", () => {
  const mutations = [s => { s.flags = {}; }, s => { s.sourceUrl = "javascript:alert(1)"; },
    s => { s.records.push({ ...s.records[0] }); }, s => { s.records[0].system = {}; },
    s => { s.records.find(row => row.type === "damage")["owner-id"] = "missing"; },
    s => { s.records.find(row => row.id === "venom2")["resource-id"] = "missing"; },
    s => { delete s.entries.blade; }, s => { s.records[0].hp = "NaN"; },
    s => { s.biography = "a".repeat(262145); }];
  for (const mutate of mutations) { const source = sourceFixture(); mutate(source); assert.throws(() => selectedSource(source, identity)); }
});
test("generation must match the submitted request, selected language and pinned target", () => {
  const data = catalogFixture(), body = { requestId, catalogVersion: data.catalogVersion, options: data.defaults };
  assert(generation(resultFixture(body), body, "monster", identity));
  for (const mutate of [r => { r.requestId = "other"; }, r => { r.target = { ...r.target, systemVersion: "6.0.0" }; },
    r => { r.source.language = "en"; }, r => { r.requestedOptions.units = "metric"; }, r => { r.source.records[0].cr = "1"; }]) {
    const result = resultFixture(body); mutate(result); assert.throws(() => generation(result, body, "monster", identity));
  }
});
test("client never uses overlay entitlement and fails closed for permission/subscription denial", async () => {
  for (const [paid, code] of [[false, "tierRequired"]]) {
    const current = gameFixture(), calls = [];
    const client = new CreatureClient({ getGame: () => current, request: async options => { calls.push(options.path); return { ok: true, data: capabilityFixture(paid) }; } });
    await assert.rejects(client.check(), error => error.code === code);
    assert.deepEqual(calls, ["/api/foundry/v1/capabilities"]);
    assert.equal(client.access.entitled, paid);
  }
});
test("the catalog request names the interface language and only that request does; the language served comes back with the catalog", async () => {
  const calls = [];
  const language = lang => ({ ...gameFixture(), i18n: { lang } });
  for (const [lang, asked, served] of [["fr", "fr", "fr"], ["en", "en", "en"], ["es", "es", "en"], ["de-DE", "de", "en"]]) {
    const current = { ...gameFixture(), i18n: language(lang).i18n };
    const client = new CreatureClient({ getGame: () => current, request: async options => {
      calls.push([options.path, options.language]);
      return { ok: true, data: options.path.endsWith("capabilities") ? capabilityFixture() : { ...catalogFixture("monster"), labelLanguage: served } };
    } });
    globalThis.game = current;
    const data = await client.options("monster");
    assert.equal(calls.at(-1)[1], asked, lang); assert.equal(data.labelLanguage, served, "the language served, whatever the contract check expects");
    assert.equal(data.catalogVersion, catalogFixture("monster").catalogVersion);
  }
  // An answer without a language field is still read as before (an older site answers French and names it).
  const old = new CreatureClient({ getGame: gameFixture, request: async () => ({ ok: true, data: catalogFixture("npc") }) });
  assert.equal((await old.options("npc")).labelLanguage, "fr");
  // A label language that is no language code is refused as it was.
  const odd = new CreatureClient({ getGame: gameFixture, request: async () => ({ ok: true, data: { ...catalogFixture("npc"), labelLanguage: "English!" } }) });
  await assert.rejects(odd.options("npc"), error => error.code === "invalidResponse");
  // The generation does not carry the language: only the catalogs read it.
  const generate = new CreatureClient({ getGame: gameFixture, sanitize: identity, request: async options => { calls.push([options.path, options.language]); return { ok: true, data: resultFixture(options.body) }; } });
  const body = generate.makeRequest(catalogFixture("monster"), catalogFixture("monster").defaults, "monster");
  await generate.generate("monster", body);
  assert.deepEqual(calls.at(-1), ["/api/foundry/v1/generators/dnd/monsters/generate", undefined]);
});
test("local guards reject disabled, player and untested targets before HTTP", async () => {
  for (const mutate of [g => { g.values.creaturesEnabled = false; }, g => { g.user.isGM = false; }, g => { g.system.version = "7.0.0"; },
    g => { g.system.id = "pf2e"; g.system.title = "D&D5e"; }, g => { g.release.generation = 15; }]) {
    const current = gameFixture(); mutate(current);
    const client = new CreatureClient({ getGame: () => current, request: async () => { assert.fail("HTTP must not run"); } });
    await assert.rejects(client.check());
  }
});
test("changing credentials or invalidating lifecycle rejects late API responses", async () => {
  for (const mutate of [(g, c) => { g.values.accountToken = "replacement"; }, (_g, c) => c.invalidate(), g => { g.user.isGM = false; }]) {
    const current = gameFixture(); let release;
    const client = new CreatureClient({ getGame: () => current, request: () => new Promise(resolve => { release = resolve; }) });
    const waiting = client.check(); mutate(current, client); release({ ok: true, data: capabilityFixture() });
    await assert.rejects(waiting); assert.equal(client.access, null);
  }
});
test("429 cooldown is shared by generators; new generation waits for the cooldown", async () => {
  const current = gameFixture(), calls = []; let clock = 1000;
  const data = catalogFixture(), body = { requestId, catalogVersion: data.catalogVersion, options: data.defaults };
  const client = new CreatureClient({ getGame: () => current, now: () => clock, sanitize: identity, request: async options => {
    calls.push(options);
    if (calls.length === 1) return { ok: false, http: 429, retryAfterMs: 42000,
      data: { contractVersion: 1, status: "error", error: { code: "rateLimited", retryAfterSeconds: 42 } } };
    return { ok: true, data: resultFixture(body) };
  } });
  await assert.rejects(client.generate("monster", body), error => error.code === "rateLimited");
  await assert.rejects(client.generate("npc", body), error => error.code === "rateLimited");
  assert.equal(calls.length, 1); assert.equal(client.remainingDelay(), 42000);
  clock += 42000; assert.equal(client.remainingDelay(), 0);
  await client.generate("monster", body);
  assert.equal(calls.length, 2); assert.deepEqual(calls[1].body, body);
});
test("a lost response never retries automatically; a new explicit generation gets a fresh ID", async () => {
  const current = gameFixture(), data = catalogFixture(), calls = [];
  const client = new CreatureClient({ getGame: () => current, sanitize: identity, request: async options => {
    calls.push(options);
    if (calls.length === 1) return { ok: false, reason: "network" };
    return { ok: true, data: resultFixture(options.body) };
  } });
  const first = client.makeRequest(data, data.defaults, "monster");
  await assert.rejects(client.generate("monster", first), error => error.code === "network");
  assert.equal(calls.length, 1);
  const second = client.makeRequest(data, data.defaults, "monster");
  assert.notEqual(first.requestId, second.requestId);
  await client.generate("monster", second);
  assert.equal(calls.length, 2);
});
test("server header errors are not reported as disconnected accounts, missing API reports unavailable", async () => {
  for (const [http, data, code] of [[403, { contractVersion: 1, status: "error", error: { code: "invalidClientHeader" } }, "invalidClientHeader"], [404, {}, "apiUnavailable"]]) {
    const client = new CreatureClient({ getGame: gameFixture, request: async () => ({ ok: false, http, reason: "unauthorized", data }) });
    await assert.rejects(client.check(), error => error.code === code);
  }
});
function importFixture(extra = {}) {
  const current = gameFixture(); let creates = 0;
  const client = new CreatureClient({ getGame: () => current, request: async () => ({ ok: true, data: capabilityFixture() }) });
  const data = catalogFixture(), body = { requestId, catalogVersion: data.catalogVersion, options: data.defaults };
  const result = resultFixture(body), state = client.capture();
  const Class = { canUserCreate: () => true, create: async (source, options) => {
    creates++; assert.equal(options.keepId, true); assert.equal(options.keepEmbeddedIds, true);
    const actor = { ...source, id: source._id }; current.actors.set(actor.id, actor); return actor;
  } };
  return { current, result, state, client, options: { state, client, getGame: () => current, documentClass: () => Class, sanitize: identity, ...extra },
    Class, creates: () => creates };
}
test("actor imports recheck access and deduplicate by result/provenance, preserving all embedded references", async () => {
  const f = importFixture();
  const a = await importCreature(f.result, f.options), b = await importCreature(f.result, f.options);
  assert.equal(a, b); assert.equal(f.creates(), 1);
  assert.match(a.id, /^[a-f0-9]{16}$/); assert.equal(a.id, await actorId(f.result.resultId));
  assert.equal(a.ownership.default, 0); assert.equal(a.system.details.biography.public, "");
  assert(!JSON.stringify(a.flags).includes("fixture-token"));
  assert.deepEqual(a.items, buildActor(f.result.source).items);
});
test("imports refuse id collisions and invalid folders without replacement", async () => {
  const f = importFixture(), id = await actorId(f.result.resultId);
  f.current.actors.set(id, { id, type: "npc", flags: {} });
  await assert.rejects(importCreature(f.result, f.options), error => error.code === "actorCollision");
  f.current.actors.clear();
  await assert.rejects(importCreature(f.result, { ...f.options, folderId: "missing" }), error => error.code === "invalidFolder");
  assert.equal(f.creates(), 0);
});
test("permission loss during fresh pre-import verification prevents native mutation", async () => {
  const f = importFixture();
  f.client.request = async () => { f.current.user.isGM = false; return { ok: true, data: capabilityFixture() }; };
  await assert.rejects(importCreature(f.result, f.options)); assert.equal(f.creates(), 0);
});
test("uncertain create acknowledgement recovers the same actor from native state", async () => {
  const f = importFixture(), create = f.Class.create;
  f.Class.create = async (...args) => { await create(...args); throw new Error("Lost acknowledgement"); };
  const actor = await importCreature(f.result, f.options);
  assert(actor); assert.equal(f.creates(), 1);
});
test("concurrent clicks are locked before remote access checking and never double-create", async () => {
  const f = importFixture(); let release;
  f.client.request = () => new Promise(resolve => { release = resolve; });
  const waiting = importCreature(f.result, f.options);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(importCreature(f.result, f.options), error => error.code === "importBusy");
  release({ ok: true, data: capabilityFixture() }); await waiting; assert.equal(f.creates(), 1);
});

// The accepted dnd5e range (M8): the module's own range, narrowed by the site's `targetRange` when it announces one.
const RANGE = { systemVersionMin: "5.3.3", systemVersionBelow: "7.0.0" };
const world = version => ({ ...gameFixture(), system: { id: "dnd5e", version } });
const withRange = (data, range = RANGE) => ({ ...data, targetRange: range });
test("a world below, inside and above the module's range, compared number by number", () => {
  for (const [version, expected] of [["5.3.2", "versionUnsupported"], ["5.2.9", "versionUnsupported"], ["5.3.3", "compatible"], ["5.10.0", "compatible"],
    ["6.0.6", "compatible"], ["6.1.2", "compatible"], ["6.10.0", "compatible"], ["6.99.9", "compatible"], ["7.0.0", "versionUnsupported"], ["10.0.0", "versionUnsupported"],
    ["", "versionUnsupported"], [undefined, "versionUnsupported"], ["abc", "versionUnsupported"]]) {
    assert.equal(compatibilityCode(world(version)), expected, `${version}`);
    assert.equal(compatibilityCode(world(version), siteRangeOf(withRange({}))), expected, `${version} with the site's equal range`);
  }
  assert.equal(compatibilityCode({ ...world("6.1.2"), release: { generation: 15 } }), "versionUnsupported");
  assert.equal(compatibilityCode({ ...world("6.1.2"), system: { id: "pf2e", version: "6.1.2" } }), "dndRequired");
});
test("a site range narrower than the module's narrows it, a wider one never widens it", () => {
  const narrow = siteRangeOf(withRange({}, { systemVersionMin: "5.3.3", systemVersionBelow: "6.9.0" }));
  for (const [version, expected] of [["6.0.6", "compatible"], ["6.8.9", "compatible"], ["6.9.0", "versionUnsupported"], ["6.10.0", "versionUnsupported"]]) {
    assert.equal(compatibilityCode(world(version), narrow), expected, `narrow ${version}`);
  }
  const high = siteRangeOf(withRange({}, { systemVersionMin: "6.0.0", systemVersionBelow: "8.0.0" }));
  for (const [version, expected] of [["5.3.3", "versionUnsupported"], ["6.0.0", "compatible"], ["6.1.2", "compatible"], ["7.0.0", "versionUnsupported"], ["7.5.0", "versionUnsupported"]]) {
    assert.equal(compatibilityCode(world(version), high), expected, `wide ${version}`);
  }
});
test("an older site without targetRange keeps the exact version", () => {
  assert.equal(siteRangeOf({}), null);
  assert.equal(compatibilityCode(world("5.3.3"), null), "compatible");
  for (const version of ["5.3.4", "6.0.6", "6.1.2"]) assert.equal(compatibilityCode(world(version), null), "versionUnsupported", version);
});
test("the catalog and the generation carry the range; one that is not a range is refused; the first catalog needs no range", async () => {
  assert(catalog(withRange(catalogFixture()), "monster")); assert(catalog(catalogFixture("npc"), "npc"));
  for (const bad of [{ systemVersionMin: "5.3.3" }, { systemVersionMin: "x", systemVersionBelow: "7.0.0" }, { systemVersionMin: "7.0.0", systemVersionBelow: "5.3.3" },
    { ...RANGE, extra: 1 }, "5.3.3"]) assert.throws(() => catalog(withRange(catalogFixture(), bad), "monster"), error => error.code === "invalidResponse");
  // On a 6.1.2 world the first catalog is asked for (the module's range alone decides), then the site's answer decides.
  const calls = [];
  const client = new CreatureClient({ getGame: () => world("6.1.2"), sanitize: identity, request: async options => {
    calls.push(options.path); return { ok: true, data: options.path.endsWith("options") ? withRange(catalogFixture()) : withRange(resultFixture(options.body)) };
  } });
  assert.equal(client.local(), null);
  const data = await client.options("monster");
  assert.deepEqual(client.siteRange, { min: "5.3.3", below: "7.0.0" });
  const body = client.makeRequest(data, data.defaults, "monster");
  assert((await client.generate("monster", body)).source);
  client.invalidate(); assert.equal(client.siteRange, undefined, "a new connection forgets the range");
  // A site that answers a narrower range than the world refuses it, and so does one that announces none on a 6.x world.
  for (const [answer, name] of [[withRange(catalogFixture(), { systemVersionMin: "5.3.3", systemVersionBelow: "6.1.0" }), "narrow"], [catalogFixture(), "older site"]]) {
    const refused = new CreatureClient({ getGame: () => world("6.1.2"), request: async () => ({ ok: true, data: answer }) });
    await assert.rejects(refused.options("monster"), error => error.code === "incompatibleSystem", name);
    assert.equal(refused.local(), "incompatibleSystem", `${name}: the window then shows the state`);
  }
  const old = new CreatureClient({ getGame: () => world("5.3.3"), request: async () => ({ ok: true, data: catalogFixture() }) });
  assert((await old.options("monster")).catalogVersion); assert.equal(old.local(), null);
  const refusedGeneration = new CreatureClient({ getGame: () => world("6.1.2"), sanitize: identity, request: async options => ({ ok: true, data: resultFixture(options.body) }) });
  const requestBody = { requestId, catalogVersion: catalogFixture().catalogVersion, options: catalogFixture().defaults };
  await assert.rejects(refusedGeneration.generate("monster", requestBody), error => error.code === "incompatibleSystem");
});
test("the sentence of an incompatible system is filled from the range, never from a literal", () => {
  const english = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  const key = "JDRNINJA.creatures.error.incompatibleSystem";
  assert(english[key].includes("{min}") && english[key].includes("{last}"));
  assert.deepEqual(rangeLabels(undefined), { min: "5.3.3", last: "6.x" });
  assert.deepEqual(rangeLabels(siteRangeOf(withRange({}))), { min: "5.3.3", last: "6.x" });
  assert.deepEqual(rangeLabels(siteRangeOf(withRange({}, { systemVersionMin: "6.0.0", systemVersionBelow: "6.2.0" }))), { min: "6.0.0", last: "6.1.x" });
  assert.deepEqual(rangeLabels(null), { min: "5.3.3", last: "5.3.3" });
  const format = (k, values) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, value), english[k]);
  const saved = globalThis.game; globalThis.game = { i18n: { localize: k => english[k], format } };
  try {
    assert.equal(creatureMessage("incompatibleSystem"), "Import requires Foundry V14 and D&D5e, versions 5.3.3 to 6.x.");
    assert.equal(creatureMessage("incompatibleSystem", siteRangeOf(withRange({}, { systemVersionMin: "5.3.3", systemVersionBelow: "6.9.0" }))),
      "Import requires Foundry V14 and D&D5e, versions 5.3.3 to 6.8.x.");
    assert.equal(creatureMessage("notGM"), english["JDRNINJA.creatures.error.notGM"]);
  } finally { globalThis.game = saved; }
});
