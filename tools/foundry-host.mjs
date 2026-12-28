// A disposable Foundry for one acceptance run: a data root of its own in the temporary folder (or FOUNDRY_WORK), the
// program junctioned from a local install, the game system and the configuration copied, one `zz-` world, and a server
// this process starts and stops itself. The install is only read: its modules, worlds and lock are never written.
//
//   const host = await createFoundryHost({ worldId });   // checks the port and the install, builds the root
//   // ... put the packages under join(host.dataPath, "modules", id)
//   await host.start();                                  // spawns the server and waits for the world
//   const steps = await host.close({ keepLog });         // stops it and removes the root; never throws
//
// Which install (Foundry V14 only), in this order: FOUNDRY_HOME; "home" in tools/foundry-host.local.json (this
// machine's own file, git-ignored, never packaged: `{ "home": "<the install's folder>" }`, a last `*` taking the newest
// V14 among the matches); else an ordinary Windows install under Program Files. `node tools/foundry-host.mjs --check`
// says which one and what is missing, and starts nothing.
// FOUNDRY_PORT is the port (default 30123, refused when busy). Ctrl+C closes the host before the process exits: a
// browser launched alongside must not exit first, hence `browserSignals` in its launch options.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, openSync, rmSync, unlinkSync } from "node:fs";
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const MODULE_SOURCE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT_PREFIX = "jdr-foundry-";
/** The file of a root that names the process it belongs to. */
const OWNER = "owner.pid";
/** Where an install is looked for when none is named; a last `*` matches the folders of its parent. FOUNDRY_CANDIDATES
 * (paths separated by `;`) replaces the list. */
export const INSTALLS = Object.freeze(process.env.ProgramFiles ? [join(process.env.ProgramFiles, "Foundry Virtual Tabletop")] : []);
const LOCAL_FILE = join(MODULE_SOURCE, "tools/foundry-host.local.json");
const EXAMPLE = '{ "home": "D:/path/to/Foundry" }';
const NO_FOLDER = "there is no such folder";
/** How long a start or a world load may take: minutes on a busy machine with a software-rendered canvas. */
export const LOAD_TIMEOUT = 300000;
/** Launch options a Playwright browser needs so that the host, not Playwright, ends the process on Ctrl+C. */
export const browserSignals = Object.freeze({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"];

const exists = async path => { try { await lstat(path); return true; } catch (error) { if (error.code === "ENOENT") return false; throw error; } };
/** True unless the port refuses connections: anything else is treated as taken. */
const listening = port => new Promise(done => {
  const socket = createConnection({ host: "127.0.0.1", port });
  const finish = value => { socket.destroy(); done(value); };
  socket.setTimeout(1500, () => finish(true)); socket.once("connect", () => finish(true));
  socket.once("error", error => finish(error.code !== "ECONNREFUSED"));
});
const inside = (parent, path) => { const way = relative(parent, path); return !way || (!way.startsWith("..") && !isAbsolute(way)); };
/** Throws when something under `path` is a link: removal never goes through one. */
async function assertNoLinks(path) {
  const stat = await lstat(path); assert(!stat.isSymbolicLink(), `${path} is a link`);
  if (stat.isDirectory()) for (const file of await readdir(path)) await assertNoLinks(join(path, file));
}

/** The entries of `folder`, or none when it cannot be read. */
const entries = folder => readdir(folder).catch(() => []);
/** The path of `folder`'s entry named `name` whatever its case (`App` or `app`), or null. */
const child = async (folder, name) => { const found = (await entries(folder)).find(entry => entry.toLowerCase() === name); return found ? join(folder, found) : null; };
const json = async path => JSON.parse(await readFile(path, "utf8"));
const version = async path => (await json(path)).version;
/** The user data folder of an ordinary Windows install: the one its options name, else the usual one. */
async function userDataFolder(usual) {
  const named = await json(join(usual, "Config/options.json")).then(options => options.dataPath).catch(() => null);
  return typeof named === "string" && isAbsolute(named) ? named : usual;
}

/**
 * What `home` holds: `{ app, program, data, config, core }`, or `{ reason }` when it cannot be run. A portable keeps
 * `App`, `Data` and `Config` side by side; an installed one has `resources/app` and its data in the user data folder.
 */
async function readInstall(home, userData) {
  if (!await exists(home)) return { home, reason: NO_FOLDER };
  const appFolder = await child(home, "app") ?? home;
  let program;
  for (const folder of [join(appFolder, "resources/app"), appFolder]) {
    if (await exists(join(folder, "main.mjs")) && await exists(join(folder, "package.json"))) { program = folder; break; }
  }
  if (!program) return { home, reason: `no Foundry program (main.mjs and package.json) under ${appFolder}` };
  const core = await version(join(program, "package.json"));
  if (core.split(".")[0] !== "14") return { home, core, reason: `it is Foundry ${core}, not V14` };
  let data = await child(home, "data"), config = await child(home, "config");
  if (!data || !config) {
    const folder = await userDataFolder(userData);
    data = await child(folder, "data"); config = await child(folder, "config");
    if (!data || !config) return { home, core, reason: `no Data and Config folders in it, nor in ${folder}` };
  }
  if (!await exists(join(config, "license.json"))) return { home, core, reason: `no licence at ${join(config, "license.json")}` };
  return { home, app: appFolder, program: relative(appFolder, program), data, config, core };
}

/** The folders a candidate stands for. */
async function expand(candidate) {
  if (!candidate.endsWith("*")) return [resolve(candidate)];
  const parent = resolve(dirname(candidate)), prefix = candidate.slice(candidate.search(/[^\\/]*$/), -1).toLowerCase();
  const found = (await entries(parent)).filter(name => name.toLowerCase().startsWith(prefix)).map(name => join(parent, name));
  return found.length ? found : [resolve(candidate)];
}

/** The folder this machine's file names, or null when there is no file. */
async function readLocalHome(file) {
  let text;
  try { text = await readFile(file, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const malformed = why => new Error(`${file} is malformed: ${why}.\nExpected, with forward slashes: ${EXAMPLE}`);
  let content;
  try { content = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw malformed("it is not valid JSON"); }
  if (!content || typeof content !== "object" || Array.isArray(content)) throw malformed("it is not a JSON object");
  const unknown = Object.keys(content).filter(key => key !== "home");
  if (unknown.length) throw malformed(`unknown entry "${unknown.join('", "')}"`);
  if (typeof content.home !== "string" || !content.home.trim()) throw malformed('"home" must be a non-empty string');
  return resolve(dirname(file), content.home.trim());
}

/**
 * The install to run, with `source` (what named it) and `skipped` (what was passed over, and why). A folder named by
 * FOUNDRY_HOME or the local file is the only one looked at.
 */
export async function findFoundryInstall({ home = process.env.FOUNDRY_HOME, localFile = LOCAL_FILE,
  candidates = process.env.FOUNDRY_CANDIDATES?.split(";").filter(Boolean) ?? INSTALLS,
  userData = join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData/Local"), "FoundryVTT") } = {}) {
  let source = "FOUNDRY_HOME", named = home;
  if (!named) {
    named = await readLocalHome(localFile);
    if (named) source = localFile;
  }
  const newest = (a, b) => b.core.localeCompare(a.core, "en", { numeric: true });
  const skipped = [];
  for (const candidate of named ? [named] : candidates) {
    const read = await Promise.all((await expand(candidate)).map(folder => readInstall(folder, userData)));
    skipped.push(...read.filter(install => install.reason));
    const found = read.filter(install => !install.reason).sort(newest);
    if (found.length) return { ...found[0], source: named ? source : "the usual place", skipped };
  }
  const why = skipped.map(({ home, reason }) => `\n  ${home}: ${reason}`).join("");
  let message;
  if (!named) {
    message = `No Foundry V14 install to run${why ? `:${why}` : "."}\nCreate ${localFile} containing\n  ${EXAMPLE}\n`
      + "with this machine's install folder, or set FOUNDRY_HOME to that folder instead.";
  } else if (!await exists(resolve(named)) && skipped.every(entry => entry.reason === NO_FOLDER)) {
    message = `The folder named by ${source} does not exist: ${resolve(named)}`;
  } else message = `No Foundry V14 install to run (named by ${source}):${why}`;
  throw Object.assign(new Error(message), { skipped });
}

/** The game system's folder and version, or a message naming the path looked at. */
async function readSystem(folder) {
  assert(await exists(join(folder, "system.json")), `No game system at ${folder}: install it in that Foundry first`);
  const path = await realpath(folder);
  return { path, version: await version(join(path, "system.json")) };
}

export async function joinWorld(page, origin, userName, timeout = LOAD_TIMEOUT) {
  await page.goto(`${origin}/join`);
  // Foundry 14.369 replaced the join form's `username` text field with a `userId` select; both are handled.
  await page.locator('#join-game-form [name="username"], #join-game-form [name="userId"]').first().waitFor({ timeout });
  await page.evaluate(user => {
    const form = document.getElementById("join-game-form"), { username, userId, password } = form.elements;
    if (userId) {
      const option = [...userId.options].find(entry => entry.textContent.trim() === user);
      if (!option) throw new Error(`No user named ${user} on the join form`);
      userId.value = option.value;
    } else username.value = user;
    password.value = "";
    form.querySelector('button[type="submit"]').click();
  }, userName);
  await page.waitForFunction(() => globalThis.game?.ready === true, null, { timeout });
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };

/** Removes the roots of runs that were killed before they could clean up, a licence copy included. Only a root whose
 * recorded owner is no longer running is touched, and its program junction is unlinked, never followed. */
export async function sweepStaleRoots(work) {
  for (const name of (await entries(work)).filter(entry => entry.startsWith(ROOT_PREFIX))) {
    const root = join(work, name), owner = Number(await readFile(join(root, OWNER), "utf8").catch(() => ""));
    if (!owner || alive(owner)) continue;
    const link = join(root, "App");
    if (await exists(link) && (await lstat(link)).isSymbolicLink()) await unlink(link);
    await rm(join(root, "Config/license.json"), { force: true });
    await assertNoLinks(root);
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
}

export async function createFoundryHost({ worldId, title = worldId, system = "dnd5e", systemSource }) {
  assert(/^zz-[a-z0-9-]+$/.test(worldId), "A disposable world's id starts with zz-");
  const port = Number(process.env.FOUNDRY_PORT ?? 30123);
  assert(Number.isInteger(port) && port > 0 && port <= 65535, "FOUNDRY_PORT is not a port");
  assert(!await listening(port), `Port ${port} is busy: this run only uses a Foundry it starts itself`);
  const install = await findFoundryInstall();
  const { home, core } = install;
  const found = await readSystem(resolve(systemSource ?? join(install.data, "systems", system)));
  const systemVersion = found.version;
  systemSource = found.path;
  const work = resolve(process.env.FOUNDRY_WORK ?? tmpdir());
  await mkdir(work, { recursive: true });
  assert(!inside(await realpath(home), await realpath(work)), "FOUNDRY_WORK must be outside the Foundry install");

  let root, server, building, closing;
  const link = () => join(root, "App"), licence = () => join(root, "Config/license.json");

  /** Last resort, when the process exits without `close`: the server, the junction and the licence copy. */
  const onExit = () => {
    server?.kill();
    if (!root) return;
    for (const action of [() => unlinkSync(link()), () => rmSync(licence(), { force: true })]) { try { action(); } catch { /* already gone */ } }
  };
  const onSignal = signal => {
    console.error(`${signal}: stopping Foundry and removing its data root`);
    void close().then(() => process.exit(130));
  };

  // A tool that dies on an error it did not catch still gets its host closed.
  const onCrash = error => {
    console.error(error);
    void close().then(() => process.exit(1));
  };

  async function close({ keepLog } = {}) {
    // A second caller (Ctrl+C during the normal cleanup) waits for the first.
    return closing ??= (async () => {
      const steps = [];
      const step = async (name, action) => {
        try { await action(); steps.push({ name, status: "passed" }); }
        catch (error) { steps.push({ name, status: "failed", reason: String(error.message) }); console.error(`${name}: ${error.message}`); }
      };
      await building?.catch(() => {});
      if (server) await step("stop the Foundry this run started", async () => {
        if (server.exitCode === null && server.signalCode === null) { const exit = once(server, "exit"); server.kill(); await exit; }
        for (let i = 0; i < 40 && await listening(port); i++) await sleep(250);
        assert(!await listening(port), `port ${port} still answers`);
      });
      if (root) {
        if (keepLog && existsSync(join(root, "foundry.log"))) await step("keep the server log", () => copyFile(join(root, "foundry.log"), keepLog));
        // unlink removes the link itself, a junction or a symbolic link, and leaves what it points to.
        await step("unlink the program junction", async () => { if (await exists(link())) { assert((await lstat(link())).isSymbolicLink()); await unlink(link()); } });
        await step("remove the licence copy", () => rm(licence(), { force: true }));
        await step("remove the data root", async () => {
          assert(resolve(root).startsWith(join(work, ROOT_PREFIX)), `${root} is not a root of this tool`);
          await assertNoLinks(root);
          await rm(root, { recursive: true, maxRetries: 8, retryDelay: 250 });
        });
      }
      process.off("exit", onExit);
      process.off("uncaughtException", onCrash);
      for (const signal of SIGNALS) process.off(signal, onSignal);
      return steps;
    })();
  }

  process.on("exit", onExit);
  process.on("uncaughtException", onCrash);
  for (const signal of SIGNALS) process.on(signal, onSignal);
  building = (async () => {
    await sweepStaleRoots(work);
    root = await mkdtemp(join(work, ROOT_PREFIX));
    await writeFile(join(root, OWNER), String(process.pid));
    for (const folder of ["Config", "Data/assets", "Data/modules", "Data/systems", `Data/worlds/${worldId}`]) await mkdir(join(root, folder), { recursive: true });
    await symlink(install.app, link(), "junction");
    // The licence is copied as a file, and the options with the data folder turned to this root, so that nothing in
    // them leads back to real data. Neither is printed.
    await copyFile(join(install.config, "license.json"), licence());
    const options = await json(join(install.config, "options.json")).catch(() => null);
    if (options) await writeFile(join(root, "Config/options.json"), JSON.stringify({ ...options, dataPath: root }, null, 2));
    await cp(systemSource, join(root, "Data/systems", system), { recursive: true, dereference: true });
    const generation = core.split(".")[0];
    await writeFile(join(root, "Data/worlds", worldId, "world.json"), JSON.stringify({ id: worldId, title, system,
      coreVersion: core.split(".").slice(0, 2).join("."), compatibility: { minimum: generation, verified: generation }, systemVersion }, null, 2));
  })();
  try { await building; } catch (error) { await close(); throw error; }

  const origin = `http://localhost:${port}`;
  return {
    root, dataPath: join(root, "Data"), origin, port, home, versions: { core, system: systemVersion }, close,
    /** A bundled copy of a module working tree (this one by default) as the run's `jdr-ninja` package: its scripts as
     * the release build makes them (the sources name the zip library as a package, which a browser cannot resolve)
     * and its assets as they are. */
    async installModule(source = MODULE_SOURCE) {
      const { build } = await import("esbuild");
      const target = join(root, "Data/modules/jdr-ninja");
      await mkdir(join(target, "scripts"), { recursive: true });
      await build({ entryPoints: [join(source, "scripts/main.js")], outfile: join(target, "scripts/main.js"), bundle: true,
        minify: false, format: "esm", platform: "browser", target: "es2022", legalComments: "none" });
      for (const asset of ["module.json", "styles", "templates", "lang"]) await cp(join(source, asset), join(target, asset), { recursive: true });
    },
    async start({ timeout = LOAD_TIMEOUT } = {}) {
      assert(!closing, "This host is closed");
      assert(!await listening(port), `A server took port ${port} meanwhile; it is left alone`);
      const log = openSync(join(root, "foundry.log"), "a");
      server = spawn(process.execPath, ["main.mjs", `--dataPath=${root}`, `--port=${port}`, `--world=${worldId}`, "--noupnp"],
        { cwd: join(link(), install.program), stdio: ["ignore", log, log], windowsHide: true });
      closeSync(log);
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        assert(server.exitCode === null && server.signalCode === null, "Foundry exited while starting (see its log)");
        const status = await fetch(`${origin}/api/status`, { signal: AbortSignal.timeout(3000) }).then(response => response.json()).catch(() => null);
        if (status?.world === worldId) {
          // The join page answers before the server knows its own addresses: joining then gets no world data.
          await sleep(10000);
          return;
        }
        await sleep(1000);
      }
      throw new Error(`Foundry did not open ${worldId} on port ${port} in time (see its log)`);
    },
  };
}

/** `--check`: what a run would use and what is missing. Starts nothing and prints no licence or options content. */
async function check() {
  let missing = 0;
  const ok = text => console.log(`ok       ${text}`);
  const no = (text, remedy) => { missing++; console.log(`MISSING  ${text}\n         -> ${remedy}`); };
  ok(`Node ${process.versions.node}`);
  let chromium;
  try { await import("esbuild"); ({ chromium } = await import("playwright")); ok("the module's packages (esbuild, playwright)"); }
  catch { no("the module's packages", "run `npm ci` in the module's folder"); }
  if (chromium) {
    if (existsSync(chromium.executablePath())) ok("Playwright's Chromium");
    else no(`Playwright's Chromium (${chromium.executablePath()})`, "run `npx playwright install chromium`");
  }
  try {
    const install = await findFoundryInstall();
    for (const { home, reason } of install.skipped) console.log(`skipped  ${home}: ${reason}`);
    ok(`Foundry ${install.core} at ${install.home} (from ${install.source})`);
    ok(`program ${join(install.app, install.program)}`);
    ok(`data ${install.data}`);
    ok(`licence present in ${install.config}`);
    try {
      const system = await readSystem(join(install.data, "systems/dnd5e"));
      ok(`dnd5e ${system.version}`);
    } catch (error) { no("dnd5e", error.message); }
  } catch (error) { no("a Foundry V14 install", error.message); }
  const port = Number(process.env.FOUNDRY_PORT ?? 30123);
  if (await listening(port)) no(`port ${port} is busy`, "stop what listens there, or set FOUNDRY_PORT");
  else ok(`port ${port} is free`);
  ok(`temporary data roots go to ${resolve(process.env.FOUNDRY_WORK ?? tmpdir())}`);
  console.log(missing ? `${missing} thing(s) missing.` : "Ready.");
  process.exitCode = missing ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  assert(process.argv.includes("--check"), "Usage: node tools/foundry-host.mjs --check");
  await check();
}
