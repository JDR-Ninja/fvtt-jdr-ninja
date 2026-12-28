import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { findFoundryInstall, sweepStaleRoots } from "../tools/foundry-host.mjs";

/** A fake install: only the folders and files the discovery reads. */
async function fakeInstall(home, core, { app = "App", data = "Data", config = "Config", program = "resources/app", licence = true } = {}) {
  await mkdir(join(home, app, program), { recursive: true });
  await writeFile(join(home, app, program, "main.mjs"), "");
  await writeFile(join(home, app, program, "package.json"), JSON.stringify({ version: core }));
  if (!data) return;
  await mkdir(join(home, data), { recursive: true });
  await mkdir(join(home, config), { recursive: true });
  if (licence) await writeFile(join(home, config, "license.json"), "{}");
}

test("the Foundry host finds an install: FOUNDRY_HOME, then the local file, then the candidates, V14 only", async t => {
  const root = await mkdtemp(join(tmpdir(), "jdr-installs-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const at = name => join(root, name).replaceAll("\\", "/");
  const candidates = [at("Standalone"), at("Workshop/FoundryVTT-Portable-*"), at("Program Files/Foundry")];
  const localFile = at("foundry-host.local.json"), userData = at("Local/FoundryVTT");
  // An empty home stands for an unset FOUNDRY_HOME: the machine's own variable is never read.
  const find = options => findFoundryInstall({ home: "", localFile, candidates, userData, ...options });
  // The portables keep `app` in lower case; a V13 and an incomplete folder are passed over.
  await fakeInstall(at("Workshop/FoundryVTT-Portable-14.99"), "14.99.0", { app: "app" });
  await fakeInstall(at("Workshop/FoundryVTT-Portable-14.365"), "14.365.0", { app: "app", data: "data", config: "config" });
  await fakeInstall(at("Workshop/FoundryVTT-Portable-13.350"), "13.350.0", { app: "app" });
  await mkdir(at("Workshop/FoundryVTT-Portable-14.999"), { recursive: true });
  await fakeInstall(at("Standalone"), "13.351.0");

  const portable = await find();
  assert.equal(portable.home, resolve(at("Workshop/FoundryVTT-Portable-14.365")), "14.365 is newer than 14.99");
  assert.equal(portable.core, "14.365.0");
  assert.equal(portable.app, join(portable.home, "app"));
  assert.equal(portable.program, join("resources", "app"));
  assert.equal(portable.data, join(portable.home, "data"));
  assert.equal(portable.config, join(portable.home, "config"));
  assert.match(portable.skipped.find(entry => entry.home === resolve(at("Standalone"))).reason, /13\.351\.0, not V14/);

  // An installed Foundry keeps its data in the user data folder, or in the one its options name.
  await fakeInstall(at("Program Files/Foundry"), "14.370.0", { app: "resources", program: "app", data: null });
  const windows = () => find({ candidates: [at("Program Files/Foundry")] });
  await assert.rejects(windows(), /no Data and Config/);
  await mkdir(at("Elsewhere/Data"), { recursive: true });
  await mkdir(at("Elsewhere/Config"), { recursive: true });
  await mkdir(join(userData, "Config"), { recursive: true });
  await writeFile(join(userData, "Config/options.json"), JSON.stringify({ dataPath: at("Elsewhere") }));
  await assert.rejects(windows(), /no licence at .*Elsewhere/);
  await writeFile(at("Elsewhere/Config/license.json"), "{}");
  const installed = await windows();
  assert.equal(installed.app, installed.home);
  assert.equal(installed.program, join("resources", "app"));
  assert.equal(installed.config, resolve(at("Elsewhere"), "Config"));

  await fakeInstall(at("Named"), "14.360.0", { program: "" });
  const write = text => writeFile(localFile, text);
  await write(`\uFEFF{ "home": "${at("Named")}" }\r\n`);
  const named = await find();
  assert.equal(named.home, resolve(at("Named")), "the local file comes before the candidates");
  assert.equal(named.source, localFile);
  assert.equal((await find({ home: at("Workshop/FoundryVTT-Portable-14.99") })).core, "14.99.0", "FOUNDRY_HOME comes first");
  await write(JSON.stringify({ home: at("Workshop/FoundryVTT-Portable-*") }));
  assert.equal((await find()).core, "14.365.0", "the local file takes a pattern");

  // A named folder that cannot be used is reported, never replaced by another.
  await assert.rejects(find({ home: at("Standalone") }), /FOUNDRY_HOME[\s\S]*not V14/);
  await assert.rejects(find({ home: at("Nowhere") }), /named by FOUNDRY_HOME does not exist: .*Nowhere/);
  await write(JSON.stringify({ home: at("Nowhere") }));
  await assert.rejects(find(), /named by .*foundry-host\.local\.json does not exist: .*Nowhere/);

  for (const [text, why] of [["", /not valid JSON/], ['{ "home": "a\\q" }', /not valid JSON/], ['["a"]', /not a JSON object/],
    ["null", /not a JSON object/], ["{}", /"home" must be/], ['{ "home": " " }', /"home" must be/], ['{ "home": 5 }', /"home" must be/],
    ['{ "home": "a", "port": 1 }', /unknown entry "port"/]]) {
    await write(text);
    await assert.rejects(find(), error => /foundry-host\.local\.json is malformed/.test(error.message) && why.test(error.message), text);
  }
  assert.equal((await find({ home: at("Named") })).home, resolve(at("Named")), "FOUNDRY_HOME does not read the file");

  await rm(localFile);
  for (const none of [[], [at("Nowhere")]]) {
    await assert.rejects(find({ candidates: none }), /Create .*foundry-host\.local\.json containing\s+\{ "home": .*\}[\s\S]*FOUNDRY_HOME/);
  }
});

test("a killed run's root is swept by the next one: junction unlinked, never followed; a live run's root stays", async t => {
  const work = await mkdtemp(join(tmpdir(), "jdr-sweep-"));
  t.after(() => rm(work, { recursive: true, force: true }));
  const program = join(work, "program");
  await mkdir(program);
  await writeFile(join(program, "kept.txt"), "kept");
  // No process has this id: it is above what the system hands out.
  for (const [name, pid] of [["jdr-foundry-dead", 99999999], ["jdr-foundry-live", process.pid]]) {
    await mkdir(join(work, name, "Config"), { recursive: true });
    await writeFile(join(work, name, "Config/license.json"), "{}");
    await writeFile(join(work, name, "owner.pid"), String(pid));
    await symlink(program, join(work, name, "App"), "junction");
  }
  await sweepStaleRoots(work);
  assert.deepEqual((await readdir(work)).sort(), ["jdr-foundry-live", "program"]);
  assert.deepEqual(await readdir(program), ["kept.txt"]);
  // The live root holds a junction: it goes first, so that the cleanup above never walks through it.
  await unlink(join(work, "jdr-foundry-live/App"));
});
