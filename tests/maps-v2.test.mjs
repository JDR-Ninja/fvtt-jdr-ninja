// Version 2 of the map description. tests/fixtures/map-v2-example.json is the shared reference manifest, unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { crc32, siteZip, utf8, IMAGE_BYTES, carteFixture } from "./maps-fixture.mjs";
import { validateDescription, summarize, levelWalls } from "../scripts/maps/description.js";
import { countDocuments, V2_LIMITS } from "../scripts/maps/description-v2.js";
import { MapError } from "../scripts/maps/errors.js";
import { buildSceneData, sceneScale, teleportLinks, absoluteRegionUuid } from "../scripts/maps/translate.js";
import { readMapArchive, imageDimensions } from "../scripts/maps/zip.js";
import { importMap, ensureTeleports, missingFromScene } from "../scripts/maps/import.js";

const EXAMPLE = await readFile(new URL("./fixtures/map-v2-example.json", import.meta.url), "utf8");
const example = () => JSON.parse(EXAMPLE);
const IMAGES = { L0: "maps/L0.png", B1: "maps/B1.png" };
const build = (carte = example(), overrides = {}) => buildSceneData(carte,
  { distance: 1.5, units: "m", images: IMAGES, paddingShift: { x: 400, y: 400 }, sceneId: "SceneAAAAAAAAAAA", ...overrides });
const behaviors = (data, type) => data.regions.flatMap(r => r.behaviors).filter(b => b.type === type);
const changed = change => { const carte = example(); change(carte); return carte; };
const refused = (change, path) => assert.throws(() => validateDescription(changed(change)),
  error => error instanceof MapError && error.code === "badDescription" && error.details.detail.startsWith(path)
    || assert.fail(`${path}: got ${error.code} ${error.details?.detail ?? error.message}`), path);

/** A real greyscale PNG of the given size. */
function png(width, height) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4); data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))), chunk("IEND", Buffer.alloc(0))]));
}
const PNG = png(1600, 1400);
const archiveBytes = (carte = example(), image = PNG) => siteZip([["carte.json", utf8(JSON.stringify(carte))],
  ...carte.levels.map(level => [level.image.file, image]), ["LISEZMOI.txt", utf8("Lisez-moi")]]);

/* ------------------------------ reader and translator ----------------------------- */

test("the shared example reads through the archive reader, with its counts", async () => {
  const { carte, images } = await readMapArchive(archiveBytes());
  assert.deepEqual(carte, example(), "nothing is repaired or added");
  assert.deepEqual([...images.keys()], ["niveaux/L0.png", "niveaux/B1.png"]);
  assert.deepEqual(summarize(carte), { version: 2, name: "Castle", levels: 2, walls: 7, lights: 3, transitions: 4, areas: 0 });
});

test("one level change, four teleports with six destinations, seven walls and three lights", () => {
  const carte = example(), data = build(carte);
  assert.equal(data.levels.length, 2);
  assert.equal(data.walls.length, 7);
  assert.equal(data.lights.length, 3);
  assert.equal(behaviors(data, "changeLevel").length, 1);
  assert.equal(behaviors(data, "teleportToken").length, 4);
  assert.equal(behaviors(data, "teleportToken").reduce((n, b) => n + b.system.destinations.length, 0), 6);
  assert.equal(data.regions.length, 11, "one level change, and four sources with their six landings");
  const documents = data.levels.length + data.walls.length + data.lights.length + data.regions.length
    + data.regions.reduce((n, r) => n + r.behaviors.length, 0);
  assert.equal(countDocuments(carte), documents, "the budget counts exactly what is created");
  assert.equal(Object.hasOwn(data, "tokens") || Object.hasOwn(data, "flags"), false);
  for (const link of teleportLinks(data)) {
    for (const id of link.destinationIds) {
      const landing = data.regions.find(r => r._id === id);
      assert.equal(landing.levels.length, 1);
      assert.equal(landing.elevation.bottom, landing.elevation.top, "a flat landing");
      assert.equal(landing.elevation.bottom, data.levels.find(l => l._id === landing.levels[0]).elevation.bottom);
    }
  }
});

test("the transitions keep their settings and their return links", () => {
  const data = build();
  const [ground, basement] = data.levels.map(level => level._id);
  const teleports = data.regions.flatMap(r => r.behaviors.filter(b => b.type === "teleportToken").map(b => ({ r, s: b.system })));
  assert.deepEqual(teleports.map(({ r, s }) => [r.levels[0] === ground ? "L0" : "B1", s.destinations.length, s.placement, s.snap, s.choice, s.revealed]),
    [["L0", 1, "center", true, true, false], ["L0", 1, "center", true, true, false], ["L0", 1, "relative", true, false, false],
      ["L0", 3, "center", true, true, true]]);
  const gate = teleports.at(-1);
  const landings = gate.s.destinations.map(uuid => data.regions.find(r => r._id === uuid.slice(2)));
  assert.deepEqual(landings.map(l => l.levels[0]), [basement, ground, basement], "in the order given");
  assert.deepEqual(landings.map(l => l.name), ["Basement · Arrival 1", "Ground floor · Arrival 2", "Basement · Arrival 3"]);
  const [steps] = data.regions.filter(r => r.behaviors[0]?.type === "changeLevel");
  assert.deepEqual(steps.levels, [ground, basement]);
  assert.deepEqual(steps.elevation, { bottom: -6, top: 6 });
});

test("a level name stays readable in a destination name and never reads as markup", () => {
  const landing = label => build(changed(c => { c.levels[1].label = label; })).regions.find(r => r.name.endsWith("Arrival 1") && r.name.includes("·")
    && r.levels.length === 1 && r.elevation.bottom === -6).name;
  assert.equal(landing("L'antre d`Ysolde"), "L’antre d’Ysolde · Arrival 1");
  assert.equal(landing(`Feu & "cendres" <img src=x onerror="a">`), "Feu ＆ “cendres” ‹img src=x onerror=“a”› · Arrival 1");
});

/** The shapes and band of the Region with a behavior of `type` over `shapes`, and of each Region it leads to. */
const geometry = region => ({ level: region.levels, shapes: region.shapes, elevation: region.elevation });
const box = (x, y, width, height) => ({ type: "rectangle", hole: false, x, y, width, height, anchorX: 0, anchorY: 0, rotation: 0, gridBased: false });
/** The sources of a transition, in the order of its directions, each with its landings. */
function travel(carte, id) {
  const transitionIds = new Map(), data = build(carte, { transitionIds });
  return data.regions.filter(r => r.behaviors.some(b => transitionIds.get(b._id) === id)).map(source => ({
    source: geometry(source),
    landings: (source.behaviors[0].system.destinations ?? []).map(uuid => geometry(data.regions.find(r => r._id === uuid.slice(2)))),
  }));
}

test("native shapes and elevation bands: a level change, and both directions of a passage over rectangles and cells", () => {
  const [ground, basement] = build().levels.map(level => level._id);
  // px = 400 + (x + 2) * 100, the same for y.
  const floor = (shapes, bottom = 0, top = 6) => ({ level: [ground], shapes, elevation: { bottom, top } });
  const flat = shapes => floor(shapes, 0, 0);

  assert.deepEqual(travel(example(), "steps"), [{ source: { level: [ground, basement], shapes: [box(800, 1400, 100, 100)],
    elevation: { bottom: -6, top: 6 } }, landings: [] }]);

  const near = [box(700, 1100, 100, 100)], far = [box(1500, 1300, 100, 100)];
  assert.deepEqual(travel(example(), "hall"), [
    { source: floor(near), landings: [flat(far)] },
    { source: floor(far), landings: [flat(near)] },
  ]);

  const carte = changed(c => { c.transitions[0].from = { level: "L0", cells: [{ y: 5, spans: [{ x: 1, length: 1 }] }, { y: 6, spans: [{ x: 1, length: 2 }] }] }; });
  validateDescription(carte);
  const corner = [box(700, 1100, 100, 100), box(700, 1200, 200, 100)];
  assert.deepEqual(travel(carte, "hall"), [
    { source: floor(corner), landings: [flat(far)] },
    { source: floor(far), landings: [flat(corner)] },
  ]);
});

test("metric and imperial scales convert lights, thresholds and elevations once", () => {
  for (const [units, dim, bright, sight, sound, bottom] of [["m", 6, 2.25, 3, 4.5, -6], ["ft", 20, 7.5, 10, 15, -20]]) {
    const carte = example();
    const data = build(carte, sceneScale(carte, units));
    assert.deepEqual([data.lights[0].config.dim, data.lights[0].config.bright], [dim, bright]);
    assert.deepEqual(data.walls[1].threshold, { light: null, sight, sound, attenuation: true });
    assert.equal(data.levels[1].elevation.bottom, bottom);
    assert.equal(data.lights[1].elevation, bottom);
    assert.equal(data.lights[1].config.dim, 0, "a zero radius stays zero");
    assert.equal(data.lights[2].config.bright, 0);
    assert.deepEqual(data.initial, { x: 1050, y: 1350, scale: 1 }, "pixels do not depend on the units");
  }
});

test("walls keep their rules and states, the drawn list replaces the other even when empty", () => {
  const data = build();
  const rules = w => [w.door, w.ds, w.move, w.sight, w.light, w.sound, w.dir];
  assert.deepEqual(data.walls.slice(0, 6).map(rules), [
    [0, 0, 20, 20, 20, 20, 0], [0, 0, 20, 30, 0, 40, 0], [1, 1, 20, 20, 20, 20, 0], [0, 0, 20, 20, 20, 20, 0],
    [2, 2, 20, 20, 20, 20, 0], [0, 0, 20, 0, 0, 0, 0]]);
  assert.deepEqual(data.walls[0].threshold, { light: null, sight: null, sound: null, attenuation: false });
  assert.deepEqual(data.walls[6].c, [800, 1025, 1200, 1000], "only the angled wall of B1");
  assert.equal(data.walls[6].light, 10);
  const empty = changed(c => { c.levels[1].drawnWalls = []; });
  validateDescription(empty);
  assert.equal(levelWalls(empty.levels[1]).length, 0);
  assert.equal(build(empty).walls.length, 6);
});

test("the light cone turns with the bearing: rotation is direction plus 270", () => {
  const data = build();
  assert.deepEqual([data.lights[0].rotation, data.lights[0].config.angle, data.lights[0].walls, data.lights[0].vision], [270, 90, true, false]);
  for (const [direction, rotation] of [[0, 270], [90, 0], [180, 90], [270, 180], [359.5, 269.5]]) {
    assert.equal(build(changed(c => { c.levels[0].lights[0].direction = direction; })).lights[0].rotation, rotation);
  }
});

test("darkness, global light and both source switches are written as given", () => {
  for (const darkness of [0, 1]) for (const globalLight of [false, true]) for (const sourcesEnabled of [false, true]) {
    for (const off of [false, true]) {
      const carte = changed(c => { c.environment = { darkness, globalLight, sourcesEnabled }; c.levels[1].lights[1].enabled = !off; });
      validateDescription(carte);
      const data = build(carte);
      assert.deepEqual(data.environment, { darknessLevel: darkness,
        globalLight: { enabled: globalLight, ...(globalLight && darkness === 0 && { darkness: { min: 0, max: 0.75 } }) } });
      assert.equal(data.tokenVision, true);
      assert.deepEqual(data.lights.map(l => l.hidden), [!sourcesEnabled, !sourcesEnabled, !sourcesEnabled || off]);
      assert.equal(data.lights[2].config.alpha, 0.5);
    }
  }
  const dark = changed(c => { c.environment.globalLight = false; for (const level of c.levels) level.lights = []; });
  validateDescription(dark);
  assert.deepEqual(build(dark).lights, []);
  assert.equal(build(dark).environment.globalLight.enabled, false);
});

test("the start view, or the floor of order 0, or the first listed level", () => {
  const data = build();
  assert.equal(data.initialLevel, data.levels[1]._id);
  assert.deepEqual(data.initial, { x: 400 + 650, y: 400 + 950, scale: 1 });
  for (const change of [c => { c.start = null; }, c => { delete c.start; }]) {
    const carte = changed(change);
    validateDescription(carte);
    const plain = build(carte);
    assert.equal(Object.hasOwn(plain, "initial"), false);
    assert.equal(plain.initialLevel, plain.levels[0]._id);
    carte.levels.reverse();
    assert.equal(build(carte).initialLevel, build(carte).levels[1]._id, "order 0, listed second");
    carte.levels[1].order = 3;
    assert.equal(build(carte).initialLevel, build(carte).levels[0]._id, "no order 0: the first listed");
  }
});

test("every document id derives from the Scene's, so two imports share none", () => {
  const ids = data => [...data.levels, ...data.walls, ...data.lights, ...data.regions, ...data.regions.flatMap(r => r.behaviors)].map(d => d._id);
  const first = ids(build()), second = ids(build(example(), { sceneId: "SceneBBBBBBBBBBB" }));
  assert.equal(new Set(first).size, first.length);
  assert(second.every(id => !first.includes(id)));
});

/* --------------------------------- refusals --------------------------------- */

test("an unknown key is refused at every depth, and a missing or mistyped field names its path", () => {
  validateDescription(example());
  for (const [change, path] of [
    [c => { c.links = []; }, "links"], [c => { c.drops = []; }, "drops"], [c => { c.simulation = {}; }, "simulation"],
    [c => { c.grid.x = 1; }, "grid.x"], [c => { c.scale.x = 1; }, "scale.x"], [c => { c.environment.preset = "night"; }, "environment.preset"],
    [c => { c.start.zoom = 2; }, "start.zoom"], [c => { c.levels[0].note = "x"; }, "levels[0].note"],
    [c => { c.levels[0].image.x = 1; }, "levels[0].image.x"], [c => { c.levels[0].walls[0].finish = 1; }, "levels[0].walls[0].finish"],
    [c => { c.levels[0].walls[0].rules.x = 0; }, "levels[0].walls[0].rules.x"],
    [c => { c.levels[0].walls[0].rules.distance.sight = 2; }, "levels[0].walls[0].rules.distance.sight"],
    [c => { c.levels[1].drawnWalls[0].x = 1; }, "levels[1].drawnWalls[0].x"],
    [c => { c.levels[0].lights[0].name = "x"; }, "levels[0].lights[0].name"],
    [c => { c.levels[0].voids = [{ y: 0, spans: [], x: 1 }]; }, "levels[0].voids[0].x"],
    [c => { c.transitions[0].label = "secret"; }, "transitions[0].label"],
    [c => { c.transitions[0].from.scene = "Scene.abc"; }, "transitions[0].from.scene"],
    [c => { c.transitions[0].to[0].uuid = "Scene.abc.Region.def"; }, "transitions[0].to[0].uuid"],
    [c => { delete c.environment.darkness; }, "environment.darkness"], [c => { delete c.environment.globalLight; }, "environment.globalLight"],
    [c => { c.environment.sourcesEnabled = "true"; }, "environment.sourcesEnabled"],
    [c => { delete c.environment.sourcesEnabled; }, "environment.sourcesEnabled"], [c => { c.environment.globalLight = "true"; }, "environment.globalLight"], [c => { c.environment.darkness = -0.1; }, "environment.darkness"],
    [c => { c.environment.darkness = 1.1; }, "environment.darkness"], [c => { c.name = " "; }, "name"],
    [c => { delete c.transitions; }, "transitions"], [c => { delete c.levels[0].lights; }, "levels[0].lights"],
    [c => { delete c.levels[0].areas; }, "levels[0].areas"], [c => { c.levels[0].image.file = "autre/L0.png"; }, "levels[0].image.file"],
    [c => { c.start.level = "Z"; }, "start.level"], [c => { c.start.x = 12; }, "start.x"], [c => { c.start.x = -1; }, "start.x"],
    [c => { delete c.start.y; }, "start.y"],
    [c => { c.levels[0].walls[1].rules.sight = 25; }, "levels[0].walls[1].rules.sight"],
    [c => { c.levels[0].walls[1].rules.move = 10; }, "levels[0].walls[1].rules.move"],
    [c => { delete c.levels[0].walls[1].rules.distance.sight; }, "levels[0].walls[1].rules.distance.sight"],
    [c => { c.levels[0].walls[1].rules.distance.sound = 0; }, "levels[0].walls[1].rules.distance.sound"],
    [c => { c.levels[0].walls[0].rules.attenuation = true; }, "levels[0].walls[0].rules.attenuation"],
    [c => { c.levels[0].walls[0].state = "closed"; }, "levels[0].walls[0].state"],
    [c => { delete c.levels[0].walls[2].state; }, "levels[0].walls[2].state"],
    [c => { c.levels[0].walls[0].x2 = 1.5; }, "levels[0].walls[0].x2"],
    [c => { c.levels[1].drawnWalls[0] = { ...c.levels[1].drawnWalls[0], x2: 2.001, y2: 4.25 }; }, "levels[1].drawnWalls[0]"],
    [c => { c.levels[0].lights[0].dim = -1; }, "levels[0].lights[0].dim"], [c => { c.levels[0].lights[0].bright = 1e308; }, "levels[0].lights[0].bright"],
    [c => { c.levels[0].lights[0].angle = 0; }, "levels[0].lights[0].angle"], [c => { c.levels[0].lights[0].angle = 361; }, "levels[0].lights[0].angle"],
    [c => { c.levels[0].lights[0].direction = 360; }, "levels[0].lights[0].direction"],
    [c => { c.levels[0].lights[0].enabled = "false"; }, "levels[0].lights[0].enabled"],
    [c => { delete c.levels[0].lights[0].enabled; }, "levels[0].lights[0].enabled"],
    [c => { c.levels[0].lights[0].color = "red"; }, "levels[0].lights[0].color"],
    [c => { c.levels[0].lights[0].alpha = 2; }, "levels[0].lights[0].alpha"],
    [c => { c.levels[0].lights[0].x = 13; }, "levels[0].lights[0].x"],
  ]) refused(change, path);
});

test("invalid transitions are refused", () => {
  const rect = (level, x, y, width = 1, height = 1) => ({ level, x, y, width, height });
  for (const [change, path] of [
    [c => { c.transitions[0].from.level = "Z"; }, "transitions[0].from.level"],
    [c => { c.transitions[0].type = "teleport"; }, "transitions[0].type"],
    [c => { c.transitions[0].placement = "corner"; }, "transitions[0].placement"],
    [c => { c.transitions[0].snap = 1; }, "transitions[0].snap"],
    [c => { c.transitions[1].id = "hall"; }, "transitions[1].id"],
    [c => { c.transitions[0].id = "a.b"; }, "transitions[0].id"],
    [c => { c.transitions[0].to = []; }, "transitions[0].to"],
    [c => { c.transitions[0].from.width = 0; }, "transitions[0].from.width"],
    [c => { c.transitions[0].from.x = 11.5; }, "transitions[0].from.x"],
    [c => { c.transitions[1].confirm = false; }, "transitions[1].confirm"],
    [c => { c.transitions[1].to[0].x = 3; }, "transitions[1].to[0]"],
    [c => { c.transitions[1].to[0].level = "L0"; }, "transitions[1].to[0].level"],
    [c => { c.transitions[2].twoWay = true; }, "transitions[2].twoWay"],
    [c => { c.transitions[2].placement = "center"; }, "transitions[2].placement"],
    [c => { c.transitions[2].to[0].level = "L0"; }, "transitions[2].to[0].level"],
    [c => { c.transitions[2].to.push(rect("B1", 0, 0)); }, "transitions[2].to"],
    [c => { c.transitions[3].twoWay = true; }, "transitions[3].twoWay"],
    [c => { c.transitions[3].confirm = false; }, "transitions[3].confirm"],
    [c => { c.transitions[3].reveal = false; }, "transitions[3].reveal"],
    [c => { c.transitions[3].to[1] = { ...c.transitions[3].to[0] }; }, "transitions[3].to[1]"],
    [c => { c.transitions[0].confirm = false; c.transitions[0].reveal = true; }, "transitions[0].reveal"],
    [c => { c.transitions[0].to[0] = rect("L0", 1.5, 5); }, "transitions[0].to[0]: overlaps its own trigger"],
    [c => { c.transitions[3].from = rect("L0", 1, 5); }, "transitions["],
    [c => { c.transitions[3].to[1] = rect("L0", 8.5, 1); }, "transitions[3].to[1]: lands in the automatic trigger"],
  ]) refused(change, path);
});

test("cells and polygons are checked, edge contact and a shared passive landing are legal", () => {
  const cells = rows => c => { c.transitions[0].from = { level: "L0", cells: rows }; };
  const polygon = points => c => { c.transitions[0].from = { level: "L0", polygon: points.map(([x, y]) => ({ x, y })) }; };
  const span = (x, length) => ({ x, length });
  for (const [change, path] of [
    [cells([]), "transitions[0].from.cells"], [cells([{ y: 5, spans: [] }]), "transitions[0].from.cells[0].spans"],
    [cells([{ y: 5, spans: [span(1, 2), span(2, 1)] }]), "transitions[0].from.cells[0].spans[1]"],
    [cells([{ y: 10, spans: [span(1, 1)] }]), "transitions[0].from.cells[0].y"],
    [polygon([[1, 5], [2, 5]]), "transitions[0].from.polygon"],
    [polygon([[1, 5], [2, 5], [2, 6], [1, 5]]), "transitions[0].from.polygon: repeated vertex"],
    [polygon([[1, 5], [2, 6], [2, 5], [1, 6]]), "transitions[0].from.polygon: self intersection"],
    [polygon([[1, 5], [2, 5], [3, 5]]), "transitions[0].from.polygon"],
  ]) refused(change, path);
  for (const change of [
    cells([{ y: 5, spans: [span(1, 1)] }, { y: 6, spans: [span(1, 2)] }]),
    polygon([[1, 5], [2, 5], [3, 5], [3, 6], [2, 6], [1.5, 5.5], [1, 6]]),
    // Two triggers that only share an edge.
    c => { c.transitions[3].from = { level: "L0", x: 2, y: 5, width: 1, height: 1 }; },
    // A snapped landing smaller than a cell centre is Foundry's to place.
    c => { c.transitions[0].to[0] = { level: "L0", x: 9, y: 7, width: 0.4, height: 0.4 }; },
    // Two connections that land on the same passive square.
    c => { c.transitions[3].to[1] = { ...c.transitions[0].to[0], x: 9.5 }; },
  ]) validateDescription(changed(change));
  const carte = changed(polygon([[1, 5], [3, 5], [2, 7]]));
  validateDescription(carte);
  const shaped = build(carte).regions.flatMap(r => r.shapes).find(s => s.type === "polygon");
  assert.deepEqual(shaped.points, [700, 1100, 900, 1100, 800, 1300]);
});

test("other versions, missing images and wrong image sizes are refused by the reader", async () => {
  const fails = (code, bytes) => assert.rejects(readMapArchive(bytes), error => error instanceof MapError && error.code === code);
  await fails("unsupportedVersion", archiveBytes(changed(c => { c.version = 3; })));
  await fails("missingImage", siteZip([["carte.json", utf8(EXAMPLE)], ["niveaux/L0.png", PNG]]));
  await fails("imageSize", archiveBytes(changed(c => { c.levels[1].image.width = 1599; })));
  await fails("badImage", archiveBytes(example(), IMAGE_BYTES.png));
  await fails("badDescription", archiveBytes(changed(c => { c.links = []; })));
  assert.deepEqual(imageDimensions(PNG), { width: 1600, height: 1400 });
});

test("the WebP headers give their size", () => {
  const webp = (kind, write) => {
    const bytes = new Uint8Array(32);
    bytes.set(utf8("RIFF")); bytes.set(utf8(`WEBP${kind}`), 8);
    write(bytes, new DataView(bytes.buffer));
    return bytes;
  };
  const size = { width: 1600, height: 1400 };
  assert.deepEqual(imageDimensions(webp("VP8X", (b, v) => { v.setUint16(24, 1599, true); v.setUint16(27, 1399, true); })), size);
  assert.deepEqual(imageDimensions(webp("VP8L", (b, v) => { b[20] = 0x2f; v.setUint32(21, 1599 | (1399 << 14), true); })), size);
  assert.deepEqual(imageDimensions(webp("VP8 ", (b, v) => { b.set([0x9d, 0x01, 0x2a], 23); v.setUint16(26, 1600, true); v.setUint16(28, 1400, true); })), size);
  assert.equal(imageDimensions(webp("VP8 ", () => {})), null);
});

/* --------------------------------- budgets ---------------------------------- */

/** A large empty map: two levels, no walls, lights or transitions. */
function roomy() {
  const carte = example();
  carte.grid = { columns: 2000, rows: 2000, paddingCells: 2 };
  delete carte.start;
  for (const level of carte.levels) { level.walls = []; level.lights = []; delete level.drawnWalls; }
  carte.transitions = [];
  return carte;
}
const at = (level, i) => ({ level, x: (i % 1000) * 2, y: Math.floor(i / 1000) * 2, width: 1, height: 1 });
const passage = (i, to = [at("B1", i)]) => ({ id: `t${i}`, type: "passage", from: at("L0", i), to,
  twoWay: false, confirm: true, reveal: true, placement: "center", snap: true });

/** `make(n)` is accepted at `limit` and refused one past it. */
function bound(limit, make, path) {
  validateDescription(make(limit));
  assert.throws(() => validateDescription(make(limit + 1)),
    error => error.code === "badDescription" && (error.details.detail.startsWith(path) || assert.fail(error.details.detail)), path);
}

test("levels, cells, padding and text bounds", () => {
  const level = i => ({ ...roomy().levels[0], id: `L${i}`, order: i });
  bound(V2_LIMITS.levels, n => ({ ...roomy(), levels: Array.from({ length: n }, (_, i) => level(i)) }), "levels");
  for (const key of ["columns", "rows"]) bound(V2_LIMITS.cells, n => changed(c => { c.grid[key] = n; }), `grid.${key}`);
  bound(V2_LIMITS.padding, n => changed(c => { c.grid.paddingCells = n; }), "grid.paddingCells");
  bound(V2_LIMITS.text, n => changed(c => { c.name = "x".repeat(n); }), "name");
  bound(V2_LIMITS.text, n => changed(c => { c.levels[0].label = "x".repeat(n); }), "levels[0].label");
});

test("light bounds", () => {
  const source = example().levels[0].lights[0];
  bound(V2_LIMITS.lightsPerLevel, n => changed(c => { c.levels[0].lights = Array.from({ length: n }, () => ({ ...source })); }), "levels[0].lights");
  // 32 levels of 128 lights are exactly the total: no valid level count can pass it.
  assert.equal(V2_LIMITS.levels * V2_LIMITS.lightsPerLevel, V2_LIMITS.lights);
});

test("transition and destination bounds", () => {
  bound(V2_LIMITS.transitions, n => ({ ...roomy(), transitions: Array.from({ length: n }, (_, i) => passage(i)) }), "transitions");
  const many = count => Array.from({ length: count }, (_, i) => at("B1", i));
  bound(V2_LIMITS.targets, n => ({ ...roomy(), transitions: [passage(0, many(n))] }), "transitions[0].to");
  bound(V2_LIMITS.declaredTargets, n => ({ ...roomy(),
    transitions: Array.from({ length: Math.ceil(n / 32) }, (_, i) => passage(i, many(Math.min(32, n - i * 32)))) }), "transitions[512].to");
});

/** `count` one-cell spans from row `top` that never merge: each row is shifted by one cell from the last. */
const scattered = (count, top = 0) => Array.from({ length: Math.ceil(count / 1000) }, (_, row) => ({ y: top + row,
  spans: Array.from({ length: Math.min(1000, count - row * 1000) }, (_, i) => ({ x: i * 2 + row % 2, length: 1 })) }));
const spans = (count, top = 0, level = "B1") => ({ level, cells: scattered(count, top) });

test("polygon, row span and primitive bounds", () => {
  const ring = n => Array.from({ length: n }, (_, i) => ({ x: 1000 + 900 * Math.cos(2 * Math.PI * i / n), y: 1000 + 900 * Math.sin(2 * Math.PI * i / n) }));
  bound(V2_LIMITS.vertices, n => ({ ...roomy(), transitions: [passage(0, [{ level: "B1", polygon: ring(n) }])] }), "transitions[0].to[0].polygon");
  bound(V2_LIMITS.spans, n => ({ ...roomy(), transitions: [passage(0, [spans(n)])] }), "transitions[0].to[0].cells");
  // One rectangle for the source, fifteen full footprints, and the rest in a sixteenth.
  bound(V2_LIMITS.primitives, n => ({ ...roomy(), transitions: [passage(0,
    Array.from({ length: 16 }, (_, i) => spans(i < 15 ? 4096 : n - 1 - 15 * 4096, i * 10)))] }), "transitions[0].to[15]");
});

test("movement areas alone reach the primitive bound, counted as declared spans even when they merge", () => {
  const water = cells => { const carte = roomy(); carte.levels[0].areas = [{ type: "water", cells }]; return carte; };
  // Rows stacked at the same places: they would merge into 1,000 rectangles.
  const stacked = count => Array.from({ length: Math.ceil(count / 1000) }, (_, y) => ({ y,
    spans: Array.from({ length: Math.min(1000, count - y * 1000) }, (_, i) => ({ x: i * 2, length: 1 })) }));
  bound(V2_LIMITS.primitives, n => water(stacked(n)), "levels[0].areas[0].cells");
});

test("the return direction of a two-way link counts its own shapes", () => {
  // Eight links of 2 x 2,048 rectangles, built in both directions, are exactly the bound.
  const make = extra => {
    const carte = roomy();
    carte.transitions = Array.from({ length: 8 }, (_, i) => ({ ...passage(i, [spans(2048, i * 10)]), from: spans(2048, i * 10, "L0"), twoWay: true }));
    if (extra) carte.levels[0].areas = [{ type: "water", cells: scattered(1, 1500) }];
    return carte;
  };
  validateDescription(make(false));
  assert.throws(() => validateDescription(make(true)), error => error.details.detail.startsWith("transitions[7].from:"));
});

test("the combined native document bound counts walls, lights, Regions, behaviors and return travel", () => {
  const wall = { type: "wall", x1: 0, y1: 0, x2: 1, y2: 0, rules: example().levels[0].walls[0].rules };
  // Two levels, one water Region and its behavior, and a two-way passage (two sources, two landings, two behaviors).
  const make = total => {
    const carte = roomy();
    carte.levels[0].areas = [{ type: "water", cells: [{ y: 100, spans: [{ x: 1, length: 2 }] }] }];
    carte.transitions = [{ ...passage(0), twoWay: true }];
    carte.levels[1].walls = Array.from({ length: total - 2 - 2 - 6 }, () => wall);
    return carte;
  };
  assert.equal(countDocuments(make(1000)), 1000);
  bound(V2_LIMITS.documents, make, "documents");
});

/* ------------------------------- the import --------------------------------- */

let worlds = 0;
/** Foundry as the import sees it: the Scene it creates stores its own destinations relative, and can lose things. */
function services({ units = "m", damage, failUpdate = false, failDelete = false } = {}) {
  const calls = { uploads: [], scenes: [], deleted: [], updates: [], created: [] };
  let next = 0;
  const collection = documents => new Map(documents.map(d => [d._id, { ...d, id: d._id }]));
  function makeScene(data) {
    const scene = { id: data._id, name: data.name, environment: structuredClone(data.environment), initial: structuredClone(data.initial ?? {}),
      _source: { initialLevel: data.initialLevel }, levels: collection(data.levels), walls: collection(data.walls), lights: collection(data.lights),
      tiles: collection(data.tiles ?? []),
      async delete() { if (failDelete) throw new Error("denied"); calls.deleted.push(scene.id); } };
    const behavior = source => {
      const made = { id: source._id, type: source.type, system: { ...source.system, destinations: new Set(source.system.destinations) },
        async update(changes) {
          if (failUpdate) throw new Error("denied");
          calls.updates.push([source._id, changes]);
          made.system.destinations = new Set(changes["system.destinations"]);
        } };
      return made;
    };
    scene.regions = new Map(data.regions.map(region => {
      const behaviors = new Map(region.behaviors.map(source => [source._id, behavior(source)]));
      return [region._id, { id: region._id, documentName: "Region", parent: scene, behaviors,
        async createEmbeddedDocuments(type, documents) {
          calls.created.push(documents);
          for (const source of documents) behaviors.set(source._id, behavior(source));
        } }];
    }));
    return scene;
  }
  const s = {
    calls,
    game: { user: { isGM: true, can: () => true }, system: { grid: { units } }, world: { id: `v2-${++worlds}` },
      i18n: { localize: key => key } },
    files: { async createDirectory() {}, async browse() { return { files: [], dirs: [] }; },
      async upload(source, path, file) { calls.uploads.push(file.name); return { path: `${path}/${file.name}` }; } },
    Scene: { async create(data) { const scene = makeScene(data); damage?.(scene, data); calls.scenes.push({ data, scene }); return scene; } },
    randomID: () => `SceneNumber${String(++next).padStart(5, "0")}`,
    resolve: uuid => {
      const id = uuid.startsWith("..") ? uuid.slice(2) : uuid.split(".").at(-1);
      return calls.scenes.at(-1).scene.regions.get(id) ?? null;
    },
  };
  return s;
}
const FOLDER = "jdr-ninja/cartes/castle";
const archive = () => readMapArchive(archiveBytes());
const gateOf = data => teleportLinks(data).find(link => link.destinationIds.length === 3);
const stored = (scene, link) => [...scene.regions.get(link.regionId).behaviors.get(link.behaviorId).system.destinations];
const incomplete = (code, check = () => true) => error => error instanceof MapError && error.code === code && check(error.details);

test("importing the archive twice makes two independent Scenes with their own start level", async () => {
  const s = services(), read = await archive();
  const first = await importMap(read, { folder: FOLDER }, s), second = await importMap(read, { folder: FOLDER }, s);
  assert.deepEqual([first.warnings, second.warnings], [[], []]);
  const [a, b] = s.calls.scenes.map(x => x.data);
  assert.notEqual(a.initialLevel, b.initialLevel);
  for (const data of [a, b]) {
    assert.equal(data.initialLevel, data.levels[1]._id);
    assert.deepEqual(data.initial, { x: 1050, y: 1350, scale: 1 });
    assert.equal(data.environment.darknessLevel, 0.35);
    assert.deepEqual(data.environment.globalLight, { enabled: true, darkness: { min: 0, max: 0.75 } });
    assert.equal(data.lights.filter(light => !light.hidden).length, 3);
    assert.equal(Object.hasOwn(data, "tokens"), false);
  }
  assert.deepEqual(s.calls.updates, []);
  assert.deepEqual(s.calls.deleted, []);
});

test("a broken second destination is repaired with the full set, on the same behavior and settings", async () => {
  let gate, settings;
  const s = services({ damage: (scene, data) => {
    gate = gateOf(data);
    const behavior = scene.regions.get(gate.regionId).behaviors.get(gate.behaviorId);
    const list = [...behavior.system.destinations];
    list[1] = "..missingRegion";
    behavior.system.destinations = new Set(list);
    settings = { ...behavior.system, destinations: undefined };
  } });
  await importMap(await archive(), { folder: FOLDER }, s);
  const { scene } = s.calls.scenes[0];
  assert.deepEqual(stored(scene, gate), gate.destinationIds.map(id => absoluteRegionUuid(scene.id, id)));
  assert.equal(s.calls.updates.length, 1);
  assert.deepEqual({ ...scene.regions.get(gate.regionId).behaviors.get(gate.behaviorId).system, destinations: undefined }, settings);
});

test("a lost destination, a lost behavior and a foreign Scene's Region of the same id are all repaired", async () => {
  for (const damage of [
    (scene, data) => { const gate = gateOf(data); const b = scene.regions.get(gate.regionId).behaviors.get(gate.behaviorId);
      b.system.destinations = new Set([...b.system.destinations].slice(0, 2)); },
    (scene, data) => { const gate = gateOf(data); scene.regions.get(gate.regionId).behaviors.delete(gate.behaviorId); },
  ]) {
    const s = services({ damage });
    await importMap(await archive(), { folder: FOLDER }, s);
    const { scene, data } = s.calls.scenes[0];
    assert.equal(stored(scene, gateOf(data)).length, 3);
    assert.deepEqual(s.calls.deleted, []);
  }
  const s = services();
  await importMap(await archive(), { folder: FOLDER }, s);
  const { scene, data } = s.calls.scenes[0];
  const foreign = uuid => uuid.startsWith("..")
    ? { documentName: "Region", id: uuid.slice(2), parent: { id: "OtherScene" } } : s.resolve(uuid);
  assert.deepEqual(await ensureTeleports(scene, data, { resolve: foreign }), []);
  assert.equal(s.calls.updates.length, 4);
  assert(stored(scene, gateOf(data)).every(uuid => uuid.startsWith(`Scene.${scene.id}.`)));
});

test("a repair that fails deletes the Scene and names the transition", async () => {
  const damage = (scene, data) => {
    const gate = gateOf(data);
    scene.regions.get(gate.regionId).behaviors.get(gate.behaviorId).system.destinations = new Set();
  };
  const s = services({ damage, failUpdate: true });
  await assert.rejects(importMap(await archive(), { folder: FOLDER }, s), incomplete("sceneIncomplete",
    details => details.problems.includes("gate") && details.uploaded.length === 2 && details.name === "Castle"));
  assert.equal(s.calls.deleted.length, 1);
  await assert.rejects(importMap(await archive(), { folder: FOLDER }, services({ damage, failUpdate: true, failDelete: true })),
    incomplete("sceneIncompleteKept"));
});

test("with global illumination the lights wait for the dusk; without it they have no darkness range", () => {
  for (const globalLight of [false, true]) for (const sourcesEnabled of [false, true]) for (const enabled of [false, true]) {
    const data = build(changed(c => { Object.assign(c.environment, { globalLight, sourcesEnabled }); c.levels[1].lights[1].enabled = enabled; }));
    for (const light of data.lights) {
      if (globalLight) assert.deepEqual(light.config.darkness, { min: 0.25, max: 1 });
      else assert.equal(Object.hasOwn(light.config, "darkness"), false);
    }
    assert.deepEqual(data.lights.map(l => l.hidden), [!sourcesEnabled, !sourcesEnabled, !sourcesEnabled || !enabled]);
  }
});

test("global illumination ends at night, unless the map is darker than that already", () => {
  const globalLightOf = (darkness, globalLight = true) =>
    build(changed(c => Object.assign(c.environment, { darkness, globalLight }))).environment.globalLight;
  for (const darkness of [0, 0.35, 0.75]) assert.deepEqual(globalLightOf(darkness), { enabled: true, darkness: { min: 0, max: 0.75 } });
  for (const darkness of [0.76, 1]) assert.deepEqual(globalLightOf(darkness), { enabled: true });
  for (const darkness of [0, 0.35, 0.75, 0.76, 1]) assert.deepEqual(globalLightOf(darkness, false), { enabled: false });
});

test("a Scene that lost a document, its lighting or its start view is not a success", async () => {
  for (const [damage, key] of [
    [scene => scene.levels.delete([...scene.levels.keys()][0]), "levels"],
    [scene => scene.walls.delete([...scene.walls.keys()][0]), "walls"],
    [scene => scene.lights.delete([...scene.lights.keys()][0]), "lights"],
    [(scene, data) => scene.regions.delete(data.regions.find(r => r.behaviors[0]?.type === "changeLevel")._id), "regions"],
    [scene => { scene.environment.darknessLevel = 0; }, "lighting"],
    [scene => { scene.environment.globalLight.darkness.max = 1; }, "lighting"],
    [scene => { scene.initial.x += 1; }, "view"],
    [scene => { scene._source.initialLevel = null; }, "view"],
  ]) {
    const s = services({ damage });
    await assert.rejects(importMap(await archive(), { folder: FOLDER }, s),
      incomplete("sceneIncomplete", details => details.problems === `JDRNINJA.maps.incomplete.${key}`), key);
    const { scene, data } = s.calls.scenes[0];
    assert.deepEqual(missingFromScene(scene, data), [key]);
  }
});

/** The shared example with the ground floor open onto the basement. */
const open = () => changed(c => { c.levels[0].seesThrough = ["B1"]; c.levels[0].voids = [{ y: 4, spans: [{ x: 5, length: 2 }] }]; });

test("an open storey keeps the lights, gives each import its own Tile and floor ids, and changes nothing else", () => {
  const closed = build(), data = build(open());
  assert.deepEqual(data.lights, closed.lights);
  assert.deepEqual(data.walls, closed.walls);
  assert.deepEqual(data.regions.slice(0, closed.regions.length), closed.regions);
  assert.deepEqual(data.tiles.map(tile => [tile.texture.src, tile.elevation, tile.x, tile.y, tile.width, tile.height]),
    [[IMAGES.L0, 0, 1200, 1100, 1600, 1400]]);
  const [floor] = data.regions.slice(closed.regions.length);
  assert.deepEqual(floor.elevation, { bottom: -3, top: -3 });
  assert.deepEqual(floor.levels, [data.levels[1]._id, data.levels[0]._id], "from the lowest");
  const ids = made => [...made.tiles, ...made.regions.slice(closed.regions.length)].map(document => document._id);
  assert.deepEqual(ids(build(open())), ids(data));
  assert(ids(build(open(), { sceneId: "SceneBBBBBBBBBBB" })).every(id => !ids(data).includes(id)));
  assert.equal(Object.hasOwn(closed, "tiles"), false);
});

test("a Scene that lost a Tile is not a success", async () => {
  const s = services({ damage: scene => scene.tiles.clear() });
  await assert.rejects(importMap(await readMapArchive(archiveBytes(open())), { folder: FOLDER }, s),
    incomplete("sceneIncomplete", details => details.problems === "JDRNINJA.maps.incomplete.tiles"));
});

test("every locale names what an incomplete Scene lacks", async () => {
  for (const lang of ["en", "fr", "es", "de", "it"]) {
    const strings = JSON.parse(await readFile(new URL(`../lang/${lang}.json`, import.meta.url), "utf8"));
    for (const key of ["levels", "walls", "lights", "tiles", "regions", "lighting", "view", "transitions"]) {
      assert(strings[`JDRNINJA.maps.incomplete.${key}`], `${lang} ${key}`);
    }
    for (const key of ["summary.lights", "summary.transitions"]) assert(strings[`JDRNINJA.maps.${key}`], `${lang} ${key}`);
  }
});

test("a version 1 map still takes its own path: no lights, the old view and global light", () => {
  const carte = carteFixture();
  validateDescription(carte);
  const data = buildSceneData(carte, { distance: 5, units: "ft", images: { "L-1": "a", L0: "b", L1: "c" } });
  assert.equal(Object.hasOwn(data, "lights") || Object.hasOwn(data, "initial"), false);
  assert.deepEqual(data.environment, { globalLight: { enabled: true } });
});
