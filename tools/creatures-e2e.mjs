// Native acceptance of the creature generators on a disposable Foundry V14 (tools/foundry-host.mjs: nothing to prepare,
// the local install is only read), with the JDR Ninja API answered by a fixture server on this machine.
//
//   npm run test:creatures-native
//
// FOUNDRY_HOME, FOUNDRY_PORT and FOUNDRY_WORK as the host reads them; FOUNDRY_SYSTEM_SOURCE runs another copy of dnd5e
// than the install's; JDR_CREATURE_MODULE_SOURCE another module folder than this working tree. The report is
// dist/creature-acceptance/<run id>/report.json.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { capabilityFixture, catalogFixture, resultFixture } from "../tests/creatures-fixture.mjs";
import { uuid7 } from "../scripts/variables/schema.js";
import { MODULE_RANGE } from "../scripts/creatures/contract.js";
import { LOAD_TIMEOUT, browserSignals, createFoundryHost, joinWorld } from "./foundry-host.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(process.env.JDR_CREATURE_MODULE_SOURCE ?? root);
const runId = String(Date.now());
const worldId = `zz-jdr-creatures-${runId}`;
const reportPath = join(root, "dist/creature-acceptance", runId, "report.json");
const report = { runId, worldId, startedAtUtc: new Date().toISOString(), cases: [], cleanup: [],
  coverage: { foundry: "real", api: "contract fixture server", backendAuthorization: "not run", backendRateLimiter: "not run" } };
const mock = { mode: "available", calls: [], pending: null };
let host, origin, browser, page, server;
// The range today's site announces: without it the module keeps the single version of an older site.
const targetRange = { systemVersionMin: MODULE_RANGE.min, systemVersionBelow: MODULE_RANGE.below };
async function mockApi(request, response) {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Jdr-Ninja-Client, X-Jdr-Ninja-Client-Version");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Expose-Headers", "Retry-After");
  response.setHeader("Content-Type", "application/json");
  if (request.method === "OPTIONS") { response.end(); return; }
  const path = new URL(request.url, "http://localhost").pathname;
  const send = (data, status = 200) => { response.statusCode = status; response.end(JSON.stringify(data)); };
  const error = (code, status, seconds = null) => {
    if (seconds) response.setHeader("Retry-After", String(seconds));
    send({ contractVersion: 1, status: "error", requestId: null, traceId: "fixture", error: { code, fieldErrors: [], retryAfterSeconds: seconds, details: {} } }, status);
  };
  let text = "";
  for await (const part of request) { text += part; if (text.length > 8192) { error("requestTooLarge", 413); return; } }
  const body = text ? JSON.parse(text) : null;
  mock.calls.push({ path, method: request.method, client: request.headers["x-jdr-ninja-client"],
    requestId: body?.requestId, options: body?.options, requestedCapabilities: body?.requestedCapabilities });
  if (path === "/api/foundry/v1/device/authorize") {
    const address = `http://localhost:${server.address().port}`;
    send({ deviceCode: "fixture-device", userCode: "ABCD-EFGH", verificationUriComplete: `${address}/vtt-overlay/lier?code=ABCD-EFGH`, expiresInSeconds: 30, intervalSeconds: 1 }); return;
  }
  if (path === "/api/foundry/v1/device/token") { send({ status: "approved", token: "fixture-token", grantedCapabilities: ["dnd-creatures"] }); return; }
  if (path === "/api/foundry/v1/overlay/diagnostics") { send({ ok: true, tokenKind: "foundry", account: "Fixture GM", entitled: false }); return; }
  if (request.headers["x-jdr-ninja-client"] !== "foundry-module") { error("invalidClientHeader", 403); return; }
  if (mock.mode === "apiUnavailable") { error("missing", 404); return; }
  if (path.endsWith("/capabilities")) { send({ ...capabilityFixture(mock.mode !== "free"), targetRange }); return; }
  const kind = path.includes("/npcs/") ? "npc" : "monster";
  if (path.endsWith("/options")) { send({ ...catalogFixture(kind), targetRange }); return; }
  if (!path.endsWith("/generate") || !body) { error("invalidRequest", 400); return; }

  if (mock.mode === "limited") { error("rateLimited", 429, 2); return; }
  const result = { ...resultFixture(body, kind), targetRange }; result.resultId = uuid7();
  result.source.biography += '<script>globalThis.creatureUnsafe = true</script><p onclick="globalThis.creatureUnsafe=true">@Macro[unsafe] [[1d20]]</p>';
  if (mock.mode === "lost") { response.destroy(); return; }
  if (mock.mode === "pending") { mock.pending = () => send(result); return; }
  send(result);
}
async function check(name, action) {
  console.log(`Checking ${name}`);
  const row = { name }; report.cases.push(row);
  try { await action(); row.status = "passed"; } catch (error) { row.status = "failed"; throw error; }
}
try {
  await mkdir(dirname(reportPath), { recursive: true });
  host = await createFoundryHost({ worldId, systemSource: process.env.FOUNDRY_SYSTEM_SOURCE });
  origin = host.origin;
  report.versions = host.versions;
  const { core, system } = host.versions, order = (a, b) => a.localeCompare(b, "en", { numeric: true });
  assert.equal(core.split(".")[0], "14");
  assert(order(system, MODULE_RANGE.min) >= 0 && order(system, MODULE_RANGE.below) < 0, `dnd5e ${system} is outside the generators' range`);
  await host.installModule(source);
  await host.start();
  server = createServer((request, response) => { void mockApi(request, response).catch(() => { response.statusCode = 500; response.end('{}'); }); });
  await new Promise(resolveServer => server.listen(0, "localhost", resolveServer));
  browser = await chromium.launch({ headless: true, ...browserSignals });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // The site's API is the fixture on this machine: nothing may leave for the network.
  await context.route(/^https:\/\//, route => route.abort());
  await context.addInitScript(() => {
    localStorage.setItem("core.noCanvas", "true"); localStorage.setItem("core.performanceMode", "0"); localStorage.setItem("core.maxFPS", "10"); 
    // Foundry's welcome tour pans a canvas that noCanvas never creates: marking it done keeps it from starting.
    localStorage.setItem("core.tourProgress", JSON.stringify({ core: { welcome: 999 } }));
  });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  const runtimeErrors = []; page.on("pageerror", error => runtimeErrors.push(String(error.stack ?? error.message).split("\n").slice(0, 8).join(" | ")));
  await joinWorld(page, origin, "Gamemaster");
  await page.evaluate(async () => { await game.settings.set("core", "moduleConfiguration", { "jdr-ninja": true }); });
  await page.reload();
  await page.waitForFunction(() => globalThis.game?.ready && game.modules.get("jdr-ninja")?.api?.openNpcGenerator, null, { timeout: LOAD_TIMEOUT });
  const apiOrigin = `http://localhost:${server.address().port}`;
  await check("one account approval asks for no capability and enables the generators with no second permission", async () => {
    await page.evaluate(() => game.modules.get("jdr-ninja").api.openConnections());
    const connections = page.locator("#jdr-ninja-connections");
    await connections.waitFor();
    // Without an account the window offers to connect and nothing else: a subscription link only comes with a feature's step.
    assert.equal(await connections.locator('[data-jdr-subscriptions]').count(), 0);
    // The creatures row carries the local compatibility; the system and its version are shown in the generator windows.
    assert.equal(await connections.locator('[data-feature="creatures"][data-compatibility="compatible"]').count(), 1);
    // One approval grants every feature: no state asks for a second permission.
    assert.equal(await connections.locator('[data-action="pairCreatures"]').count(), 0);
    await connections.locator('input[name="accountOrigin"]').evaluate((element, value) => { element.value = value; }, apiOrigin);
    await connections.locator('[data-action="pair"]').click();
    await page.waitForFunction(() => Boolean(game.settings.get("jdr-ninja", "accountToken")));
    // The request carries `requestedCapabilities` only when it asks for one.
    assert.deepEqual(mock.calls.filter(call => call.path.endsWith("authorize")).map(call => call.requestedCapabilities), [undefined]);
    assert.equal(await page.evaluate(() => game.settings.get("jdr-ninja", "creaturesEnabled")), false);
    // Enabling the service is the GM's own choice; it works at once, with no other approval.
    await connections.locator('[name="creaturesEnabled"]').check();
    await connections.locator('[data-feature="creatures"][data-state="available"]').waitFor();
    assert.equal(await connections.locator('[data-action="pairCreatures"]').count(), 0);
    assert.deepEqual(mock.calls.filter(call => call.path.endsWith("authorize")).map(call => call.requestedCapabilities), [undefined]);
    assert.equal(await page.evaluate(() => game.settings.get("jdr-ninja", "creaturesEnabled")), true);
    await page.evaluate(async () => { await foundry.applications.instances.get("jdr-ninja-connections").close(); });
  });
  const open = async kind => {
    await page.evaluate(kind => { game.modules.get("jdr-ninja").api[kind === "monster" ? "openMonsterGenerator" : "openNpcGenerator"](); }, kind);
    const window = page.locator(kind === "monster" ? "#jdr-ninja-monsters" : "#jdr-ninja-npcs");
    await window.waitFor(); return window;
  };
  await check("opening both native forms makes no generation request and marks advanced NPC options", async () => {
    await open("monster"); await open("npc");
    await page.locator('#jdr-ninja-monsters [name="challengeRating"]').waitFor();
    await page.locator('#jdr-ninja-npcs [name="presetId"]').waitFor();
    assert(!mock.calls.some(call => call.path.endsWith("generate")));
    assert.equal(await page.locator('#jdr-ninja-npcs details[data-creature-advanced]').count(), 1);
    assert.equal(await page.locator('#jdr-ninja-npcs [name="includeSecret"]').count(), 1);
    // A compatible system with granted access shows nothing above the form.
    for (const kind of ['monsters', 'npcs']) {
      assert.equal(await page.locator(`#jdr-ninja-${kind} .jn-status-line`).count(), 0);
    }
  });
  for (const kind of ["monster", "npc"]) await check(`${kind}: generate, sanitized preview and one native actor with shared-resource references`, async () => {
    const window = await open(kind);
    await window.locator('[data-action="generate"]').click();
    await window.locator('[data-action="create"]:not([disabled])').waitFor();
    assert.equal(await window.locator("script").count(), 0);
    assert.equal(await window.locator('[onclick]').count(), 0);
    assert.equal(await page.evaluate(() => globalThis.creatureUnsafe), undefined);
    assert(!await window.locator(".jn-creature-biography").textContent().then(text => text.includes("@Macro[") || text.includes("[[")));
    await window.locator('[name="importName"]').fill(`Creature acceptance ${kind}`);
    await window.locator('[data-action="create"]').click();
    await window.locator('[data-action="sheet"]').waitFor();
    const evidence = await page.evaluate(name => {
      const actor = game.actors.getName(name); const owner = actor.items.getName("venom1"), consumer = actor.items.getName("venom2");
      return { id: actor.id, type: actor.type, cr: actor.system.details.cr, hp: actor.system.attributes.hp.max,
        publicBiography: actor.system.details.biography.public, privateBiography: actor.system.details.biography.value.includes("Private secret"),
        ownership: actor.ownership.default, source: actor.getFlag("jdr-ninja", "creatureImport").resultId,
        reference: consumer.system.activities.contents[0].consumption.targets[0].target, owner: owner.id,
        duplicateNames: game.actors.filter(a => a.name === name).length };
    }, `Creature acceptance ${kind}`);
    assert.match(evidence.id, /^[a-f0-9]{16}$/); assert.equal(evidence.type, "npc"); assert.equal(evidence.hp, 27);
    assert.equal(evidence.publicBiography, ""); assert(evidence.privateBiography); assert.equal(evidence.ownership, 0);
    assert.equal(evidence.reference, evidence.owner); assert.equal(evidence.duplicateNames, 1);
    // Once created, the preview offers no second creation: "Open sheet" replaces "Create actor" as the primary action.
    assert.equal(await window.locator('[data-action="create"]').count(), 0);
    assert.equal(await window.locator('button.bright[data-action="sheet"]').count(), 1);
    report.cases.at(-1).native = evidence;
    await window.screenshot({ path: join(dirname(reportPath), `${kind}.png`) });
  });
  await open("monster");
  const monster = page.locator("#jdr-ninja-monsters");
  await check("lost HTTP response requires an explicit new generation", async () => {
    mock.mode = "lost";
    await monster.locator('[data-action="generate"]').click();
    await page.waitForFunction(() => foundry.applications.instances.get("jdr-ninja-monsters")._error === "network"
      && !foundry.applications.instances.get("jdr-ninja-monsters")._controller);
    const first = mock.calls.filter(call => call.path.endsWith("generate")).at(-1);
    assert.equal(await monster.locator('[data-action="retry"]').count(), 0);
    mock.mode = "available";
    await monster.locator('[data-action="generate"]').click();
    await monster.locator('[data-action="create"]:not([disabled])').waitFor();
    const next = mock.calls.filter(call => call.path.endsWith("generate")).at(-1);
    assert.notEqual(first.requestId, next.requestId);
  });
  await check("429 retains preview and choices, honors Retry-After and creates no actor", async () => {
    mock.mode = "limited";
    const count = await page.evaluate(() => game.actors.size);
    await monster.locator('[data-action="generate"]').click();
    await page.waitForFunction(() => document.querySelector('#jdr-ninja-monsters [data-action="generate"]')?.disabled
      && !foundry.applications.instances.get("jdr-ninja-monsters")._controller);
    assert.equal(await monster.locator(".jn-creature-preview").count(), 1);
    assert.equal(await page.evaluate(() => game.actors.size), count);
    await monster.locator('[data-action="generate"]:not([disabled])').waitFor();
  });
  await check("disabling during generation discards the late preview and directory shortcuts", async () => {
    mock.mode = "pending"; await monster.locator('[data-action="generate"]').click();
    for (let i = 0; !mock.pending && i < 50; i++) await new Promise(resolveWait => setTimeout(resolveWait, 20));
    assert(mock.pending);
    await page.evaluate(async () => { await game.settings.set("jdr-ninja", "creaturesEnabled", false); });
    mock.pending(); mock.pending = null;
    await page.waitForFunction(() => !foundry.applications.instances.get("jdr-ninja-monsters")._preview);
    assert.equal(await page.locator(".jdr-ninja-creature-open").count(), 0);
  });
  await check("free access and a missing API remain visible without forms or generation", async () => {
    for (const mode of ["free", "apiUnavailable"]) {
      mock.mode = mode;
      await page.evaluate(async () => { await game.settings.set("jdr-ninja", "creaturesEnabled", true); });
      // Enabling reloads the window by itself; its status line then reports the denial.
      await monster.locator('.jn-status-line:not([data-status="checking"]):not([data-status="disabled"])').waitFor();
      await page.waitForFunction(() => !foundry.applications.instances.get("jdr-ninja-monsters")._controller);
      assert.equal(await monster.locator("[data-creature-option]").count(), 0);
      assert.equal(await monster.locator(".fa-gem").count(), 0);
      const subscriptions = monster.locator('[data-jdr-subscriptions="creatures"]');
      // Only the server's subscription denial offers the link; a missing API does not.
      assert.equal(await subscriptions.count(), mode === 'free' ? 1 : 0);
      // The link follows the site the account is paired with.
      if (mode === 'free') assert.equal(await subscriptions.getAttribute('href'), `${apiOrigin}/abonnements`);
      assert.equal(await monster.locator('[data-action="subscription"]').count(), 0);
      await page.evaluate(async () => { await game.settings.set("jdr-ninja", "creaturesEnabled", false); });
    }
  });
  await check("Limited player cannot read the private biography or open the GM generators", async () => {
    const user = await page.evaluate(async () => {
      const user = await foundry.documents.User.create({ name: "Creature acceptance player", role: 1 });
      await game.actors.getName("Creature acceptance npc").update({ [`ownership.${user.id}`]: CONST.DOCUMENT_OWNERSHIP_LEVELS.LIMITED });
      return user.name;
    });
    const playerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await playerContext.addInitScript(() => {
      localStorage.setItem("core.noCanvas", "true"); localStorage.setItem("core.performanceMode", "0"); localStorage.setItem("core.maxFPS", "10"); 
    // Foundry's welcome tour pans a canvas that noCanvas never creates: marking it done keeps it from starting.
    localStorage.setItem("core.tourProgress", JSON.stringify({ core: { welcome: 999 } }));
    });
    try {
      const player = await playerContext.newPage(); player.on("pageerror", error => runtimeErrors.push(String(error.stack ?? error.message).split("\n").slice(0, 8).join(" | ")));
      await joinWorld(player, origin, user);
      const evidence = await player.evaluate(async () => {
        const actor = game.actors.getName("Creature acceptance npc"); await actor.sheet.render({ force: true });
        return { limited: actor.limited, publicBiography: actor.system.details.biography.public,
          text: actor.sheet.element.textContent, canOpen: game.modules.get("jdr-ninja").api.openNpcGenerator() !== null };
      });
      assert(evidence.limited); assert.equal(evidence.publicBiography, ""); assert(!evidence.text.includes("Private secret")); assert(!evidence.canOpen);
    } finally { await playerContext.close(); }
  });
  assert(mock.calls.filter(call => call.path.startsWith("/api/foundry/v1/")).every(call => call.client === "foundry-module"));
  assert.deepEqual(runtimeErrors, []); report.status = "passed";
} catch (error) {
  report.status = "failed"; report.failure = String(error.message).slice(0, 2000); console.error(report.failure); process.exitCode = 1;
  report.apiCalls = mock.calls;
  if (page && !page.isClosed()) report.client = await page.evaluate(() => ({ ready: globalThis.game?.ready,
    connections: foundry.applications.instances.get("jdr-ninja-connections")?._results,
    windows: [...foundry.applications.instances.values()].map(app => ({ id: app.id, rendered: app.rendered, error: app._error })) })).catch(() => ({ unavailable: true }));
} finally {
  const cleanup = async (name, action) => { try { await action(); report.cleanup.push({ name, status: "passed" }); }
    catch (error) { report.cleanup.push({ name, status: "failed", reason: String(error.message) }); report.status = "failed"; process.exitCode = 1; } };
  if (browser) await cleanup("close browser", () => browser.close());
  if (server) await cleanup("close fixture API", () => new Promise(resolveServer => server.close(resolveServer)));
  if (host) {
    const steps = await host.close({ keepLog: join(dirname(reportPath), "foundry.log") });
    report.cleanup.push(...steps);
    if (steps.some(step => step.status === "failed")) { report.status = "failed"; process.exitCode = 1; }
  }
  report.finishedAtUtc = new Date().toISOString();
  await mkdir(dirname(reportPath), { recursive: true }); await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n");
  console.log(`Report: ${reportPath} (${report.status})`);
}
