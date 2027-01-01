// The native checks of a version 2 map, run by maps-e2e.mjs in its disposable world once the window has read the ZIP.
// The expected Scene is the translator's own, rebuilt with the created Scene's id (every document id derives from it),
// so each native document is compared with what was asked for. Travel, doors and the lights are driven from a player's
// seat. A screenshot is evidence to look at, not a pass: occlusion and the artwork of interactive doors are read by eye.
// The same run checks what play does to the Scene: the starting view, an interrupted import, combat, a split party, a
// player's permissions, hosts removed, large tokens, distance rules and fences. A case the map has nothing for is skipped.
import { join } from "node:path";
import { buildSceneData, paddingShift, sceneScale } from "../scripts/maps/translate.js";
import { calm, hallSight, inPage, moveError, startMove, trackDraws, viewLevel } from "./maps-e2e-page.mjs";
import { DAY_STATES, activeAt, darknessRange, darknessSteps, emits, hallSpots, indoorCells, mapPlaces, roomCells, voidCells } from "./maps-e2e-places.mjs";

const WINDOW = "#jdr-ninja-map-import";

export async function checkMapV2({ carte, check, assert, report, reportDir, page, panel, zipPath, uploadFolder, canvas, ensurePlayer, joinSeat }) {
  const units = await page.evaluate(() => String(game.system.grid.units).trim().toLowerCase());
  const scale = sceneScale(carte, units);
  const size = 100;
  const width = (carte.grid.columns + 2 * carte.grid.paddingCells) * size, height = (carte.grid.rows + 2 * carte.grid.paddingCells) * size;
  const shift = paddingShift(width, height);
  const expectedFor = sceneId => buildSceneData(carte, { ...scale, sceneId, paddingShift: shift,
    images: Object.fromEntries(carte.levels.map(level => [level.id, "image"])) });
  const note = value => Object.assign(report.cases.at(-1), { native: value });

  const places = mapPlaces({ size, shift, grid: carte.grid, distance: scale.distance });
  const { observer, pointsOf, unlitPoint } = places;
  /** What each floor holds, in the order of the description and of the expected Levels. */
  const floorsData = () => expected.levels.map((level, i) => ({ level,
    walls: expected.walls.filter(wall => wall.levels[0] === level._id), lights: expected.lights.filter(light => light.levels[0] === level._id),
    indoors: indoorCells(carte.levels[i], carte.grid), voids: voidCells(carte.levels[i]),
    seesFirst: level.visibility.levels.includes(expected.levels[0]._id) }));
  // MAPS_E2E_ONLY, a regular expression, runs only the cases it matches, after the import they all need.
  const only = process.env.MAPS_E2E_ONLY ? new RegExp(process.env.MAPS_E2E_ONLY) : null;

  const failures = [];
  let player;
  report.coverage.doorArtwork = "not checked: it waits for a real exported ZIP (the synthetic images draw no door)";
  /** The errors the server log must hold, and no other: maps-e2e.mjs reads it once the server has stopped. */
  report.expectedServerErrors = [];
  /** Nothing loading or drawing on either seat: before a token is deleted. */
  const calmSeats = async () => {
    if (!canvas || !player) return;
    for (const seat of [page, player]) await calm(seat);
  };
  /** The player also views the floor of their token, where the client that moved it is going: at the end of a case. */
  const followed = async () => {
    if (!canvas || !player) return;
    await calm(player, { sceneId });
    await calmSeats();
  };
  /** Writes the scene's lighting from the GM's seat; what is not given stays. */
  const setLighting = ({ darkness, globalLight, hidden }) => inPage(page, async ({ sceneId, darkness, globalLight, hidden }) => {
    const scene = game.scenes.get(sceneId);
    await scene.update({ ...(darkness !== undefined && { "environment.darknessLevel": darkness }),
      ...(globalLight !== undefined && { "environment.globalLight.enabled": globalLight }) });
    if (hidden) await scene.updateEmbeddedDocuments("AmbientLight", hidden);
  }, { sceneId, darkness, globalLight, hidden });
  /** Runs a case; one that fails is recorded with screenshots and the next one still runs. */
  const attempt = async (name, action, needed = false) => {
    if (only && !needed && !only.test(name)) return;
    try {
      await player?.evaluate(() => { globalThis.jdrMove = null; });
      await check(name, async () => {
        const outcome = await action();
        // No case leaves a view under way, or still to start, to the next one, which may delete the token it would control.
        await followed();
        if (player) assert.equal(await moveError(player), null, "the walk raised no error");
        return outcome;
      });
    } catch (error) {
      const walking = await player?.evaluate(() => globalThis.jdrMove?.error ?? null).catch(() => null);
      const reason = `${error.message}${walking ? `\nthe walk: ${walking}` : ""}`.slice(0, 2000);
      report.cases.at(-1).error = reason;
      report.cases.at(-1).stack = String(error.stack).slice(0, 2000);
      failures.push(`${name}: ${reason.split("\n")[0]}`);
      console.error(reason);
      await page.screenshot({ path: join(reportDir, `failed-${failures.length}.png`) }).catch(() => {});
      await player?.screenshot({ path: join(reportDir, `failed-${failures.length}-player.png`) }).catch(() => {});
      // The same for a case that failed, without hiding its own error.
      await followed().catch(() => {});
    }
  };

  /** Imports the chosen ZIP from the window and returns the new Scene's id, or null when the window reports a failure. */
  const runImport = async () => {
    await panel.locator('[data-action="import"]').click();
    await panel.locator('[data-action="view"], .notice-error').first().waitFor({ timeout: 300000 });
    if (await panel.locator(".notice-error").count()) return null;
    return page.evaluate(() => foundry.applications.instances.get("jdr-ninja-map-import")._result.sceneId);
  };
  const chooseAgain = async () => {
    await inPage(page, async () => {
      await foundry.applications.instances.get("jdr-ninja-map-import")?.close();
      await game.modules.get("jdr-ninja").api.openMapImport();
    });
    await panel.locator('input[name="archive"]').setInputFiles(zipPath);
    await panel.locator('input[name="folder"]').waitFor();
    await panel.locator('input[name="folder"]').fill(uploadFolder);
  };

  /** The persisted Scene, as plain data. */
  const read = id => page.evaluate(sceneId => {
    const scene = game.scenes.get(sceneId);
    const source = scene.toObject();
    return {
      source, tokens: scene.tokens.size,
      invalid: [scene.levels, scene.walls, scene.lights, scene.regions, scene.tiles].reduce((n, c) => n + c.invalidDocumentIds.size, 0)
        + scene.regions.contents.reduce((n, r) => n + r.behaviors.invalidDocumentIds.size, 0),
      destinations: scene.regions.contents.flatMap(region => region.behaviors.contents.filter(b => b.type === "teleportToken").map(b => ({
        id: b.id, targets: [...b.system.destinations].map(uuid => {
          const target = fromUuidSync(uuid, { relative: b });
          return target?.documentName === "Region" && target.parent === scene ? target.id : null;
        }),
      }))),
    };
  }, id);

  const compare = (native, expected) => {
    const { source } = native;
    assert.equal(native.invalid, 0, "no document Foundry rejected");
    assert.equal(native.tokens, 0, "no token");
    assert.deepEqual([source.width, source.height, source.grid.size, source.grid.distance], [width, height, size, scale.distance]);
    assert.equal(source.environment.darknessLevel, carte.environment.darkness);
    assert.equal(source.environment.globalLight.enabled, carte.environment.globalLight);
    const { min, max } = source.environment.globalLight.darkness;
    assert.deepEqual([min, max], darknessRange(expected.environment.globalLight.darkness), "global light darkness");
    assert.equal(source.initialLevel, expected.initialLevel);
    if (carte.start) {
      const at = (cell, axis) => Math.round(shift[axis] + (cell + carte.grid.paddingCells) * size);
      assert.deepEqual([source.initial.x, source.initial.y, source.initial.scale], [at(carte.start.x, "x"), at(carte.start.y, "y"), 1]);
    }
    const byId = list => new Map(list.map(d => [d._id, d]));
    for (const name of ["levels", "walls", "lights", "regions", "tiles"]) {
      assert.equal(source[name].length, expected[name]?.length ?? 0, name);
      const found = byId(source[name]);
      for (const want of expected[name] ?? []) {
        const got = found.get(want._id);
        assert(got, `${name} ${want._id}`);
        if (name === "levels") {
          assert.deepEqual([got.elevation.bottom, got.elevation.top], [want.elevation.bottom, want.elevation.top]);
          assert.deepEqual([...got.visibility.levels].sort(), [...want.visibility.levels].sort(), "what the level sees");
        }
        if (name === "tiles") for (const key of ["x", "y", "width", "height", "elevation", "levels", "locked"]) assert.deepEqual(got[key], want[key], `tile ${key}`);
        if (name === "walls") {
          for (const key of ["c", "levels", "door", "ds", "dir", "move", "sight", "light", "sound"]) assert.deepEqual(got[key], want[key], `wall ${key}`);
          assert.deepEqual(got.threshold, want.threshold, "wall threshold");
        }
        if (name === "lights") {
          for (const key of ["x", "y", "elevation", "levels", "rotation", "walls", "vision", "hidden"]) assert.deepEqual(got[key], want[key], `light ${key}`);
          for (const key of ["dim", "bright", "alpha", "angle"]) assert(Math.abs(got.config[key] - want.config[key]) < 0.0051, `light ${key}`);
          assert.equal(String(got.config.color).toLowerCase(), want.config.color.toLowerCase());
          assert.deepEqual([got.config.darkness.min, got.config.darkness.max], darknessRange(want.config.darkness), "light darkness");
        }
        if (name === "regions") {
          assert.deepEqual([...got.levels].sort(), [...want.levels].sort());
          assert.deepEqual(got.behaviors.map(b => b.type), want.behaviors.map(b => b.type));
          assert.deepEqual([got.elevation.bottom, got.elevation.top], [want.elevation.bottom, want.elevation.top], `elevation of ${want.name}`);
          assert.equal(got.shapes.length, want.shapes.length, `shapes of ${want.name}`);
          for (const [i, expectedShape] of want.shapes.entries()) {
            // Only what was asked for, to the pixel: Foundry adds its own fields to a shape.
            for (const [key, value] of Object.entries(expectedShape)) {
              const kept = got.shapes[i][key], at = `${want.name} shape ${i} ${key}`;
              if (typeof value === "number") assert(Math.abs(kept - value) < 0.51, at);
              else if (key === "points") assert(kept.length === value.length && value.every((v, n) => Math.abs(kept[n] - v) < 0.51), at);
              else assert.equal(kept, value, at);
            }
          }
          for (const behavior of want.behaviors.filter(b => b.type === "teleportToken")) {
            const kept = got.behaviors.find(b => b._id === behavior._id).system;
            for (const key of ["placement", "snap", "choice", "revealed"]) assert.equal(kept[key], behavior.system[key], key);
          }
        }
      }
    }
    for (const behavior of expected.regions.flatMap(r => r.behaviors).filter(b => b.type === "teleportToken")) {
      const native_ = native.destinations.find(d => d.id === behavior._id);
      assert.deepEqual([...native_.targets].sort(), behavior.system.destinations.map(uuid => uuid.slice(2)).sort(), "every destination, in this Scene");
    }
  };

  let sceneId, expected, evidence;
  await attempt("v2: one Scene holds every level, wall, light, Region and setting, and keeps them after a reload", async () => {
    sceneId = await runImport();
    assert(sceneId, "no failure shown");
    expected = expectedFor(sceneId);
    evidence = await read(sceneId);
    compare(evidence, expected);
    await panel.screenshot({ path: join(reportDir, "done.png") });
    await page.reload();
    await page.waitForFunction(() => globalThis.game?.ready);
    compare(await read(sceneId), expected);
    note({ sceneId, levels: expected.levels.length, walls: expected.walls.length, lights: expected.lights.length, regions: expected.regions.length });
  }, true);
  // Every other case needs that Scene.
  if (!sceneId) return failures;

  /** Where a seat's canvas is: the level it shows and the middle of its view. */
  const viewed = seat => seat.evaluate(() => ({ scene: canvas.scene?.id, level: canvas.level?.id, x: Math.round(canvas.stage.pivot.x),
    y: Math.round(canvas.stage.pivot.y), scale: Math.round(canvas.stage.scale.x * 100) / 100 }));
  const opensAtStart = view => {
    note({ start: carte.start, initialLevel: expected.initialLevel, initial: expected.initial ?? null, view });
    assert.equal(view.scene, sceneId, "the scene is shown");
    assert.equal(view.level, expected.initialLevel, "on the initial level");
    if (expected.initial) assert(Math.abs(view.x - expected.initial.x) <= size && Math.abs(view.y - expected.initial.y) <= size,
      `the view is centred on the start within a cell: ${view.x},${view.y} for ${expected.initial.x},${expected.initial.y}`);
  };
  const startless = () => {
    if (canvas && carte.start) return false;
    report.cases.at(-1).note = canvas ? "the map has no start" : "needs --canvas";
    return true;
  };
  await attempt("v2: start, the GM's first view of the scene opens where the start is", async () => {
    if (startless()) return "skipped";
    // Foundry may have shown it already after the reload: scene.view() then changes nothing and the view is judged as it is.
    const shownOnLoad = await inPage(page, async id => {
      const scene = game.scenes.get(id), shown = canvas.scene?.id === id;
      await scene.view();
      return shown;
    }, sceneId);
    await page.waitForFunction(() => canvas.ready && !canvas.loading);
    await page.waitForTimeout(1500);
    opensAtStart(await viewed(page));
    Object.assign(report.cases.at(-1).native, { shownOnLoad });
  });

  await attempt("v2: a second import of the same ZIP makes an independent Scene", async () => {
    await chooseAgain();
    const second = await runImport();
    assert(second && second !== sceneId);
    const again = expectedFor(second);
    compare(await read(second), again);
    const ids = data => [...data.levels, ...data.walls, ...data.lights, ...data.regions].map(d => d._id);
    assert(ids(again).every(id => !ids(expected).includes(id)), "no shared document id");
    compare(await read(sceneId), expected);
  });

  await attempt("v2: a destination lost at creation is repaired with the whole set", async () => {
    const several = expected.regions.flatMap(r => r.behaviors).find(b => b.system.destinations?.length >= 2);
    if (!several) { report.cases.at(-1).note = "the map has no transition with several destinations"; return "skipped"; }
    await chooseAgain();
    await page.evaluate(() => {
      globalThis.jdrBroken = null;
      globalThis.jdrBreak = Hooks.once("preCreateScene", scene => {
        const behavior = scene.regions.contents.flatMap(r => r.behaviors.contents).find(b => (b.system.destinations?.size ?? 0) >= 2);
        const list = [...behavior.system.destinations];
        list[1] = "..MissingRegion000";
        behavior.updateSource({ "system.destinations": list });
        globalThis.jdrBroken = behavior.id;
      });
    });
    let repaired;
    try { repaired = await runImport(); } finally { await page.evaluate(() => Hooks.off("preCreateScene", globalThis.jdrBreak)); }
    assert(repaired, "repaired, not reported");
    assert(await page.evaluate(() => Boolean(globalThis.jdrBroken)), "the destination was broken first");
    compare(await read(repaired), expectedFor(repaired));
  });

  await attempt("v2: a transition that cannot be repaired fails the import and leaves no Scene", async () => {
    if (!expected.regions.some(r => r.behaviors.some(b => b.type === "teleportToken"))) return "skipped";
    await chooseAgain();
    const before = await page.evaluate(() => {
      globalThis.jdrBreak = Hooks.once("preCreateScene", scene => {
        const behavior = scene.regions.contents.flatMap(r => r.behaviors.contents).find(b => b.type === "teleportToken");
        behavior.updateSource({ "system.destinations": ["..MissingRegion000"] });
      });
      globalThis.jdrRefuse = Hooks.on("preUpdateRegionBehavior", () => false);
      return game.scenes.size;
    });
    try {
      assert.equal(await runImport(), null, "the window reports the failure");
      await panel.screenshot({ path: join(reportDir, "incomplete.png") });
      assert.equal(await page.evaluate(() => game.scenes.size), before);
    } finally {
      await page.evaluate(() => { Hooks.off("preCreateScene", globalThis.jdrBreak); Hooks.off("preUpdateRegionBehavior", globalThis.jdrRefuse); });
    }
  });

  await attempt("v2: interrupted import, the page reloaded during the uploads leaves no Scene and the ZIP imports again", async () => {
    await chooseAgain();
    const files = () => page.evaluate(async folder => (await foundry.applications.apps.FilePicker.implementation.browse("data", folder))
      .files.map(file => decodeURIComponent(file.split("/").pop())).sort(), uploadFolder);
    const scenes = () => page.evaluate(() => game.scenes.contents.map(scene => scene.id).sort());
    const before = { files: await files(), scenes: await scenes() };
    let requests = 0, held;
    const hung = new Promise(done => { held = done; });
    // Every upload but the last goes through: the last is never answered.
    await page.route("**/upload", route => ++requests < carte.levels.length ? route.continue() : held());
    try {
      await panel.locator('[data-action="import"]').click();
      await Promise.race([hung, page.waitForTimeout(60000).then(() => { throw new Error("no upload was seen"); })]);
      await page.waitForTimeout(1500);
      await page.reload();
    } finally {
      await page.unroute("**/upload");
    }
    await page.waitForFunction(() => globalThis.game?.ready && game.modules.get("jdr-ninja")?.api?.openMapImport, null, { timeout: 120000 });
    const left = (await files()).filter(file => !before.files.includes(file));
    note({ uploadsAsked: requests, filesLeft: left, newScenes: (await scenes()).filter(id => !before.scenes.includes(id)) });
    assert.deepEqual(await scenes(), before.scenes, "no Scene, whole or in part");
    await chooseAgain();
    const again = await runImport();
    assert(again, "the same ZIP imports again");
    compare(await read(again), expectedFor(again));
  });

  /**
   * Reloads the GM's page at a moment of the Scene's creation, set by `arm` in the page, then records what is left. A Scene
   * that stays must be whole, since nothing names it as incomplete; the same ZIP must import again.
   */
  const reloadAt = async arm => {
    await chooseAgain();
    const state = () => page.evaluate(async folder => ({
      files: (await foundry.applications.apps.FilePicker.implementation.browse("data", folder)).files
        .map(file => decodeURIComponent(file.split("/").pop())).sort(),
      scenes: game.scenes.contents.map(scene => ({ id: scene.id, name: scene.name })), folders: game.folders.size }), uploadFolder);
    const before = await state();
    await page.evaluate(arm);
    const reloaded = page.waitForEvent("load", { timeout: 300000 });
    await panel.locator('[data-action="import"]').click();
    await reloaded;
    await page.waitForFunction(() => globalThis.game?.ready && game.modules.get("jdr-ninja")?.api?.openMapImport, null, { timeout: 120000 });
    // The server may still be writing the Scene when the page is back.
    await page.waitForTimeout(8000);
    const after = await state();
    const left = { scenes: after.scenes.filter(scene => !before.scenes.some(old => old.id === scene.id)),
      files: after.files.filter(file => !before.files.includes(file)), folders: after.folders - before.folders };
    note({ folder: uploadFolder, left });
    assert(left.scenes.length <= 1, "one Scene at most");
    for (const { id } of left.scenes) compare(await read(id), expectedFor(id));
    await chooseAgain();
    const again = await runImport();
    assert(again && !left.scenes.some(scene => scene.id === again), "the same ZIP imports again");
    compare(await read(again), expectedFor(again));
    note({ folder: uploadFolder, left, importedAgain: again });
  };
  await attempt("v2: interrupted import, the page reloaded while the Scene is being created, the request just sent", () => reloadAt(() => {
    const emit = game.socket.emit;
    game.socket.emit = function(event, request, ...rest) {
      const result = emit.call(this, event, request, ...rest);
      if (event === "modifyDocument" && request?.type === "Scene" && request.action === "create") location.reload();
      return result;
    };
  }));
  await attempt("v2: interrupted import, the page reloaded while the Scene is being created, before the window checks it", () => reloadAt(() => {
    Hooks.once("createScene", () => location.reload());
  }));

  await inPage(page, async id => { await game.scenes.get(id).activate(); }, sceneId);
  player = await joinSeat();
  const playerFailures = [];
  player.on("pageerror", error => playerFailures.push(error.message));
  if (canvas) for (const seat of [page, player]) await trackDraws(seat);
  const account = await ensurePlayer();
  const playerErrors = [];
  player.on("console", message => { if (message.type() === "error") playerErrors.push(message.text().slice(0, 500)); });

  await attempt("v2: start, a player joining the scene for the first time sees it where the start is", async () => {
    if (startless()) return "skipped";
    await player.waitForFunction(sceneId => canvas.ready && !canvas.loading && canvas.scene?.id === sceneId, sceneId);
    await player.waitForTimeout(1500);
    opensAtStart(await viewed(player));
  });

  await attempt("v2: a player opens and closes a door, its restrictions stay, a locked door stays shut", async () => {
    const doors = expected.walls.filter(wall => wall.door);
    if (!doors.length) return "skipped";
    const first = playerErrors.length, refusals = [];
    for (const door of doors) {
      // A locked door is tried on purpose, twice: the server refuses each attempt and logs it (BaseWall.#canUpdate lets
      // a player change only the state of a door that is not locked). These are the only errors expected.
      const refusal = `User ${account.user} lacks permission to update Wall [${door._id}] in parent Scene [${sceneId}]`;
      const expectedErrors = door.ds === 2 ? [refusal, refusal] : [];
      refusals.push(...expectedErrors);
      report.expectedServerErrors.push(...expectedErrors);
      const outcome = await inPage(player, async ({ sceneId, id }) => {
        const wall = game.scenes.get(sceneId).walls.get(id);
        const rules = () => JSON.stringify([wall.move, wall.sight, wall.light, wall.sound, wall.toObject().threshold]);
        const start = wall.ds, before = rules(), states = [], errors = [];
        for (const ds of start === 1 ? [0, 1] : [1, 0]) {
          try { await wall.update({ ds }); } catch (error) { errors.push(error.message); }
          states.push(wall.ds);
        }
        return { start, states, errors, same: rules() === before };
      }, { sceneId, id: door._id });
      assert.equal(outcome.same, true, "restrictions are untouched by the state");
      // Only an ordinary or secret door that is not locked changes for a player.
      assert.deepEqual(outcome.states, door.ds === 2 ? [2, 2] : door.ds === 1 ? [0, 1] : [1, 0]);
      assert.equal(outcome.errors.length, expectedErrors.length, `errors: ${outcome.errors.join(" / ")}`);
      assert(outcome.errors.every(message => message.includes(refusal)), `errors: ${outcome.errors.join(" / ")}`);
      await inPage(page, async ({ sceneId, id, ds }) => { await game.scenes.get(sceneId).walls.get(id).update({ ds }); }, { sceneId, id: door._id, ds: door.ds });
    }
    await player.waitForTimeout(1000);
    const unexpected = playerErrors.slice(first).filter(text => !refusals.some(refusal => text.includes(refusal)));
    assert.deepEqual(unexpected, [], "no other error on the player's seat");
  });

  /**
   * Places a token of the player's on a free cell beside a trigger Region, then walks it in. `size` is its width and
   * height in grid spaces.
   */
  const place = async (regionId, levelId, tokenSize = 1) => {
    // Nothing left of the case before: no open prompt, and the player looking at the floor the walk starts on.
    await inPage(player, async () => {
      for (const app of [...foundry.applications.instances.values()]) if (app.id.startsWith("dialog-")) await app.close();
    });
    await calmSeats();
    if (canvas) await viewLevel(player, sceneId, levelId);
    await player.waitForTimeout(500);
    const setup = await inPage(page, async ({ sceneId, regionId, levelId, actorId, tokenSize }) => {
      const scene = game.scenes.get(sceneId), region = scene.regions.get(regionId), level = scene.levels.get(levelId);
      await scene.deleteEmbeddedDocuments("Token", scene.tokens.map(t => t.id));
      const size = scene.grid.size, elevation = level.elevation.base, triggers = scene.regions.filter(r =>
        r.behaviors.some(b => !["modifyMovementCost", "defineSurface"].includes(b.type)) && r._source.levels.includes(levelId));
      const reach = tokenSize * size;
      // Whether a token whose top-left corner is there has its centre in the Region.
      const inside = (r, x, y) => r.testPoint({ x: x + reach / 2, y: y + reach / 2, elevation });
      const { bounds } = region;
      let target, start;
      for (let x = Math.floor(bounds.left / size) * size; x < bounds.right && !start; x += size) {
        for (let y = Math.floor(bounds.top / size) * size; y < bounds.bottom && !start; y += size) {
          if (!region.testPoint({ x: x + size / 2, y: y + size / 2, elevation })) continue;
          // Centred on that cell, whatever its size.
          const tx = x - (reach - size) / 2, ty = y - (reach - size) / 2;
          start = [[tx - reach, ty], [tx + reach, ty], [tx, ty - reach], [tx, ty + reach]].find(([sx, sy]) => !triggers.some(r => inside(r, sx, sy)));
          if (start) target = [tx, ty];
        }
      }
      if (!start) return null;
      const [token] = await scene.createEmbeddedDocuments("Token", [{ name: "Map acceptance hero", actorId, actorLink: true,
        x: start[0], y: start[1], level: levelId, elevation, width: tokenSize, height: tokenSize }]);
      return { tokenId: token.id, target };
    }, { sceneId, regionId, levelId, actorId: account.actorId, tokenSize });
    if (!setup) return null;
    await player.waitForFunction(({ sceneId, tokenId }) => game.scenes.get(sceneId)?.tokens.get(tokenId), { sceneId, tokenId: setup.tokenId });
    return setup;
  };
  const walkIn = async (regionId, levelId, tokenSize) => {
    const setup = await place(regionId, levelId, tokenSize);
    if (setup) await startMove(player, { sceneId, ...setup });
    return setup;
  };
  const position = tokenId => player.evaluate(({ sceneId, tokenId }) => {
    const source = game.scenes.get(sceneId).tokens.get(tokenId)._source;
    return { level: source.level, elevation: source.elevation, x: source.x, y: source.y, width: source.width };
  }, { sceneId, tokenId });
  const arrivedIn = (tokenId, regionId) => player.waitForFunction(({ sceneId, tokenId, regionId }) => {
    const scene = game.scenes.get(sceneId), token = scene.tokens.get(tokenId), region = scene.regions.get(regionId);
    const half = token._source.width * scene.grid.size / 2;
    return token._source.level === region._source.levels[0]
      && region.testPoint({ x: token._source.x + half, y: token._source.y + half, elevation: token._source.elevation });
  }, { sceneId, tokenId, regionId }, { timeout: 30000 });
  const prompt = () => player.locator('dialog[id^="dialog-"]');
  const floor = id => expected.levels.find(level => level._id === id);
  const atBase = (where, what) => assert.equal(where.elevation, floor(where.level).elevation.bottom, `${what} arrives at the base of its floor`);
  const walk = async (regionId, levelId, tokenSize) => {
    const setup = await walkIn(regionId, levelId, tokenSize);
    assert(setup, "a free cell beside the trigger");
    return setup;
  };

  /**
   * Refuses the prompt. TeleportTokenRegionBehaviorType.#onTokenMoveIn (teleport-token.mjs) then calls
   * token.resumeMovement, and TokenDocument#continueMovement (token.mjs) walks the pending waypoints: the walk ends at the
   * point it asked for, on its own floor, and entering the trigger again asks nothing.
   */
  const refuses = async (region, landingIds) => {
    const levelId = region.levels[0];
    const setup = await walk(region._id, levelId);
    await prompt().waitFor({ state: "visible" });
    const atPrompt = await position(setup.tokenId);
    await prompt().locator('button[data-action="no"]').click();
    await player.waitForFunction(({ sceneId, tokenId, target }) => {
      const token = game.scenes.get(sceneId).tokens.get(tokenId);
      return globalThis.jdrMove.error || (token._source.x === target[0] && token._source.y === target[1]
        && !token.movement.pending.waypoints.length && ["completed", "stopped"].includes(token.movement.state)
        && ![...foundry.applications.instances.keys()].some(id => id.startsWith("dialog-")));
    }, { sceneId, ...setup }, { timeout: 30000 });
    assert.equal(await moveError(player), null, "the walk raised no error");
    await player.waitForTimeout(2000);
    const end = await position(setup.tokenId);
    note({ atPrompt, end });
    assert.deepEqual(end, { level: levelId, elevation: floor(levelId).elevation.bottom, x: setup.target[0], y: setup.target[1], width: 1 },
      "the walk ends exactly where it was asked to");
    assert.equal(await prompt().count(), 0, "no second prompt");
    const stands = await player.evaluate(({ sceneId, tokenId, ids }) => {
      const scene = game.scenes.get(sceneId), source = scene.tokens.get(tokenId)._source, half = source.width * scene.grid.size / 2;
      return ids.map(id => scene.regions.get(id).testPoint({ x: source.x + half, y: source.y + half, elevation: source.elevation }));
    }, { sceneId, tokenId: setup.tokenId, ids: [region._id, ...landingIds] });
    assert.deepEqual(stands, [true, ...landingIds.map(() => false)], "inside the trigger, outside every landing");
  };

  for (const region of expected.regions) {
    for (const behavior of region.behaviors) {
      if (behavior.type === "changeLevel") {
        for (const levelId of region.levels) {
          await attempt(`v2: ${region.name} from ${floor(levelId).name} changes floor`, async () => {
            const setup = await walk(region._id, levelId);
            await prompt().waitFor({ state: "visible" });
            const destination = region.levels.find(id => id !== levelId);
            if (region.levels.length > 2) await prompt().locator('select[name="level"]').selectOption(destination);
            await prompt().locator('button[data-action="yes"]').click();
            await player.waitForFunction(({ sceneId, tokenId, level }) => game.scenes.get(sceneId).tokens.get(tokenId)._source.level === level,
              { sceneId, tokenId: setup.tokenId, level: destination });
            const landed = await position(setup.tokenId);
            note(landed);
            atBase(landed, region.name);
          });
        }
      }
      if (behavior.type !== "teleportToken") continue;
      const targets = behavior.system.destinations.map(uuid => uuid.slice(2));
      if (behavior.system.choice) {
        await attempt(`v2: ${region.name} refused, the walk ends where it was asked`, () => refuses(region, targets));
      }
      for (const target of targets) {
        const arrival = expected.regions.find(r => r._id === target).name;
        await attempt(`v2: ${region.name} to ${arrival} arrives, with no return loop`, async () => {
          const setup = await walk(region._id, region.levels[0]);
          if (behavior.system.choice) {
            await prompt().waitFor({ state: "visible" });
            if (targets.length > 1) await prompt().locator('select[name="destination"]').selectOption(`Scene.${sceneId}.Region.${target}`);
            await prompt().locator('button[data-action="yes"]').click();
          }
          await arrivedIn(setup.tokenId, target);
          const landed = await position(setup.tokenId);
          note(landed);
          await player.waitForTimeout(2000);
          assert.deepEqual(await position(setup.tokenId), landed, "no return loop");
          assert.equal(await prompt().count(), 0, "no prompt on arrival");
          atBase(landed, region.name);
        });
      }
      await attempt(`v2: ${region.name} with a large token`, async () => {
        const large = await walkIn(region._id, region.levels[0], 2);
        if (!large) { report.cases.at(-1).note = "no free place for a large token"; return "skipped"; }
        // A large token may not enter a one-cell trigger: what happened is recorded, only its elevation is judged.
        if (behavior.system.choice && await prompt().waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false)) {
          await prompt().locator('button[data-action="yes"]').click();
        }
        await player.waitForTimeout(3000);
        const where = await position(large.tokenId);
        note(where);
        atBase(where, region.name);
      });
    }
  }

  /* --------------------------- passages, one by one ------------------------- */
  const passages = expected.regions.flatMap(region => region.behaviors.filter(b => b.type === "teleportToken" || b.type === "changeLevel")
    .map(behavior => ({ region, behavior, targets: behavior.type === "teleportToken" ? behavior.system.destinations.map(uuid => uuid.slice(2)) : [] })));
  const regionById = id => expected.regions.find(region => region._id === id);
  const leavesFloor = ({ region, behavior, targets }) => behavior.type === "changeLevel"
    || targets.some(id => regionById(id).levels[0] !== region.levels[0]);
  const main = passages.find(p => p.behavior.type === "teleportToken" && leavesFloor(p)) ?? passages.find(leavesFloor) ?? passages[0];
  const noPassage = () => { if (main) return false; report.cases.at(-1).note = "the map has no passage"; return true; };

  /** Answers the prompt of a passage a token has walked into and waits for its arrival. Returns where it stands. */
  const arrive = async (tokenId, { region, behavior, targets }, from) => {
    if (behavior.type === "changeLevel") {
      const to = region.levels.find(id => id !== from);
      await prompt().waitFor({ state: "visible" });
      if (region.levels.length > 2) await prompt().locator('select[name="level"]').selectOption(to);
      await prompt().locator('button[data-action="yes"]').click();
      await player.waitForFunction(({ sceneId, tokenId, to }) => game.scenes.get(sceneId).tokens.get(tokenId)._source.level === to,
        { sceneId, tokenId, to });
    } else {
      let wanted = targets;
      if (behavior.system.choice) {
        await prompt().waitFor({ state: "visible" });
        if (targets.length > 1) await prompt().locator('select[name="destination"]').selectOption(`Scene.${sceneId}.Region.${targets[0]}`);
        await prompt().locator('button[data-action="yes"]').click();
        wanted = [targets[0]];
      }
      await player.waitForFunction(({ sceneId, tokenId, wanted }) => {
        const scene = game.scenes.get(sceneId), token = scene.tokens.get(tokenId), half = token._source.width * scene.grid.size / 2;
        return wanted.some(id => {
          const target = scene.regions.get(id);
          return token._source.level === target._source.levels[0]
            && target.testPoint({ x: token._source.x + half, y: token._source.y + half, elevation: token._source.elevation });
        });
      }, { sceneId, tokenId, wanted }, { timeout: 30000 });
    }
    await player.waitForTimeout(1500);
    await followedToken(tokenId);
    return position(tokenId);
  };
  const followedToken = async tokenId => {
    if (canvas) await calm(player, { sceneId, tokenId });
    await calmSeats();
  };
  /** The passage a token stands in, that would take it back: none for a one-way one. */
  const passageAt = async tokenId => {
    const id = await player.evaluate(({ sceneId, tokenId, ids }) => {
      const scene = game.scenes.get(sceneId), source = scene.tokens.get(tokenId)._source, half = source.width * scene.grid.size / 2;
      return ids.find(id => scene.regions.get(id)._source.levels.includes(source.level)
        && scene.regions.get(id).testPoint({ x: source.x + half, y: source.y + half, elevation: source.elevation })) ?? null;
    }, { sceneId, tokenId, ids: passages.map(p => p.region._id) });
    return passages.find(p => p.region._id === id) ?? null;
  };
  /** Steps out of the passage a token stands in and back into it, and takes it. Null when there is none. */
  const takeBack = async tokenId => {
    const passage = await passageAt(tokenId);
    if (!passage) return null;
    const from = await position(tokenId);
    const aside = await player.evaluate(({ sceneId, tokenId, ids }) => {
      const scene = game.scenes.get(sceneId), source = scene.tokens.get(tokenId)._source, step = scene.grid.size;
      const out = (x, y) => !ids.some(id => scene.regions.get(id)._source.levels.includes(source.level)
        && scene.regions.get(id).testPoint({ x: x + step / 2, y: y + step / 2, elevation: source.elevation }));
      for (const far of [1, 2, 3]) {
        const found = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [source.x + dx * far * step, source.y + dy * far * step])
          .find(([x, y]) => out(x, y));
        if (found) return found;
      }
      return null;
    }, { sceneId, tokenId, ids: passages.map(p => p.region._id) });
    if (!aside) return null;
    await inPage(player, async ({ sceneId, tokenId, x, y }) => {
      await game.scenes.get(sceneId).tokens.get(tokenId).move({ x, y, action: "walk" }, { constrainOptions: { ignoreWalls: true, ignoreCost: true }, animate: false });
    }, { sceneId, tokenId, x: aside[0], y: aside[1] });
    await player.waitForTimeout(500);
    await startMove(player, { sceneId, tokenId, target: [from.x, from.y] });
    return arrive(tokenId, passage, from.level);
  };
  /** A second token, on a cell of that level that holds no trigger, two cells or more from `away`. */
  const bystander = async (levelId, actorId, name, away) => {
    const data = floorsData().find(f => f.level._id === levelId);
    const cells = [...data.indoors].map(key => key.split(",").map(Number)).map(([x, y]) => places.rectOf({ x, y }))
      .filter(cell => Math.hypot(cell.x - away[0], cell.y - away[1]) >= 2 * size);
    return inPage(page, async ({ sceneId, levelId, actorId, name, cells }) => {
      const scene = game.scenes.get(sceneId), elevation = scene.levels.get(levelId).elevation.base;
      const cell = cells.find(({ x, y, width }) => !scene.regions.some(r => r._source.levels.includes(levelId)
        && r.testPoint({ x: x + width / 2, y: y + width / 2, elevation })));
      if (!cell) return null;
      const [token] = await scene.createEmbeddedDocuments("Token", [{ name, actorId, actorLink: true, x: cell.x, y: cell.y, level: levelId, elevation }]);
      return token.id;
    }, { sceneId, levelId, actorId, name, cells });
  };
  let secondActor;
  const otherActor = () => secondActor ??= inPage(page, async userName => {
    const user = game.users.getName(userName);
    return (await Actor.create({ name: "Map acceptance companion", type: "character", ownership: { default: 0, [user.id]: 3 } })).id;
  }, account.user);
  const removeTokens = ids => inPage(page, async ({ sceneId, ids }) => {
    const scene = game.scenes.get(sceneId);
    await scene.deleteEmbeddedDocuments("Token", ids.filter(id => scene.tokens.get(id)));
  }, { sceneId, ids });

  await attempt("v2: combat, a token takes a passage on its turn and on another's", async () => {
    if (noPassage()) return "skipped";
    const levelId = main.region.levels[0];
    const setup = await place(main.region._id, levelId);
    assert(setup, "a free cell beside the trigger");
    const other = await bystander(levelId, await otherActor(), "Map acceptance companion", setup.target);
    assert(other, "a cell for the second combatant");
    const combatId = await inPage(page, async ({ sceneId, ids }) => {
      const combat = await Combat.create({ scene: sceneId, active: true });
      const made = await combat.createEmbeddedDocuments("Combatant", ids.map(tokenId => ({ tokenId, sceneId,
        actorId: game.scenes.get(sceneId).tokens.get(tokenId).actorId })));
      await combat.setInitiative(made[0].id, 20);
      await combat.setInitiative(made[1].id, 10);
      await combat.startCombat();
      return combat.id;
    }, { sceneId, ids: [setup.tokenId, other] });
    const state = () => page.evaluate(({ combatId, tokenId }) => {
      const combat = game.combats.get(combatId), mine = combat.combatants.find(c => c.tokenId === tokenId);
      return { combatants: combat.combatants.size, mine: mine?.token?.id ?? null, current: combat.combatant?.tokenId ?? null,
        round: combat.round, turn: combat.turn, invalid: combat.combatants.invalidDocumentIds.size };
    }, { combatId, tokenId: setup.tokenId });
    try {
      const results = { token: setup.tokenId, started: await state() };
      assert.equal(results.started.current, setup.tokenId, "the token's turn");
      await startMove(player, { sceneId, ...setup });
      results.landed = await arrive(setup.tokenId, main, levelId);
      results.after = await state();
      note(results);
      assert.deepEqual([results.after.mine, results.after.current, results.after.invalid, results.after.combatants],
        [setup.tokenId, setup.tokenId, 0, 2], "still in the combat, at its turn, its combatant valid");
      await inPage(page, async id => { await game.combats.get(id).nextTurn(); }, combatId);
      results.otherTurn = await state();
      results.back = await takeBack(setup.tokenId) ?? "no passage leads back from the arrival";
      results.end = await state();
      note(results);
      assert.equal(await moveError(player), null, "no error on the other combatant's turn");
      assert.equal(results.end.mine, setup.tokenId, "the token and its combatant are not lost");
    } finally {
      await inPage(page, async id => { await game.combats.get(id)?.delete(); }, combatId);
      await removeTokens([other]);
    }
  });

  await attempt("v2: split party, one of two tokens takes a passage and comes back, the other stays", async () => {
    if (noPassage()) return "skipped";
    const levelId = main.region.levels[0];
    const setup = await place(main.region._id, levelId);
    assert(setup, "a free cell beside the trigger");
    const other = await bystander(levelId, await otherActor(), "Map acceptance companion", setup.target);
    assert(other, "a cell for the second token");
    try {
      await player.waitForFunction(({ sceneId, other }) => game.scenes.get(sceneId).tokens.get(other), { sceneId, other });
      const stayed = await position(other);
      await startMove(player, { sceneId, ...setup });
      const results = { from: levelId, stayed, landed: await arrive(setup.tokenId, main, levelId) };
      note(results);
      assert.deepEqual(await position(other), stayed, "the other token did not move");
      if (canvas) {
        results.views = [];
        for (const [id, level] of [[other, stayed.level], [setup.tokenId, results.landed.level]]) {
          await viewLevel(player, sceneId, level, [id]);
          results.views.push(await player.evaluate(() => canvas.level.id));
        }
        note(results);
        assert.deepEqual(results.views, [stayed.level, results.landed.level], "the player views the floor of each");
      }
      results.back = await takeBack(setup.tokenId) ?? "no passage leads back from the arrival";
      note(results);
      if (typeof results.back === "object") {
        assert.equal(results.back.level, levelId, "back on the first floor");
        assert.deepEqual(await position(other), stayed, "the other token still did not move");
      }
    } finally {
      await removeTokens([other]);
    }
  });

  await attempt("v2: permissions, a player changes no wall, light, Region or scene, and takes a passage", async () => {
    const snapshot = () => page.evaluate(sceneId => {
      const source = game.scenes.get(sceneId).toObject();
      delete source.tokens;
      delete source._stats;
      return JSON.stringify(source, (key, value) => key === "_stats" ? undefined : value);
    }, sceneId);
    const before = await snapshot();
    const tries = await inPage(player, async sceneId => {
      const scene = game.scenes.get(sceneId), wall = scene.walls.contents[0], light = scene.lights.contents[0], region = scene.regions.contents[0];
      const attempts = {
        "wall update": wall && (() => wall.update({ move: wall.move ? 0 : 20 })),
        "wall delete": wall && (() => wall.delete()),
        "light create": () => scene.createEmbeddedDocuments("AmbientLight", [{ x: 0, y: 0, config: { dim: 5 } }]),
        "light update": light && (() => light.update({ hidden: !light.hidden })),
        "region update": region && (() => region.update({ name: "changed" })),
        "region delete": region && (() => region.delete()),
        "scene update": () => scene.update({ "environment.darknessLevel": scene.environment.darknessLevel > 0.5 ? 0 : 1 }),
        "scene delete": () => scene.delete(),
      };
      const results = {};
      for (const [name, attempt] of Object.entries(attempts)) {
        if (!attempt) continue;
        try { results[name] = (await attempt()) === undefined ? "nothing done" : "no error"; }
        catch (error) { results[name] = error.message.split("\n")[0]; }
      }
      return results;
    }, sceneId);
    // The server logs each refusal: these lines are expected, though a client may refuse before asking.
    (report.toleratedServerErrors ??= []).push(...Object.values(tries));
    await player.waitForTimeout(1000);
    note({ tries });
    assert.equal(await snapshot(), before, "the persisted scene is unchanged");
    if (!main) return;
    const setup = await walk(main.region._id, main.region.levels[0]);
    note({ tries, passage: await arrive(setup.tokenId, main, main.region.levels[0]) });
  });

  /** Walks into a passage, answers yes to a prompt if one comes, and reads where the token is some seconds later. */
  const tryPassage = async ({ region, behavior }) => {
    const setup = await walk(region._id, region.levels[0]);
    const prompted = await prompt().first().waitFor({ state: "visible", timeout: 6000 }).then(() => true, () => false);
    if (prompted) await prompt().locator('button[data-action="yes"]').click();
    await player.waitForTimeout(4000);
    await followedToken(setup.tokenId);
    const end = await position(setup.tokenId);
    return { type: behavior.type, prompted, from: region.levels[0], end,
      invalid: await page.evaluate(sceneId => game.scenes.get(sceneId).tokens.invalidDocumentIds.size, sceneId) };
  };

  await attempt("v2: host removed, a passage whose door wall the GM deleted works or does nothing", async () => {
    const pair = await page.evaluate(({ sceneId, ids }) => {
      const scene = game.scenes.get(sceneId), margin = scene.grid.size * 0.6;
      for (const id of ids) {
        const region = scene.regions.get(id), { left, right, top, bottom } = region.bounds;
        const wall = scene.walls.find(w => w.door && w._source.levels[0] === region._source.levels[0]
          && (w.c[0] + w.c[2]) / 2 >= left - margin && (w.c[0] + w.c[2]) / 2 <= right + margin
          && (w.c[1] + w.c[3]) / 2 >= top - margin && (w.c[1] + w.c[3]) / 2 <= bottom + margin);
        if (wall) return { regionId: id, wall: wall.toObject() };
      }
      return null;
    }, { sceneId, ids: passages.map(p => p.region._id) });
    if (!pair) { report.cases.at(-1).note = "no passage stands on a door wall"; return "skipped"; }
    const passage = passages.find(p => p.region._id === pair.regionId), first = playerFailures.length;
    await inPage(page, async ({ sceneId, id }) => { await game.scenes.get(sceneId).walls.get(id).delete(); }, { sceneId, id: pair.wall._id });
    try {
      await player.waitForFunction(({ sceneId, id }) => !game.scenes.get(sceneId).walls.get(id), { sceneId, id: pair.wall._id });
      const result = await tryPassage(passage);
      note({ region: passage.region.name, removedWall: pair.wall.c, ...result });
      assert.equal(result.invalid, 0, "the token stays valid");
      assert.deepEqual(playerFailures.slice(first), [], "no error thrown");
    } finally {
      await inPage(page, async ({ sceneId, wall }) => {
        await game.scenes.get(sceneId).createEmbeddedDocuments("Wall", [wall], { keepId: true });
      }, { sceneId, wall: pair.wall });
    }
  });

  await attempt("v2: host removed, a passage whose arrival Region the GM deleted throws no error", async () => {
    const passage = passages.find(p => p.targets.length === 1) ?? passages.find(p => p.targets.length);
    if (!passage) { report.cases.at(-1).note = "the map has no teleport"; return "skipped"; }
    const first = playerFailures.length, logged = playerErrors.length;
    const removed = await inPage(page, async ({ sceneId, id }) => {
      const region = game.scenes.get(sceneId).regions.get(id), source = region.toObject();
      await region.delete();
      return source;
    }, { sceneId, id: passage.targets[0] });
    try {
      await player.waitForFunction(({ sceneId, id }) => !game.scenes.get(sceneId).regions.get(id), { sceneId, id: removed._id });
      const result = await tryPassage(passage);
      note({ region: passage.region.name, removed: removed.name, destinations: passage.targets.length, ...result,
        consoleErrors: playerErrors.slice(logged) });
      assert.equal(result.invalid, 0, "the token stays valid");
      assert.deepEqual(playerFailures.slice(first), [], "no error thrown");
    } finally {
      await inPage(page, async ({ sceneId, region }) => {
        await game.scenes.get(sceneId).createEmbeddedDocuments("Region", [region], { keepId: true, keepEmbeddedIds: true });
      }, { sceneId, region: removed });
    }
  });

  await attempt("v2: host removed, one arrival of a passage with several destinations: the others still work", async () => {
    const several = passages.filter(p => p.behavior.type === "teleportToken" && p.behavior.system.choice && p.targets.length >= 2)
      .sort((a, b) => b.targets.length - a.targets.length)[0];
    if (!several) { report.cases.at(-1).note = "the map has no passage with several destinations"; return "skipped"; }
    const lost = several.targets[0], others = several.targets.slice(1), first = playerFailures.length, logged = playerErrors.length;
    const gmErrors = [];
    const heard = message => { if (message.type() === "error") gmErrors.push(message.text().slice(0, 500)); };
    const thrown = error => gmErrors.push(`uncaught: ${error.message}`);
    page.on("console", heard).on("pageerror", thrown);
    const removed = await inPage(page, async ({ sceneId, id }) => {
      const region = game.scenes.get(sceneId).regions.get(id), source = region.toObject();
      await region.delete();
      return source;
    }, { sceneId, id: lost });
    const results = { passage: several.region.name, removed: removed.name, destinations: several.targets.length };
    try {
      await player.waitForFunction(({ sceneId, id }) => !game.scenes.get(sceneId).regions.get(id), { sceneId, id: lost });
      results.stored = await page.evaluate(({ sceneId, regionId }) => game.scenes.get(sceneId).regions.get(regionId).behaviors.contents
        .flatMap(b => [...b.system.destinations ?? []]), { sceneId, regionId: several.region._id });
      for (const [i, target] of others.entries()) {
        const setup = await walk(several.region._id, several.region.levels[0]);
        await prompt().waitFor({ state: "visible" });
        const options = await prompt().locator('select[name="destination"] option').evaluateAll(list => list.map(o => ({ value: o.value, label: o.textContent.trim() })));
        if (!i) {
          results.prompt = (await prompt().innerText()).trim();
          results.offered = options.map(o => o.label);
          results.lostOffered = options.some(o => o.value.endsWith(`.${lost}`));
          await prompt().screenshot({ path: join(reportDir, "lost-destination-prompt.png") });
          if (results.lostOffered) {
            await prompt().locator('select[name="destination"]').selectOption(`Scene.${sceneId}.Region.${lost}`);
            await prompt().locator('button[data-action="yes"]').click();
            await player.waitForTimeout(4000);
            results.afterLost = { ...await position(setup.tokenId), toasts: await player.locator("#notifications .notification").allInnerTexts() };
            await player.screenshot({ path: join(reportDir, "lost-destination-chosen.png") });
            note(results);
            continue;
          }
        }
        if (options.length) await prompt().locator('select[name="destination"]').selectOption(`Scene.${sceneId}.Region.${target}`);
        await prompt().locator('button[data-action="yes"]').click();
        await arrivedIn(setup.tokenId, target);
        await player.waitForTimeout(1500);
        await followedToken(setup.tokenId);
        (results.arrived ??= []).push({ to: expected.regions.find(r => r._id === target).name, ...await position(setup.tokenId) });
        note(results);
      }
      Object.assign(results, { playerConsole: playerErrors.slice(logged), gmConsole: gmErrors });
      note(results);
      assert.equal(results.lostOffered, false, "the removed arrival is not offered");
      assert.equal(results.arrived?.length, others.length, "every other destination arrives");
      assert.deepEqual([...playerFailures.slice(first), ...gmErrors.filter(text => text.startsWith("uncaught:"))], [], "no uncaught error");
    } finally {
      page.off("console", heard).off("pageerror", thrown);
      await inPage(page, async ({ sceneId, region }) => {
        await game.scenes.get(sceneId).createEmbeddedDocuments("Region", [region], { keepId: true, keepEmbeddedIds: true });
      }, { sceneId, region: removed });
    }
  });

  await attempt("v2: large tokens, where tokens of 2, 3 and 4 cells arrive near a wall", async () => {
    const floors = floorsData();
    const landingOf = passage => {
      const region = regionById(passage.targets[0]), shape = region.shapes[0];
      const points = shape.points ? Array.from({ length: shape.points.length / 2 }, (_, i) => [shape.points[2 * i], shape.points[2 * i + 1]])
        : [[shape.x, shape.y], [shape.x + shape.width, shape.y + shape.height]];
      const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      return { level: region.levels[0], centre: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] };
    };
    const wallGap = passage => {
      const { level, centre: [x, y] } = landingOf(passage);
      return Math.min(...floors.find(f => f.level._id === level).walls.filter(w => w.move > 0).map(({ c: [x1, y1, x2, y2] }) => {
        const t = Math.max(0, Math.min(1, ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2 || 1)));
        return Math.hypot(x - x1 - t * (x2 - x1), y - y1 - t * (y2 - y1));
      }));
    };
    const near = passages.filter(p => p.targets.length).sort((a, b) => wallGap(a) - wallGap(b)).slice(0, 3);
    if (!near.length) { report.cases.at(-1).note = "the map has no teleport"; return "skipped"; }
    const results = [], first = playerFailures.length;
    const inCells = value => Math.round((value / size - carte.grid.paddingCells) * 100) / 100;
    for (const passage of near) {
      const target = landingOf(passage), walls = floors.find(f => f.level._id === target.level).walls;
      for (const cells of [2, 3, 4]) {
        const row = { passage: passage.region.name, size: cells, wallGapCells: Math.round(wallGap(passage) / size * 100) / 100 };
        results.push(row);
        const setup = await walkIn(passage.region._id, passage.region.levels[0], cells);
        if (!setup) { row.outcome = "no free place to start beside the trigger"; continue; }
        row.prompted = passage.behavior.system.choice && await prompt().first().waitFor({ state: "visible", timeout: 6000 }).then(() => true, () => false);
        // Two triggers entered at once ask two questions: they are left open, and counted below.
        if (row.prompted && await prompt().count() === 1) {
          if (passage.targets.length > 1) await prompt().locator('select[name="destination"]').selectOption(`Scene.${sceneId}.Region.${passage.targets[0]}`);
          await prompt().locator('button[data-action="yes"]').click();
        }
        await player.waitForTimeout(3500);
        await followedToken(setup.tokenId);
        const where = await position(setup.tokenId);
        Object.assign(row, await player.evaluate(({ sceneId, tokenId }) => {
          const token = game.scenes.get(sceneId).tokens.get(tokenId);
          return { movement: token.movement.state, inRegions: [...token.regions].map(region => region.name),
            dialogs: [...foundry.applications.instances.keys()].filter(id => id.startsWith("dialog-")).length };
        }, { sceneId, tokenId: setup.tokenId }), { asked: [inCells(setup.target[0] - shift.x), inCells(setup.target[1] - shift.y)] });
        const rect = { x: where.x, y: where.y, width: cells * size, height: cells * size };
        const arrived = where.level === target.level && Math.hypot(where.x + rect.width / 2 - target.centre[0],
          where.y + rect.height / 2 - target.centre[1]) <= cells * size + 2 * size;
        Object.assign(row, { outcome: arrived ? "arrived" : "not taken", cell: [inCells(where.x - shift.x), inCells(where.y - shift.y)],
          level: floors.findIndex(f => f.level._id === where.level), elevation: where.elevation });
        if (arrived) {
          Object.assign(row, { insideMap: places.onMap(rect), wallsThrough: places.wallsThrough(rect, walls).length,
            freePlaceExists: Boolean(places.freePlace(target.centre, cells, walls)) });
        }
        atBase(where, passage.region.name);
        note({ results });
      }
    }
    note({ results });
    assert.deepEqual(playerFailures.slice(first), [], "no error thrown");
  });

  if (!canvas) {
    await attempt("v2: what the player sees of each floor and light", async () => {
      report.cases.at(-1).note = "needs --canvas";
      return "skipped";
    });
    return failures;
  }

  const closeWindows = seat => inPage(seat, async () => {
    for (const app of [...foundry.applications.instances.values()]) {
      if (app.id.startsWith("dialog-") || app.id === "jdr-ninja-map-import" || app.constructor.name === "UserConfig") await app.close();
    }
    ui.notifications.clear();
  });
  /** The player owns a character, the game runs and no window covers the canvas. */
  const prepareSeat = async () => {
    await inPage(page, async ({ name, actorId }) => {
      await game.users.getName(name).update({ character: actorId });
      if (game.paused) game.togglePause(false, { broadcast: true });
    }, { name: account.user, actorId: account.actorId });
    await player.waitForFunction(actorId => game.user.character?.id === actorId && !game.paused, account.actorId);
    await closeWindows(player);
  };
  /** The player's only token, with a vision that reaches nothing by itself (range 0), placed and controlled. */
  const stand = async (levelId, [x, y]) => {
    await calmSeats();
    const tokenId = await inPage(page, async ({ sceneId, levelId, actorId, x, y }) => {
      const scene = game.scenes.get(sceneId), level = scene.levels.get(levelId);
      await scene.deleteEmbeddedDocuments("Token", scene.tokens.map(t => t.id));
      const [token] = await scene.createEmbeddedDocuments("Token", [{ name: "Map acceptance hero", actorId, actorLink: true, x, y,
        level: levelId, elevation: level.elevation.base, sight: { enabled: true, range: 0, visionMode: "basic" } }]);
      return token.id;
    }, { sceneId, levelId, actorId: account.actorId, x, y });
    await player.waitForFunction(({ sceneId, tokenId }) => game.scenes.get(sceneId)?.tokens.get(tokenId), { sceneId, tokenId });
    await closeWindows(player);
    await player.waitForFunction(() => canvas.ready && !canvas.loading);
    const before = await player.evaluate(({ sceneId, tokenId }) => ({ level: canvas.level.name,
      drawn: game.scenes.get(sceneId).tokens.get(tokenId).includedInLevel(canvas.level) }), { sceneId, tokenId });
    (report.cases.at(-1).viewedBefore ??= []).push(before.level);
    // A token drawn on the viewed floor is controlled by the player's client, which then views its floor by itself: no
    // second view on top of that one. A token not drawn there switches nothing, so the floor is viewed as Foundry asks for
    // it, with the token to control, before the draw looks for a vision source.
    if (!before.drawn) await viewLevel(player, sceneId, levelId, [tokenId]);
    await player.waitForFunction(({ levelId, tokenId }) => canvas.ready && !canvas.loading && !globalThis.jdrDraws && canvas.level.id === levelId
      && canvas.tokens.get(tokenId)?.controlled
      && [...canvas.effects.visionSources].some(s => s.active && s.object.document.id === tokenId), { levelId, tokenId });
    assert.equal(await player.evaluate(tokenId => canvas.tokens.get(tokenId).document.detectionModes.basicSight?.range ?? 0, tokenId), 0,
      "the token sees nothing by itself");
    return tokenId;
  };

  /** The whole map in the window, without notifications, after the canvas has settled. */
  const picture = async (seat, file) => {
    await inPage(seat, async () => {
      ui.notifications.clear();
      const { width, height } = canvas.dimensions;
      canvas.pan({ x: width / 2, y: height / 2, scale: Math.min(window.innerWidth / width, window.innerHeight / height) });
      await new Promise(done => setTimeout(done, 3000));
    });
    return seat.screenshot({ path: join(reportDir, file) });
  };
  /** Where the cells of the map are in a seat's window, as [x, y, width, height] in the pixels of its screenshot. */
  const onScreen = (seat, cells) => seat.evaluate(rects => rects.map(({ x, y, width, height }) => {
    const from = canvas.clientCoordinatesFromCanvas({ x, y }), to = canvas.clientCoordinatesFromCanvas({ x: x + width, y: y + height });
    return [from.x, from.y, to.x - from.x, to.y - from.y];
  }), cells.map(places.rectOf));
  /**
   * Over the areas of two pictures: the share of the pixels of `differ` that changed, and of the pixels of `litFirst` in the
   * first and `litSecond` in the second that are not black. Null for an area that was not given.
   */
  const contrast = (first, second, areas) => inPage(page, async ({ images, areas }) => {
    const [a, b] = await Promise.all(images.map(async base64 => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
      context.drawImage(bitmap, 0, 0);
      return context.getImageData(0, 0, bitmap.width, bitmap.height);
    }));
    const share = (rects, test) => {
      let hit = 0, all = 0;
      for (const [left, top, width, height] of rects ?? []) {
        for (let y = Math.max(0, Math.round(top)); y < Math.min(a.height, top + height); y++) {
          for (let x = Math.max(0, Math.round(left)); x < Math.min(a.width, left + width); x++) {
            all++;
            if (test(4 * (y * a.width + x))) hit++;
          }
        }
      }
      return all ? hit / all : null;
    };
    const lit = image => i => image.data[i] + image.data[i + 1] + image.data[i + 2] > 48;
    return { differ: share(areas.differ, i => Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1])
      + Math.abs(a.data[i + 2] - b.data[i + 2]) > 48), litFirst: share(areas.litFirst, lit(a)), litSecond: share(areas.litSecond, lit(b)) };
  }, { images: [first.toString("base64"), second.toString("base64")], areas });

  await attempt("v2: each floor is pictured from the player's seat and from the GM's, and the floors differ", async () => {
    await prepareSeat();
    await calmSeats();
    await player.evaluate(() => {
      const warn = ui.notifications.warn;
      globalThis.jdrWarnings = [];
      // With what the canvas held when it was raised, so that a failure says why.
      ui.notifications.warn = function(message, ...rest) {
        globalThis.jdrWarnings.push({ message: String(message), level: canvas.level?.name, layer: canvas.activeLayer?.options.name,
          tool: ui.controls.tool?.name, tokens: canvas.tokens?.placeables.map(t => [t.document.level, t.controlled]),
          stack: new Error().stack });
        return warn.call(this, message, ...rest);
      };
    });
    // A cell of a room that differs from the first floor's, else one inside a room, the same on every floor when one is.
    const rooms = roomCells(carte.levels, carte.grid);
    const floors = floorsData();
    const cells = places.floorCells(floors, rooms.cells);
    const { darkness, globalLight } = carte.environment;
    const global = { enabled: globalLight, range: darknessRange(expected.environment.globalLight.darkness) };
    // From the data: what each token is shown, and where its floor is not the first one.
    const shown = floors.map((floor, i) => places.shownCells(places.centreOf(cells[i]), floor, darkness, global));
    const apart = floors.map(floor => places.differingCells(floors[0], floor));
    // Only those have to look different: a void over the first floor rightly shows it.
    const own = floors.map(floor => places.ownCells(floors[0], floor));
    const other = own.reduce((best, list, i) => i && list.length > own[best].length ? i : best, Math.min(1, floors.length - 1));
    const held = (list, { x, y }) => list.some(cell => cell.x === x && cell.y === y);
    const tells = own[other].filter(cell => held(shown[0], cell) || held(shown[other], cell));
    const solidCells = i => Array.from({ length: carte.grid.columns * carte.grid.rows },
      (_, n) => ({ x: n % carte.grid.columns, y: Math.floor(n / carte.grid.columns) })).filter(({ x, y }) => !floors[i].voids.has(`${x},${y}`));
    const seats = { player: [], gm: [] };
    for (const [index, level] of expected.levels.entries()) {
      const cell = cells[index];
      const tokenId = await stand(level._id, [shift.x + (carte.grid.paddingCells + cell.x) * size,
        shift.y + (carte.grid.paddingCells + cell.y) * size]);
      seats.player.push({ shot: await picture(player, `player-${level.sort}.png`), lit: await onScreen(player, shown[index]),
        differ: await onScreen(player, tells) });
      assert(await player.evaluate(tokenId => [...canvas.effects.visionSources].some(s => s.active && s.object.document.id === tokenId), tokenId),
        `${level.name}: pictured without the token's vision`);
      await closeWindows(page);
      await viewLevel(page, sceneId, level._id);
      seats.gm.push({ shot: await picture(page, `gm-${level.sort}.png`), lit: await onScreen(page, solidCells(index)),
        differ: await onScreen(page, own[other]) });
    }
    const warned = await player.evaluate(() => globalThis.jdrWarnings.filter(({ message }) =>
      message === "TOKEN.WarningNoVision" || message === game.i18n.localize("TOKEN.WarningNoVision")));
    assert.deepEqual(warned, [], "the player's token gives visibility on every floor");
    const notes = rooms.note ? [rooms.note] : [];
    const measured = {}, problems = [];
    for (const [seat, pictures] of Object.entries(seats)) {
      for (const [index, { shot, lit, differ }] of pictures.entries()) {
        const result = await contrast(pictures[0].shot, shot, { differ, litSecond: lit });
        const name = expected.levels[index].name;
        if (!lit.length) {
          const active = floors[index].lights.filter(light => activeAt(light, darkness)).length;
          notes.push(`${seat}: ${name} is rightly black or nearly: darkness ${darkness}, global illumination ${global.enabled
            ? global.range.join(" to ") : "off"}, ${active} active lights, no cell in sight of the token is lit`);
        } else if (!(result.litSecond > 0.01)) problems.push(`${seat}: the picture of ${name} is black where the map says it is lit`);
        if (index === other) measured[seat] = result;
      }
    }
    note({ cells, compared: [expected.levels[0].name, expected.levels[other].name], cellsApart: apart[other].length, cellsOwn: own[other].length,
      cellsOwnShown: tells.length, ...measured });
    if (floors.length < 2) notes.push("one floor: nothing to tell apart");
    else if (!apart[other].length) notes.push("the floors have the same cells and walls: nothing on the map tells them apart");
    else if (!own[other].length) notes.push("the cells that differ are all voids showing the first floor below: nothing of their own tells them apart");
    else {
      if (!tells.length) notes.push(`no cell that differs is in sight and lit from ${cells[0].x},${cells[0].y} or ${cells[other].x},${cells[other].y} `
        + `at darkness ${darkness}: the player is not expected to tell the floors apart`);
      for (const [seat, { differ }] of Object.entries(measured)) {
        if (differ !== null && !(differ > 0.02)) problems.push(`${seat}: the two floors look the same where their cells differ (${differ})`);
      }
    }
    if (notes.length) report.cases.at(-1).note = notes.join("; ");
    assert.deepEqual(problems, [], "the pictures");
  });

  /**
   * What the player sees at a point (CanvasVisibility#testVisibility on the player's client), with the light under test
   * alone on or off, by day (no darkness, global light) or by night (full darkness, no global light).
   */
  async function sees(level, light, point, { lightOn, daylight }) {
    const hidden = expected.lights.filter(other => other.levels[0] === level._id)
      .map(other => ({ _id: other._id, hidden: !(lightOn && other._id === light._id) }));
    const darkness = daylight ? 0 : 1;
    await setLighting({ darkness, globalLight: daylight, hidden });
    await player.waitForFunction(({ hidden, daylight, darkness }) => canvas.scene.environment.globalLight.enabled === daylight
      && canvas.darknessLevel === darkness
      && hidden.every(light => canvas.scene.lights.get(light._id).hidden === light.hidden), { hidden, daylight, darkness });
    return lookedAt(level, point, light._id);
  }
  /** What the player sees at a point as things stand; `lightId` also tells whether that light's polygon holds it. */
  function lookedAt(level, point, lightId) {
    return inPage(player, async ({ point, lightId, elevation }) => {
      canvas.perception.update({ initializeVision: true, initializeLighting: true, refreshVision: true, refreshLighting: true });
      await new Promise(done => setTimeout(done, 1500));
      return {
        // Without an active vision source Foundry answers false to a player whatever the light does.
        looking: [...canvas.effects.visionSources].some(source => source.active),
        seen: canvas.visibility.testVisibility({ x: point[0], y: point[1], elevation }, { tolerance: 0 }),
        inPolygon: Boolean(canvas.lighting.get(lightId)?.lightSource?.active
          && canvas.lighting.get(lightId).lightSource.shape.contains(point[0], point[1])),
      };
    }, { point, lightId, elevation: level.elevation.bottom });
  }
  const restoreLighting = () => setLighting({ darkness: carte.environment.darkness, globalLight: carte.environment.globalLight,
    hidden: expected.lights.map(({ _id, hidden }) => ({ _id, hidden })) });

  async function visibilityCases() {
    await prepareSeat();
    for (const level of expected.levels) {
      const walls = expected.walls.filter(wall => wall.levels[0] === level._id);
      const lights = expected.lights.filter(light => light.levels[0] === level._id);
      for (const [i, light] of lights.entries()) {
        const title = `v2: the player sees, light ${i + 1} of ${level.name}`;
        if (light.hidden || !(light.config.dim > 0 || light.config.bright > 0)) {
          await attempt(`${title}: nothing to see`, async () => { report.cases.at(-1).note = "the light is off or has no radius"; return "skipped"; });
          continue;
        }
        const { beam, behind, shadow } = pointsOf(light, walls);
        /** One point: what it shows under the light alone, and the control that the token could see it if it were lit. */
        const at = async (point, assertions) => {
          await stand(level._id, observer(point, walls).map(value => Math.round(value - size / 2)));
          try {
            const look = options => sees(level, light, point, options);
            const results = { point, lit: await look({ lightOn: true, daylight: false }),
              off: await look({ lightOn: false, daylight: false }), daylight: await look({ lightOn: false, daylight: true }) };
            note(results);
            assert([results.lit, results.off, results.daylight].every(result => result.looking), "the player has a vision source");
            assert.equal(results.daylight.seen, true, "control: in daylight the token sees the point");
            assert.equal(results.off.seen, false, "control: with the light off and no daylight the point is not seen");
            assertions(results);
          } finally {
            await restoreLighting();
          }
        };
        await attempt(`${title}: in the beam, seen; the light off, not seen`, async () => {
          assert(beam, "a clear point within the radius");
          await at(beam, results => assert.equal(results.lit.seen, true, "the point in the beam is seen"));
        });
        if (light.config.angle < 340) await attempt(`${title}: as far behind the beam, not seen`, async () => {
          if (!behind) { report.cases.at(-1).note = "no clear point behind the light"; return "skipped"; }
          await at(behind, results => assert.deepEqual([results.lit.seen, results.lit.inPolygon], [false, false]));
        });
        await attempt(`${title}: behind a wall within the radius, not seen`, async () => {
          if (!shadow) { report.cases.at(-1).note = "no wall in reach of this light"; return "skipped"; }
          await at(shadow, results => assert.deepEqual([results.lit.seen, results.lit.inPolygon], [false, false]));
        });
      }
    }
  }
  /** The player looks at a level, with a token of theirs on it. */
  const lookAt = async level => {
    await calmSeats();
    await inPage(page, async ({ sceneId, levelId, actorId }) => {
      const scene = game.scenes.get(sceneId), level = scene.levels.get(levelId);
      await scene.deleteEmbeddedDocuments("Token", scene.tokens.map(t => t.id));
      await scene.createEmbeddedDocuments("Token", [{ name: "Map acceptance hero", actorId, actorLink: true, x: scene.dimensions.sceneX + 200,
        y: scene.dimensions.sceneY + 200, level: levelId, elevation: level.elevation.base }]);
    }, { sceneId, levelId: level._id, actorId: account.actorId });
    await inPage(player, async () => {
      for (const app of [...foundry.applications.instances.values()]) if (app.id.startsWith("dialog-")) await app.close();
    });
    await viewLevel(player, sceneId, level._id);
    await player.waitForTimeout(3000);
  };
  /** Sets the darkness from the GM's seat and waits for the player's canvas to be at it, its sources rebuilt. */
  const darken = async darkness => {
    await setLighting({ darkness });
    await player.waitForFunction(darkness => canvas.darknessLevel === darkness, darkness);
    await player.waitForTimeout(1500);
  };
  /** Each light source as Foundry built it on the player's seat: active, and what its polygon holds ahead and behind. */
  const sourcesOf = lights => player.evaluate(({ lights, size }) => lights.map(light => {
    const source = canvas.lighting.get(light._id)?.lightSource;
    const at = turn => {
      const bearing = (light.rotation + 90 + turn) * Math.PI / 180;
      return Boolean(source?.shape?.contains(light.x + Math.cos(bearing) * size * 0.3, light.y + Math.sin(bearing) * size * 0.3));
    };
    return { id: light._id, active: Boolean(source?.active), ahead: at(0), behind: at(180) };
  }), { lights, size });

  for (const level of expected.levels) {
    const lights = expected.lights.filter(light => light.levels[0] === level._id);
    // The light source as Foundry built it (active, the direction of its polygon), not what anyone sees: see below.
    await attempt(`v2: the light sources of ${level.name} are built as written`, async () => {
      await lookAt(level);
      const own = await sourcesOf(lights);
      for (const [i, light] of lights.entries()) {
        assert.equal(own[i].active, activeAt(light, carte.environment.darkness), "at the map's darkness a source is active in its range, unless off");
      }
      try {
        // In the dark every source that is not off is in its range, so that each beam can be checked.
        await darken(1);
        const seen = await sourcesOf(lights);
        note({ own, dark: seen });
        for (const [i, light] of lights.entries()) {
          assert.equal(seen[i].active, activeAt(light, 1), "a source is active unless it is off");
          if (emits(light) && light.config.angle < 180) assert.deepEqual([seen[i].ahead, seen[i].behind], [true, false], "the beam points where it was aimed");
        }
      } finally {
        await restoreLighting();
      }
    });
    if (!lights.some(emits)) continue;
    await attempt(`v2: the light sources of ${level.name} follow the scene's darkness`, async () => {
      await lookAt(level);
      const results = [];
      try {
        for (const { darkness, active } of darknessSteps(carte.environment.globalLight)) {
          await darken(darkness);
          const seen = (await sourcesOf(lights)).map(source => source.active);
          results.push({ darkness, active: seen });
          note(results);
          assert.deepEqual(seen, lights.map(light => emits(light) && active), `at darkness ${darkness}`);
        }
      } finally {
        await restoreLighting();
      }
    });
  }

  /** Day, dusk and night with the Scene's own global light and every light as imported. */
  async function dayCase() {
    if (!carte.environment.globalLight || carte.environment.darkness > expected.environment.globalLight.darkness.max
      || !expected.lights.some(emits)) return;
    await attempt("v2: by day, at dusk and at night the player sees what global light and the lights show", async () => {
      await prepareSeat();
      const levels = expected.levels.map((level, i) => ({ level,
        walls: expected.walls.filter(wall => wall.levels[0] === level._id),
        lights: expected.lights.filter(light => light.levels[0] === level._id),
        indoors: indoorCells(carte.levels[i], carte.grid), voids: voidCells(carte.levels[i]) }));
      const unlit = unlitPoint(levels);
      if (!unlit) { report.cases.at(-1).note = "no point that a token sees and no light reaches"; return "skipped"; }
      let beam;
      for (const [index, { walls, lights }] of levels.entries()) {
        for (const light of lights.filter(emits)) {
          const point = pointsOf(light, walls).beam;
          if (point) { beam = { index, point }; break; }
        }
        if (beam) break;
      }
      assert(beam, "a clear point in a light's beam");
      const results = {};
      try {
        for (const [name, { index, point }] of Object.entries({ unlit, beam })) {
          const { level, walls } = levels[index];
          await restoreLighting();
          await stand(level._id, observer(point, walls).map(value => Math.round(value - size / 2)));
          results[name] = { point, level: level.name };
          for (const [state, darkness] of Object.entries(DAY_STATES)) {
            await darken(darkness);
            const { looking, seen } = await lookedAt(level, point);
            results[name][state] = { looking, seen };
            note(results);
          }
        }
        for (const name of ["unlit", "beam"]) {
          assert(Object.keys(DAY_STATES).every(state => results[name][state].looking), `${name}: the player has a vision source`);
        }
        const seen = name => Object.fromEntries(Object.keys(DAY_STATES).map(state => [state, results[name][state].seen]));
        assert.deepEqual(seen("unlit"), { day: true, dusk: true, night: false }, "where no light reaches");
        assert.deepEqual(seen("beam"), { day: true, dusk: true, night: true }, "in a light's beam");
      } finally {
        await restoreLighting();
      }
    });
  }

  await visibilityCases();
  await dayCase();

  await attempt("v2: a hall and its gallery see each other from a player's seat, and nobody sees through the floor", async () => {
    const spots = canvas ? hallSpots(carte) : null;
    if (!spots) { report.cases.at(-1).note = canvas ? "the map has no void" : "needs --canvas"; return "skipped"; }
    await prepareSeat();
    const rows = await hallSight({ page, player, sceneId, carte, actorId: (await ensurePlayer()).actorId, spots });
    note({ spots, rows });
    assert.deepEqual(rows.filter(row => row.seen !== row.expected), []);
  });

  await attempt("v2: distance rules, a source nearer than a wall's threshold passes it and one further does not", async () => {
    await prepareSeat();
    const probes = [];
    for (const { level, walls } of floorsData()) {
      for (const wall of walls) {
        if (probes.filter(p => p.level === level).length >= 2 || probes.length >= 4) break;
        if (wall.sight !== 30 || wall.light !== 30) continue;
        const sight = places.thresholdPlaces(wall, walls, "sight"), light = places.thresholdPlaces(wall, walls, "light");
        if (sight && light) probes.push({ level, wall, sight, light });
      }
    }
    if (!probes.length) { report.cases.at(-1).note = "no wall with a distance rule and room on both sides"; return "skipped"; }
    const results = [];
    for (const { level, wall, sight, light } of probes) {
      const row = { level: level.name, wall: wall.c, threshold: wall.threshold, reachPixels: sight.reach };
      results.push(row);
      for (const side of ["near", "far"]) {
        const tokenId = await stand(level._id, sight[side].map(value => value - size / 2));
        row[`${side}Sight`] = await inPage(player, async ({ tokenId, target }) => {
          canvas.perception.update({ initializeVision: true, refreshVision: true });
          await new Promise(done => setTimeout(done, 1000));
          const source = canvas.tokens.get(tokenId).vision;
          return { passes: (source.los ?? source.shape).contains(target[0], target[1]), externalRadius: source.data.externalRadius };
        }, { tokenId, target: sight.target });
      }
      const lightId = await inPage(page, async ({ sceneId, levelId, elevation, x, y, dim }) => {
        const [made] = await game.scenes.get(sceneId).createEmbeddedDocuments("AmbientLight", [{ x, y, elevation, levels: [levelId], walls: true,
          config: { dim, bright: 0 } }]);
        return made.id;
      }, { sceneId, levelId: level._id, elevation: level.elevation.bottom, x: light.near[0], y: light.near[1], dim: 14 * scale.distance });
      try {
        for (const side of ["near", "far"]) {
          await inPage(page, async ({ sceneId, lightId, x, y }) => { await game.scenes.get(sceneId).lights.get(lightId).update({ x, y }); },
            { sceneId, lightId, x: light[side][0], y: light[side][1] });
          await player.waitForFunction(({ lightId, x, y }) => {
            const source = canvas.lighting.get(lightId)?.lightSource;
            return source?.active && source.x === x && source.y === y;
          }, { lightId, x: light[side][0], y: light[side][1] });
          await player.waitForTimeout(1000);
          row[`${side}Light`] = await player.evaluate(({ lightId, target }) => canvas.lighting.get(lightId).lightSource.shape.contains(target[0], target[1]),
            { lightId, target: light.target });
        }
      } finally {
        await inPage(page, async ({ sceneId, lightId }) => { await game.scenes.get(sceneId).lights.get(lightId)?.delete(); }, { sceneId, lightId });
      }
      note({ results });
    }
    for (const row of results) {
      assert.deepEqual([row.nearSight.passes, row.farSight.passes, row.nearLight, row.farLight], [true, false, true, false],
        `sight and light through the wall ${row.wall}`);
      assert.equal(row.threshold.attenuation, true, "the attenuation is kept");
    }
  });

  /** Whether a seat's own token, at one side of a wall, is stopped on its way to the other side, and what it sees there. */
  const cross = async (level, [from, to]) => {
    const tokenId = await stand(level._id, from.map(value => value - size / 2));
    return inPage(player, async ({ sceneId, tokenId, to }) => {
      const token = game.scenes.get(sceneId).tokens.get(tokenId), half = canvas.grid.size / 2, point = { x: to[0], y: to[1] };
      const blocked = type => Boolean(token.object.checkCollision(point, { type, mode: "any" }));
      const result = { moveBlocked: blocked("move"), sightBlocked: blocked("sight") };
      try { await token.move({ x: to[0] - half, y: to[1] - half, action: "walk" }, { animate: false }); }
      catch (error) { result.error = error.message; }
      await new Promise(done => setTimeout(done, 500));
      result.crossed = token._source.x === to[0] - half && token._source.y === to[1] - half;
      return result;
    }, { sceneId, tokenId, to });
  };
  const inTrigger = (level, points) => expected.regions.some(region => region.levels.includes(level._id)
    && region.behaviors.some(b => !["modifyMovementCost", "defineSurface"].includes(b.type)) && region.shapes.some(shape => points.some(([x, y]) => !shape.points
      && x >= shape.x && x <= shape.x + shape.width && y >= shape.y && y <= shape.y + shape.height)));
  /** Up to `max` walls that pass the test and have a free place on both sides, away from any trigger. */
  const crossable = (test, max) => floorsData().flatMap(({ level, walls }) => walls.filter(wall => test(wall, walls))
    .map(wall => ({ level, wall, sides: places.sidesOf(wall, walls) })).filter(found => found.sides && !inTrigger(level, found.sides))).slice(0, max);
  const openDoor = (id, ds) => inPage(player, async ({ sceneId, id, ds }) => { await game.scenes.get(sceneId).walls.get(id).update({ ds }); },
    { sceneId, id, ds });
  /** A closed door stops the token as its rules say, and opened by the player it lets the token through. */
  const throughDoor = async ({ level, wall, sides }) => {
    const row = { level: level.name, wall: wall.c, rules: [wall.sight, wall.light, wall.sound, wall.move], closed: await cross(level, sides) };
    if (wall.ds === 0) {
      await openDoor(wall._id, 1);
      try { row.open = await cross(level, sides); } finally { await openDoor(wall._id, 0); }
    }
    return row;
  };

  await attempt("v2: fences, a railing stops movement and lets sight through", async () => {
    await prepareSeat();
    const rails = crossable(wall => !wall.door && wall.sight === 0 && wall.move === 20, 3);
    if (!rails.length) { report.cases.at(-1).note = "the map has no railing with room on both sides"; return "skipped"; }
    const results = [];
    for (const { level, wall, sides } of rails) {
      results.push({ level: level.name, wall: wall.c, ...await cross(level, sides) });
      note({ results });
    }
    for (const row of results) assert.deepEqual([row.moveBlocked, row.sightBlocked, row.crossed], [true, false, false], `railing ${row.wall}`);
  });

  await attempt("v2: fences, a gate opened by the player lets a token through", async () => {
    await prepareSeat();
    const touches = (a, b) => [[0, 1], [2, 3]].some(([x, y]) => [[0, 1], [2, 3]].some(([u, v]) => a.c[x] === b.c[u] && a.c[y] === b.c[v]));
    const gates = crossable((wall, walls) => wall.door && wall.ds === 0 && walls.some(rail => !rail.door && rail.sight === 0 && touches(wall, rail)), 2);
    if (!gates.length) { report.cases.at(-1).note = "the map has no closed gate in a railing with room on both sides"; return "skipped"; }
    const results = [];
    for (const gate of gates) {
      results.push(await throughDoor(gate));
      note({ results });
    }
    for (const row of results) assert.deepEqual([row.closed.crossed, row.open.crossed], [false, true], `gate ${row.wall}`);
  });

  await attempt("v2: fences, a wall with rules of its own stops what its rules say", async () => {
    await prepareSeat();
    const usual = wall => wall.door ? [20, 20, 20] : [[20, 20, 20], [30, 30, 20], [0, 0, 20]].find(rule => rule[0] === wall.sight) ?? [];
    const walls = crossable(wall => [wall.sight, wall.light, wall.move].join() !== usual(wall).join() && wall.ds !== 2, 4);
    if (!walls.length) { report.cases.at(-1).note = "no wall with rules of its own and room on both sides"; return "skipped"; }
    const results = [];
    for (const found of walls) {
      const row = found.wall.door ? await throughDoor(found)
        : { level: found.level.name, wall: found.wall.c, rules: [found.wall.sight, found.wall.light, found.wall.sound, found.wall.move],
          closed: await cross(found.level, found.sides) };
      results.push(row);
      note({ results });
    }
    for (const row of results) {
      const [sight, , , move] = row.rules;
      assert.deepEqual([row.closed.crossed, row.closed.sightBlocked], [move === 0, sight === 20], `wall ${row.wall} with rules ${row.rules}`);
      if (row.open) assert.equal(row.open.crossed, true, `door ${row.wall} opened`);
    }
  });

  const setDoor = (id, ds) => inPage(page, async ({ sceneId, id, ds }) => { await game.scenes.get(sceneId).walls.get(id).update({ ds }); },
    { sceneId, id, ds }).then(() => player.waitForFunction(({ id, ds }) => canvas.walls.get(id)?.document.ds === ds, { id, ds }));

  await attempt("v2: door, the GM opens a closed door between a light and a token: light and sight pass, closed they do not", async () => {
    await prepareSeat();
    const doors = crossable(wall => wall.door === 1 && wall.ds === 0 && wall.sight === 20 && wall.light === 20, 2);
    if (!doors.length) { report.cases.at(-1).note = "the map has no closed opaque door with room on both sides"; return "skipped"; }
    const results = [];
    for (const [i, { level, wall, sides: [lit, stands] }] of doors.entries()) {
      const row = { level: level.name, wall: wall.c };
      results.push(row);
      const tokenId = await stand(level._id, stands.map(value => value - size / 2));
      let lightId;
      try {
        // The new light alone, at night.
        await setLighting({ darkness: 1, globalLight: false,
          hidden: expected.lights.filter(light => light.levels[0] === level._id).map(({ _id }) => ({ _id, hidden: true })) });
        lightId = await inPage(page, async ({ sceneId, levelId, elevation, x, y, dim }) => {
          const [made] = await game.scenes.get(sceneId).createEmbeddedDocuments("AmbientLight", [{ x, y, elevation, levels: [levelId], walls: true,
            config: { dim, bright: dim } }]);
          return made.id;
        }, { sceneId, levelId: level._id, elevation: level.elevation.bottom, x: lit[0], y: lit[1], dim: 4 * scale.distance });
        await player.waitForFunction(lightId => canvas.darknessLevel === 1 && canvas.lighting.get(lightId)?.lightSource?.active, lightId);
        const look = async (state, ds) => {
          await setDoor(wall._id, ds);
          row[state] = await inPage(player, async ({ tokenId, lightId, lit, stands, elevation }) => {
            canvas.perception.update({ initializeVision: true, initializeLighting: true, refreshVision: true, refreshLighting: true });
            await new Promise(done => setTimeout(done, 1500));
            const vision = canvas.tokens.get(tokenId).vision;
            return { lightPasses: canvas.lighting.get(lightId).lightSource.shape.contains(stands[0], stands[1]),
              sightPasses: (vision.los ?? vision.shape).contains(lit[0], lit[1]),
              seen: canvas.visibility.testVisibility({ x: lit[0], y: lit[1], elevation }, { tolerance: 0 }) };
          }, { tokenId, lightId, lit, stands, elevation: level.elevation.bottom });
          await player.screenshot({ path: join(reportDir, `door-${i + 1}-${state}.png`) });
          note({ results });
        };
        await look("closed", 0);
        await look("open", 1);
        await look("closedAgain", 0);
      } finally {
        await setDoor(wall._id, 0).catch(() => {});
        await inPage(page, async ({ sceneId, lightId }) => { await game.scenes.get(sceneId).lights.get(lightId)?.delete(); }, { sceneId, lightId });
        await restoreLighting();
      }
    }
    for (const row of results) {
      for (const [state, open] of [["closed", false], ["open", true], ["closedAgain", false]]) {
        assert.deepEqual(row[state], { lightPasses: open, sightPasses: open, seen: open }, `${state} door ${row.wall}`);
      }
    }
  });

  await attempt("v2: door, a glazed door: closed, sight passes and movement does not", async () => {
    await prepareSeat();
    const doors = crossable(wall => wall.door === 1 && wall.ds === 0 && wall.sight !== 20 && wall.move === 20, 3);
    if (!doors.length) { report.cases.at(-1).note = "the map has no closed glazed door with room on both sides"; return "skipped"; }
    const results = [];
    for (const [i, { level, wall, sides }] of doors.entries()) {
      const row = { level: level.name, wall: wall.c, rules: [wall.sight, wall.light, wall.sound, wall.move], threshold: wall.threshold,
        closed: await cross(level, sides) };
      results.push(row);
      // By day, so that the picture shows what is seen through the pane.
      await setLighting({ darkness: 0, globalLight: true });
      const tokenId = await stand(level._id, sides[0].map(value => value - size / 2));
      row.sightPolygonPasses = await inPage(player, async ({ tokenId, target }) => {
        canvas.perception.update({ initializeVision: true, refreshVision: true });
        await new Promise(done => setTimeout(done, 1000));
        const vision = canvas.tokens.get(tokenId).vision;
        return (vision.los ?? vision.shape).contains(target[0], target[1]);
      }, { tokenId, target: sides[1] });
      await player.screenshot({ path: join(reportDir, `glazed-${i + 1}.png`) });
      await restoreLighting();
      try {
        await setDoor(wall._id, 1);
        row.open = await cross(level, sides);
      } finally { await setDoor(wall._id, 0); }
      note({ results });
    }
    for (const row of results) {
      assert.deepEqual([row.closed.sightBlocked, row.sightPolygonPasses, row.closed.moveBlocked, row.closed.crossed], [false, true, true, false],
        `glazed door ${row.wall}`);
      assert.equal(row.open.crossed, true, `glazed door ${row.wall} opened`);
    }
  });

  await attempt("v2: sound source, heard behind a wall that lets sound through and not behind one that blocks it", async () => {
    await prepareSeat();
    const blocking = crossable(wall => !wall.door && wall.sound === 20, 2), passing = crossable(wall => !wall.door && wall.sound === 0, 2);
    if (!blocking.length) { report.cases.at(-1).note = "no wall that blocks sound with room on both sides"; return "skipped"; }
    const results = [];
    for (const { level, wall, sides: [at, listens] } of [...blocking, ...passing]) {
      const row = { level: level.name, wall: wall.c, sound: wall.sound };
      results.push(row);
      await stand(level._id, listens.map(value => value - size / 2));
      const soundId = await inPage(page, async ({ sceneId, levelId, elevation, x, y, radius }) => {
        const [made] = await game.scenes.get(sceneId).createEmbeddedDocuments("AmbientSound", [{ x, y, elevation, levels: [levelId], radius,
          path: "sounds/lock.wav", walls: true, easing: false, volume: 1 }]);
        return made.id;
      }, { sceneId, levelId: level._id, elevation: level.elevation.bottom, x: at[0], y: at[1], radius: 4 * scale.distance });
      try {
        // With its walls as imported, then as a control with the source told to ignore walls: the radius alone reaches.
        for (const [state, walls] of [["walled", true], ["ignoringWalls", false]]) {
          await inPage(page, async ({ sceneId, soundId, walls }) => { await game.scenes.get(sceneId).sounds.get(soundId).update({ walls }); },
            { sceneId, soundId, walls });
          await player.waitForFunction(({ soundId, walls }) => {
            const placed = canvas.sounds.get(soundId);
            return placed?.document.walls === walls && placed.source?.active;
          }, { soundId, walls });
          await player.waitForTimeout(1000);
          row[state] = await player.evaluate(soundId => {
            const source = canvas.sounds.get(soundId).source, listeners = canvas.sounds.getListenerPositions();
            return { listeners: listeners.length, inPolygon: listeners.some(l => source.testPoint(l)),
              volume: Math.max(0, ...listeners.map(l => source.getVolumeMultiplier(l, { easing: false }))) };
          }, soundId);
        }
      } finally {
        await inPage(page, async ({ sceneId, soundId }) => { await game.scenes.get(sceneId).sounds.get(soundId)?.delete(); }, { sceneId, soundId });
      }
      note({ results });
    }
    if (!passing.length) report.cases.at(-1).note = "no wall that lets sound through with room on both sides: only the blocking one is checked";
    for (const row of results) {
      const heard = row.sound === 0;
      assert.deepEqual([row.walled.listeners, row.walled.inPolygon, row.walled.volume > 0], [1, heard, heard], `wall ${row.wall}`);
      assert.equal(row.ignoringWalls.volume > 0, true, `control: within the radius of ${row.wall}`);
    }
  });
  return failures;
}
