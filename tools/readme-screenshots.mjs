// Reproducible README screenshots (release 0.7.0): a disposable dnd5e world on a local Foundry, the JDR Ninja API answered
// from showcase fixtures (the single account connection, the Atlas routes of contract version 2) and a fake Stream Deck
// companion. No request leaves the machine.
// Usage: npm run screenshots -- [--lang=en|fr|es|de|it] [--theme=dark|light] [--out=<directory>]
// Two ways to get the Foundry:
//   - by default the script creates the world, starts the server and removes both with the lifecycle tool of
//     FOUNDRY_TOOL (a portable install at FOUNDRY_HOME, the package linked to this repository);
//   - with FOUNDRY_ATTACH=1 it joins a disposable world (id starting with "zz-jdr-") that something else started on
//     FOUNDRY_PORT, with the built module already installed, and leaves that server and world to their owner.
import assert from "node:assert/strict";
import { createConnection } from "node:net";
import { createHmac, randomBytes } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, mkdir, realpath, lstat, rm, readdir } from "node:fs/promises";
import { resolve, join, dirname, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { build } from "esbuild";
import { chromium } from "playwright";
import { ACCOUNT_NAME, ARTICLES, ARTICLES_SYNCED_AT, ATLAS_CAMPAIGN_ID, ATLAS_WORLD, ATLAS_WORLD_ID, FOUNDRY_ONLY, HEROES, MACRO, SYNCED_AT,
  articleText, atlas, capabilities, monsterCatalog, monsterResult, overlayDiagnostics, worldVariables } from "./readme-fixtures.mjs";

const { values: args } = parseArgs({ options: { lang: { type: "string", default: "en" }, theme: { type: "string", default: "dark" },
  out: { type: "string" } } });
const LANGUAGES = { en: "en-US", fr: "fr-FR", es: "es-ES", de: "de-DE", it: "it-IT" };
assert(Object.hasOwn(LANGUAGES, args.lang), `--lang must be one of ${Object.keys(LANGUAGES).join(", ")}`);
assert(["dark", "light"].includes(args.theme), "--theme must be one of dark, light");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Light captures go to their own folder so the dark README images are never overwritten.
const themeDir = args.theme === "light" ? "light" : "";
const outDir = resolve(args.out ?? join(root, "docs/images", args.lang === "en" ? "" : args.lang, themeDir));
const home = resolve(process.env.FOUNDRY_HOME ?? "C:/github/FoundryWorkshop/FoundryVTT-Portable-14.365");
const tool = resolve(process.env.FOUNDRY_TOOL ?? "C:/github/FoundryWorkshop/tools/foundry.mjs");
const attach = process.env.FOUNDRY_ATTACH === "1";
const port = Number(process.env.FOUNDRY_PORT ?? (attach ? 30123 : 30000));
assert(Number.isInteger(port) && port > 0 && port <= 65535);
const origin = `http://localhost:${port}`;
const env = { ...process.env, FOUNDRY_HOME: home, FOUNDRY_HOST: "localhost", FOUNDRY_PORT: String(port) };
const manage = cmd => promisify(execFile)(process.execPath, [tool, ...cmd], { env, windowsHide: true, timeout: 60000, maxBuffer: 1048576 });
const exists = async path => { try { await lstat(path); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };
const busy = () => new Promise(resolveBusy => {
  const socket = createConnection({ host: "127.0.0.1", port });
  const finish = value => { socket.destroy(); resolveBusy(value); };
  socket.setTimeout(1500, () => finish(true)); socket.once("connect", () => finish(true));
  socket.once("error", error => finish(error.code !== "ECONNREFUSED"));
});
let worldId = `zz-jdr-readme-${Date.now()}`;
const worldPath = join(home, "Data/worlds", worldId), modulePath = join(home, "Data/modules/jdr-ninja");
const status = async () => (await fetch(`${origin}/api/status`, { signal: AbortSignal.timeout(3000) })).json();
async function removeWorld() {
  assert(!await busy(), "Foundry must be stopped before cleanup");
  const parent = await realpath(join(home, "Data/worlds")), target = resolve(parent, worldId), suffix = relative(parent, target);
  assert(suffix && !suffix.startsWith("..") && !isAbsolute(suffix) && /^zz-jdr-readme-\d+$/.test(worldId));
  const checkLinks = async path => { const stat = await lstat(path); assert(!stat.isSymbolicLink());
    if (stat.isDirectory()) for (const file of await readdir(path)) await checkLinks(join(path, file)); };
  await checkLinks(target);
  assert.equal(JSON.parse(await readFile(join(target, "world.json"), "utf8")).id, worldId);
  await rm(target, { recursive: true, maxRetries: 8, retryDelay: 250 });
}

// The fake JDR Ninja API. Paths, headers and bodies follow the contracts the module validates: ONE account token for every
// route, and the Atlas routes under /atlas/worlds/{worldId} answering contract version 2.
const TOKEN = "showcase-account-token";
const unexpected = [];
async function api(route) {
  const request = route.request(), url = new URL(request.url()), path = url.pathname;
  const send = (body, code = 200) => route.fulfill({ status: code, contentType: "application/json",
    headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(body) });
  const body = request.postData() ? JSON.parse(request.postData()) : null;
  // dnd5e 6.1 asks GitHub for its list of official content on startup: stopped here, and not a request of the module.
  if (url.hostname === "raw.githubusercontent.com" && path.includes("/foundryvtt/dnd5e/")) return route.abort();
  if (!["www.jdr.ninja", "jdr.ninja"].includes(url.hostname) || !path.startsWith("/api/foundry/v1/")) {
    unexpected.push(request.url()); return route.abort();
  }
  if (path === "/api/foundry/v1/device/authorize") {
    return send({ deviceCode: "showcase-device", userCode: "NJA-7Q4K",
      verificationUriComplete: "https://www.jdr.ninja/vtt-overlay/lier?code=NJA-7Q4K", expiresInSeconds: 600, intervalSeconds: 1 });
  }
  if (path === "/api/foundry/v1/device/token") return send({ status: "approved", token: TOKEN });
  const headers = request.headers();
  if (headers["x-jdr-ninja-client"] !== "foundry-module" || headers.authorization !== `Bearer ${TOKEN}`
    || !/^0\.7\./.test(headers["x-jdr-ninja-client-version"] ?? "")) {
    unexpected.push(`${request.method()} ${path} (credentials)`);
    return send({ contractVersion: 1, status: "error", error: { code: "unauthorized", fieldErrors: [] } }, 401);
  }
  const world = `/api/foundry/v1/atlas/worlds/${ATLAS_WORLD_ID}`;
  const routes = {
    "GET /api/foundry/v1/overlay/diagnostics": overlayDiagnostics,
    "GET /api/foundry/v1/overlay/commands": () => ({ commands: [] }),
    "POST /api/foundry/v1/overlay/rolls": () => ({ state: "rolled" }),
    "GET /api/foundry/v1/capabilities": capabilities,
    "GET /api/foundry/v1/generators/dnd/monsters/options": () => monsterCatalog(args.lang === "fr" ? "fr" : "en"),
    "POST /api/foundry/v1/generators/dnd/monsters/generate": () => monsterResult(body),
    "GET /api/foundry/v1/atlas/whoami": atlas.whoami,
    "GET /api/foundry/v1/atlas/worlds": atlas.worlds,
    [`GET ${world}/campaigns`]: atlas.campaigns,
    [`POST ${world}/characters/lookup`]: () => atlas.lookup(body?.ids ?? []),
    [`GET ${world}/articles`]: atlas.manifest,
  };
  const key = `${request.method()} ${path}`;
  if (routes[key]) return send(routes[key]());
  if (request.method() === "POST" && path.startsWith(`${world}/characters/`)) return send(atlas.push());
  unexpected.push(key);
  return send({ contractVersion: 2, status: "NOT_FOUND" }, 404);
}

// The fake local companion: the HMAC handshake, then an acknowledgement for every snapshot.
const companion = { key: null, ready: false };
function streamDeckCompanion(ws) {
  let session = null, clientNonce = null, serverNonce = null;
  const sign = role => createHmac("sha256", companion.key).update(`${role}|${session}|${clientNonce}|${serverNonce}`).digest("hex");
  const send = message => ws.send(JSON.stringify({ protocol: 1, sessionId: session, ...message }));
  ws.onMessage(data => {
    const message = JSON.parse(String(data));
    if (message.type === "hello") {
      session = message.session.id; clientNonce = message.nonce; serverNonce = randomBytes(32).toString("hex");
      send({ type: "challenge", nonce: serverNonce, proof: sign("bridge") });
    } else if (message.type === "authenticate") {
      if (message.proof !== sign("foundry")) { ws.close(); return; }
      send({ type: "authenticated", extensions: { variables: 1 } });
    } else if (["snapshot", "update"].includes(message.type)) send({ type: "syncAck", revision: message.revision });
    else if (message.type === "ping") send({ type: "pong" });
  });
}

let browser, page, worldOwned = false, linkOwned = false, startAttempted = false;
const shots = [];
const app = id => page.locator(`[id="${id}"]`);
const idle = () => page.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
async function closeWindows(keep = []) {
  await page.evaluate(async keep => {
    for (const application of [...foundry.applications.instances.values()]) {
      const sheet = application instanceof foundry.applications.api.DocumentSheetV2;
      if (!keep.includes(application.id) && (application.id.startsWith("jdr-ninja") || sheet) && application.rendered) await application.close();
    }
  }, keep);
}
/** Brings one window to a fixed place, alone on screen, and saves it. `height` "auto" fits the content. */
async function capture(id, name, { height } = {}) {
  await closeWindows([id]);
  await page.evaluate(({ id, height }) => {
    const application = foundry.applications.instances.get(id);
    application.setPosition({ left: 32, top: 24, ...(height ? { height } : {}) });
    application.bringToFront();
    // An "auto" height can still leave an inner scroll area overflowing: grow the window by what remains hidden.
    const elements = () => [application.element, ...application.element.querySelectorAll("*")];
    if (height === "auto") {
      const hidden = Math.max(0, ...elements().map(element => element.scrollHeight - element.clientHeight));
      if (hidden) application.setPosition({ height: application.position.height + hidden });
    }
    // Earlier clicks may have scrolled the window; the capture always starts at its top.
    for (const element of elements()) if (element.scrollTop) element.scrollTop = 0;
    // Windows are translucent: hide the interface behind them.
    document.body.classList.add("jn-window-capture");
  }, { id, height });
  // No tooltip left over from the last click.
  await page.mouse.move(1500, 1700);
  await idle();
  const path = join(outDir, `${name}.png`);
  await app(id).screenshot({ path, animations: "disabled" });
  await page.evaluate(() => document.body.classList.remove("jn-window-capture"));
  shots.push(path); console.log(`Saved ${relative(root, path)}`);
}
async function click(id, selector) { await app(id).locator(selector).click(); }

try {
  if (attach) {
    // Another tool started the server on a disposable world: join it, and leave it running for that tool to stop.
    assert(await busy(), `FOUNDRY_ATTACH=1 but nothing listens on port ${port}`);
    const running = await status();
    assert(/^zz-jdr-/.test(running.world ?? ""), `The world on port ${port} is not a disposable one (zz-jdr-...): refusing to touch it`);
    worldId = running.world;
  } else {
    assert(!await busy(), "Port in use: another Foundry is running; leave its owner untouched");
    assert(!await exists(worldPath));
    const core = JSON.parse(await readFile(join(home, "app/resources/app/package.json"), "utf8"));
    assert.equal(core.version.split(".")[0], "14");
    if (await exists(modulePath)) assert.equal((await realpath(modulePath)).toLowerCase(), (await realpath(root)).toLowerCase(),
      "Existing jdr-ninja package link belongs to another source");
    else { await manage(["link", "--kind=module", `--source=${root}`]); linkOwned = true; }
    await manage(["create", `--world=${worldId}`, "--system=dnd5e", `--title=${ATLAS_WORLD}`]); worldOwned = true;
    startAttempted = true; await manage(["start", `--world=${worldId}`, "--wait=45"]);
    assert.equal((await status()).world, worldId);
  }
  await mkdir(outDir, { recursive: true });

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1800 }, deviceScaleFactor: 1,
    locale: LANGUAGES[args.lang], timezoneId: "UTC", colorScheme: args.theme });
  await context.addInitScript(language => {
    // The welcome tour pans a canvas that noCanvas never creates; marking it started keeps it closed.
    for (const [key, value] of [["core.noCanvas", true], ["core.performanceMode", 0], ["core.maxFPS", 10], ["core.language", language],
      ["core.tourProgress", { core: { welcome: 999 } }]]) {
      localStorage.setItem(key, JSON.stringify(value));
    }
  }, args.lang);
  // A regular expression: Playwright's "https://**" glob lets every request through.
  await context.route(/^https:\/\//, api);
  await context.routeWebSocket("ws://127.0.0.1:19114/jdr-ninja", streamDeckCompanion);
  page = await context.newPage(); page.setDefaultTimeout(20000);
  const runtimeErrors = []; page.on("pageerror", error => runtimeErrors.push(String(error.stack ?? error.message).split("\n").slice(0, 4).join(" | ")));

  await page.goto(`${origin}/join`);
  // Prove the interception before any module request: this probe must be stopped by the fake API, not the network.
  const probe = "https://interception-check.invalid/";
  await page.evaluate(url => fetch(url).catch(() => null), probe);
  assert(unexpected.includes(probe), "HTTPS requests are not intercepted; refusing to contact the live site");
  unexpected.splice(unexpected.indexOf(probe), 1);
  // Foundry 14.369 replaced the join form's `username` text field with a `userId` select; both are handled.
  await page.locator('#join-game-form [name="username"], #join-game-form [name="userId"]').first().waitFor();
  await page.evaluate(user => {
    const form = document.getElementById("join-game-form"), { username, userId, password } = form.elements;
    if (userId) {
      const option = [...userId.options].find(entry => entry.textContent.trim() === user);
      if (!option) throw new Error(`No user named ${user} on the join form`);
      userId.value = option.value;
    } else username.value = user;
    password.value = "";
    form.querySelector('button[type="submit"]').click();
  }, "Gamemaster");
  await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout: 45000 });
  await page.evaluate(async () => { await game.settings.set("core", "moduleConfiguration", { "jdr-ninja": true }); });
  await page.reload();
  await page.waitForFunction(() => globalThis.game?.ready && game.modules.get("jdr-ninja")?.api?.openConnections, null, { timeout: 45000 });
  assert.equal(await page.evaluate(() => game.i18n.lang), args.lang);
  console.log(`Foundry ${await page.evaluate(() => `${game.version}, ${game.system.id} ${game.system.version}, module ${game.modules.get("jdr-ninja").version}`)}`);
  assert.equal(await page.evaluate(() => game.system.id), "dnd5e");

  // The disposable world has a throwaway title: the windows that name the world show the campaign's instead (in memory only).
  await page.evaluate(title => game.world.updateSource({ title }), ATLAS_WORLD);
  // A plain backdrop matching the theme, no pause banner and no toasts over the windows.
  const backdrop = args.theme === "light" ? "#e9e6df" : "#17161c";
  await page.addStyleTag({ content: `body { background: ${backdrop} !important; } #notifications, #pause { display: none !important; }`
    + " body.jn-window-capture #interface { visibility: hidden; }" });
  const seeded = await page.evaluate(async ({ heroes, macro, syncedAt }) => {
    if (game.paused) game.togglePause(false, { broadcast: true });
    await Folder.create({ name: "Bestiary", type: "Actor" });
    const actors = await Actor.createDocuments(heroes.map(hero => ({ name: hero.name, type: "character", img: hero.img,
      ...(hero.inspired ? { system: { attributes: { inspiration: true } } } : {}),
      ...(hero.linked ? { flags: { "jdr-ninja": { atlasLink: { atlasCharacterId: hero.linked, syncedAtUtc: syncedAt, portraitHash: null, sheetHash: null } } } } : {}) })));
    await Macro.create({ name: macro.name, type: "script", command: macro.command, img: "icons/svg/fire.svg",
      flags: { "jdr-ninja": { arguments: macro.arguments } } });
    return { user: game.user.id, hero: actors[0].uuid, actors: game.actors.size };
  }, { heroes: HEROES, macro: MACRO, syncedAt: SYNCED_AT });
  assert.equal(seeded.actors, HEROES.length);
  await page.evaluate(store => game.settings.set("jdr-ninja", "variablesWorld", store), worldVariables(seeded.user, seeded.hero));
  // The Gamemaster's color scheme. core.uiConfig applies live (its onChange calls game.configureUI), so no reload is needed.
  await page.evaluate(async theme => {
    const ui = game.settings.get("core", "uiConfig");
    await game.settings.set("core", "uiConfig", { ...ui, colorScheme: { ...ui.colorScheme, applications: theme, interface: theme } });
  }, args.theme);

  // The installed module is one bundle: the seeding below uses the same sources, bundled once for this page.
  const helpers = await build({ write: false, bundle: true, format: "iife", platform: "browser", target: "es2022", absWorkingDir: root,
    stdin: { resolveDir: root, contents: `import { createFoundryAdapter } from "./scripts/atlas/sync/foundry-adapter.js";
import { journalToArticle } from "./scripts/atlas/lore/index.js";
import { buildSheetPayload, sheetFingerprint } from "./scripts/atlas/converter.js";
globalThis.jdrNinjaReadme = { createFoundryAdapter, journalToArticle, buildSheetPayload, sheetFingerprint };` } });
  await page.evaluate(helpers.outputFiles[0].text);
  // Atlas, as a GM leaves it after the first import and a few days of use. It is written the way the module writes it: its own
  // adapter makes the folders and the sync state, its own converter gives the fingerprints that the links remember.
  await page.evaluate(async ({ articles, foundryOnly, heroes, worldId, syncedAt, articleSource }) => {
    const articleText = new Function(`return (${articleSource})`)();
    const { createFoundryAdapter, journalToArticle, buildSheetPayload, sheetFingerprint } = globalThis.jdrNinjaReadme;
    const adapter = createFoundryAdapter();
    const ctx = { journalIdOfEntry: () => null, entryIdOfJournal: () => null, titleOfJournal: () => undefined, includeSecrets: false };
    const fingerprint = (name, content) => journalToArticle({ name, pages: [{ type: "text", name, sort: 0, text: { format: 1, content } }] }, ctx).fingerprint;
    await adapter.folders.ensureRoot(worldId, "The Sunken Crown");
    const folders = {};
    for (const type of new Set([...articles.map(article => article.type), ...foundryOnly.map(entry => entry.type)])) folders[type] = await adapter.folders.ensureType(worldId, type);
    const links = [], journals = [];
    for (const article of articles.filter(article => article.journal)) {
      journals.push({ name: article.title, folder: folders[article.type], pages: [{ name: article.title, type: "text", text: { format: 1, content: articleText(article, article.edited) } }],
        flags: { "jdr-ninja": { atlasArticle: { atlasEntryId: article.id, atlasWorldId: worldId, baseRowVersion: article.base, baseHash: fingerprint(article.title, articleText(article)),
          syncedAtUtc: syncedAt, access: article.access, entryType: article.type, hasGmSecret: false, secretsIncluded: false } } } });
      links.push(article.id);
    }
    for (const entry of foundryOnly) journals.push({ name: entry.title, folder: folders[entry.type],
      pages: [{ name: entry.title, type: "text", text: { format: 1, content: "<p>The party wades into the crypt beneath the Drowned Bell.</p>" } }] });
    await JournalEntry.createDocuments(journals);
    await adapter.syncState.save(worldId, { firstImportAtUtc: syncedAt, lastSyncAtUtc: syncedAt, cursor: null, knownIds: links, history: [] });
    // The links of the heroes remember the sheet as it stands now. Those whose sheet "changed" are aged later, right before
    // the Atlas window opens: until then the Connections window shows the Atlas row quiet, without a count of rows to sync.
    for (const hero of heroes.filter(hero => hero.linked)) {
      const actor = game.actors.getName(hero.name);
      const link = foundry.utils.deepClone(actor.getFlag("jdr-ninja", "atlasLink"));
      link.sheetHash = sheetFingerprint(buildSheetPayload(actor));
      await actor.setFlag("jdr-ninja", "atlasLink", link);
    }
  }, { articles: ARTICLES, foundryOnly: FOUNDRY_ONLY, heroes: HEROES, worldId: ATLAS_WORLD_ID, syncedAt: ARTICLES_SYNCED_AT, articleSource: articleText.toString() });

  // Connections: pair the account (one approval, no other credential), switch each feature on, then choose the Atlas world,
  // which a GM does in the Atlas window (set here so that the row shows a connected world). The window checks the
  // connections by itself once they exist.
  await page.evaluate(() => game.modules.get("jdr-ninja").api.openConnections());
  const connections = "jdr-ninja-connections";
  await click(connections, '[data-action="pair"]');
  await page.waitForFunction(token => game.settings.get("jdr-ninja", "accountToken") === token, TOKEN);
  await app(connections).locator('section.jn-banner[data-state="verified"]').waitFor();
  for (const name of ["creaturesEnabled", "overlayEnabled", "atlasEnabled"]) {
    await app(connections).locator(`[name="${name}"]`).check();
    await app(connections).locator(`[name="${name}"]:not([disabled])`).waitFor();
  }
  await page.evaluate(async ({ worldId, campaignId }) => {
    await game.settings.set("jdr-ninja", "atlasWorldId", worldId);
    await game.settings.set("jdr-ninja", "atlasCampaignId", campaignId);
  }, { worldId: ATLAS_WORLD_ID, campaignId: ATLAS_CAMPAIGN_ID });
  await page.evaluate(() => foundry.applications.instances.get("jdr-ninja-connections").render());
  // Done when no operation or automatic check is left: every row then shows its final state.
  await page.waitForFunction(() => {
    const panel = foundry.applications.instances.get("jdr-ninja-connections");
    return panel._operation === null && Object.values(panel._checks).every(check => check === null) && !panel.element.querySelector('[data-state="checking"]');
  });
  await app(connections).locator("#jdr-ninja-account-name", { hasText: ACCOUNT_NAME }).waitFor();
  for (const [feature, state] of [["overlay", "active"], ["creatures", "available"], ["atlas", "active"]]) {
    await app(connections).locator(`[data-feature="${feature}"][data-state="${state}"]`).waitFor();
  }

  // Stream Deck: generate a pairing key, give it to the fake companion, then save it, which also enables the bridge.
  await page.evaluate(() => game.modules.get("jdr-ninja").api.openStreamDeck());
  const streamDeck = "jdr-ninja-stream-deck";
  await click(streamDeck, '[data-action="generate"]');
  companion.key = await app(streamDeck).locator("#jdr-stream-deck-generated").inputValue();
  await click(streamDeck, '[data-action="save"]');
  await page.waitForFunction(key => game.settings.get("jdr-ninja", "streamDeckKey") === key
    && game.settings.get("jdr-ninja", "streamDeckEnabled") === true, companion.key);
  await page.waitForFunction(() => game.modules.get("jdr-ninja").api.streamDeck.status().state === "ready");
  // The row of a feature only changes state on a render; its pill repaints by itself.
  await page.evaluate(() => foundry.applications.instances.get("jdr-ninja-connections").render());
  await app(connections).locator('[data-feature="stream-deck"][data-state="ready"]').waitFor();
  // The account banner and the four feature rows, with the advanced options closed.
  assert.equal(await app(connections).locator('details[data-sync="advanced"]').evaluate(details => details.open), false);
  await capture(connections, "connections", { height: "auto" });
  await page.evaluate(() => game.modules.get("jdr-ninja").api.openStreamDeck());
  await capture(streamDeck, "stream-deck");

  // Atlas Sync: the To do tab, open on the world and campaign chosen above. The articles that moved on either side, the ones
  // new on the site or in Foundry and the characters whose sheet changed are listed; the up to date ones are not.
  await page.evaluate(async stale => {
    for (const name of stale) {
      const actor = game.actors.getName(name);
      await actor.setFlag("jdr-ninja", "atlasLink", { ...actor.getFlag("jdr-ninja", "atlasLink"), sheetHash: "an-older-sheet" });
    }
    game.modules.get("jdr-ninja").api.openAtlasSync();
  }, HEROES.filter(hero => hero.sheet === "stale").map(hero => hero.name));
  const atlasId = "jdr-ninja-atlas-sync";
  await app(atlasId).locator('[data-stage="main"]').waitFor();
  await app(atlasId).locator(".jn-todo-row").first().waitFor();
  const expectedRows = ARTICLES.filter(article => !article.journal || article.base !== article.version || article.edited).length
    + FOUNDRY_ONLY.length + HEROES.filter(hero => hero.sheet === "stale").length;
  await page.waitForFunction(count => foundry.applications.instances.get("jdr-ninja-atlas-sync").element.querySelectorAll(".jn-todo-row").length === count,
    expectedRows);
  // The conflict is settled before « Sync » can run: the GM keeps the version of the site.
  await app(atlasId).locator('.jn-todo-row[data-state="both"] [data-control="rowAction"]').selectOption("keepSite");
  await app(atlasId).locator("footer.jn-footer button.bright:not([disabled])").waitFor();
  await capture(atlasId, "atlas-sync", { height: 880 });

  // VTT Overlay: table commands on, a test roll, then the account diagnostics.
  await page.evaluate(() => game.modules.get("jdr-ninja").api.openOverlay());
  const overlay = "jdr-ninja-overlay";
  await app(overlay).locator('[name="overlayTableCommandsEnabled"]').check();
  await app(overlay).locator('[data-action="testRoll"]:not([disabled])').click();
  await app(overlay).locator(".jn-diagnostics").waitFor({ state: "attached" });
  await app(overlay).locator('[data-action="testRoll"]:not([disabled])').waitFor();
  await capture(overlay, "overlay");

  // Monster generator: generate, preview and create the native actor in the Bestiary folder.
  await page.evaluate(() => game.modules.get("jdr-ninja").api.openMonsterGenerator());
  const monsters = "jdr-ninja-monsters";
  await click(monsters, '[data-action="generate"]:not([disabled])');
  await app(monsters).locator('[data-action="create"]:not([disabled])').waitFor();
  const folder = await page.evaluate(() => game.folders.getName("Bestiary").id);
  await app(monsters).locator('[name="importFolder"]').selectOption(folder);
  await click(monsters, '[data-action="create"]');
  await app(monsters).locator('[data-action="sheet"]').waitFor();
  await capture(monsters, "monster-generator", { height: "auto" });
  const sheet = await page.evaluate(async () => {
    const actor = game.actors.find(a => a.getFlag("jdr-ninja", "creatureImport"));
    await actor.sheet.render({ force: true }); return actor.sheet.id;
  });
  await app(sheet).waitFor();
  await capture(sheet, "monster-sheet");

  // Actors directory: the Atlas and generator shortcuts next to the synchronized heroes and the imported monster.
  await closeWindows();
  await page.evaluate(async () => {
    ui.sidebar.expand(); ui.sidebar.changeTab("actors", "primary");
    await ui.actors.render({ force: true });
  });
  await page.locator("#actors .jdr-ninja-atlas-open").waitFor();
  assert.equal(await page.locator("#actors .jdr-ninja-creature-open").count(), 2);
  const bestiary = page.locator("#actors .folder").first();
  if (!await bestiary.evaluate(folder => folder.classList.contains("expanded"))) await bestiary.locator(".folder-header").click();
  await bestiary.locator(".directory-item").first().waitFor();
  // Wait for the sidebar's expand transition to settle before measuring it.
  await page.waitForFunction(() => new Promise(done => {
    const width = () => document.getElementById("sidebar").getBoundingClientRect().width;
    const before = width(); setTimeout(() => done(before > 250 && width() === before), 300);
  }));
  await idle();
  const directory = await page.evaluate(() => {
    const sidebar = document.getElementById("sidebar").getBoundingClientRect();
    const last = [...document.querySelectorAll("#actors .directory-item")].at(-1).getBoundingClientRect();
    return { x: sidebar.x, y: sidebar.y, width: sidebar.width, height: Math.min(sidebar.height, last.bottom - sidebar.y + 24) };
  });
  const sidebarPath = join(outDir, "actors-directory.png");
  await page.screenshot({ path: sidebarPath, clip: directory, animations: "disabled" });
  shots.push(sidebarPath); console.log(`Saved ${relative(root, sidebarPath)}`);

  // Advanced controls: the world variables with the computed hero inspiration open, then a macro's typed arguments.
  await page.evaluate(() => game.modules.get("jdr-ninja").api.openVariables());
  const variables = "jdr-ninja-variables";
  await click(variables, '[data-action="scope"][data-value="world"]');
  await click(variables, '[data-action="select"][data-id="hero-inspiration"]');
  await app(variables).locator('[data-field="expression"]').waitFor();
  await capture(variables, "variables", { height: "auto" });
  await page.evaluate(() => game.modules.get("jdr-ninja").api.openMacroArguments());
  const macros = "jdr-ninja-macro-arguments";
  await app(macros).locator('[name="macro"]').selectOption({ label: MACRO.name });
  await click(macros, '[data-action="load"]');
  await app(macros).locator("[data-argument]").first().waitFor();
  await capture(macros, "macro-arguments", { height: "auto" });

  assert.deepEqual(unexpected, [], "Unexpected API or external requests");
  assert.deepEqual(runtimeErrors, [], "Page errors");
  console.log(`${shots.length} screenshots in ${relative(root, outDir) || "."}`);
} catch (error) {
  process.exitCode = 1;
  console.error(error);
  if (unexpected.length) console.error("Unexpected requests:", unexpected);
  if (page && !page.isClosed()) {
    const failure = join(outDir, "failure.png");
    await page.screenshot({ path: failure }).then(() => console.error(`Failure screenshot: ${failure}`)).catch(() => {});
  }
} finally {
  const cleanup = async (name, action) => { try { await action(); }
    catch (error) { process.exitCode = 1; console.error(`Cleanup failed (${name}): ${error.message}`); } };
  if (browser) await cleanup("close browser", () => browser.close());
  if (startAttempted) await cleanup("stop Foundry", async () => { if (await busy()) {
    assert.equal((await status()).world, worldId, "Shared server ownership changed"); await manage(["stop", "--wait=20"]);
  } assert(!await busy()); });
  if (worldOwned) await cleanup("remove disposable world", removeWorld);
  if (linkOwned) await cleanup("unlink package", async () => { assert(!await busy());
    assert.equal((await realpath(modulePath)).toLowerCase(), (await realpath(root)).toLowerCase());
    await manage(["unlink", "--kind=module", "--id=jdr-ninja"]); });
}
