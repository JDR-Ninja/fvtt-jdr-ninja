import test from "node:test";
import assert from "node:assert/strict";
import { DAY_STATES, activeAt, clip, darknessRange, darknessSteps, emits, hallSpots, indoorCells, mapPlaces, roomCells, voidCells }
  from "../tools/maps-e2e-places.mjs";

const SIZE = 100;
const grid = { columns: 8, rows: 6, paddingCells: 0 };
const places = mapPlaces({ size: SIZE, shift: { x: 0, y: 0 }, grid, distance: 1 });
const lamp = (x, y, radius, extra = {}) => ({ x, y, rotation: 270, hidden: false, ...extra,
  config: { dim: radius, bright: 0, angle: 360, ...extra.config } });
const wall = (x1, y1, x2, y2, extra = {}) => ({ c: [x1, y1, x2, y2], sight: 20, light: 20, ds: 0, ...extra });

test("a light's range is read with Foundry's defaults, both bounds included", () => {
  assert.deepEqual(darknessRange(undefined), [0, 1]);
  const night = lamp(0, 0, 3, { config: { darkness: { min: 0.25, max: 1 } } });
  assert.deepEqual([0, 0.24, 0.25, 1].map(darkness => activeAt(night, darkness)), [false, false, true, true]);
  assert.equal(activeAt(lamp(0, 0, 3), 0), true);
  assert.equal(activeAt({ ...night, hidden: true }, 1), false);
  assert.equal(emits(lamp(0, 0, 0)), false);
});

test("the darkness steps and the three states come from the module's bounds", () => {
  assert.deepEqual(darknessSteps(true), [{ darkness: 0, active: false }, { darkness: 1, active: true },
    { darkness: 0.25, active: true }, { darkness: 0, active: false }]);
  assert(darknessSteps(false).every(step => step.active));
  assert.deepEqual(DAY_STATES, { day: 0, dusk: 0.5, night: 1 });
});

test("a wall close to a light leaves a nearer point, and the one behind it at the same distance", () => {
  const spot = lamp(400, 300, 7, { config: { angle: 90 } });
  // The beam points east (rotation 270): a wall 1.5 cells ahead stops the usual shares of a radius of 7 cells.
  const { beam, behind } = places.pointsOf(spot, [wall(550, 0, 550, 600)]);
  assert(beam && beam[0] < 550 && beam[0] - 400 >= SIZE / 2, `beam ${beam}`);
  assert.deepEqual(behind, [400 - (beam[0] - 400), 300]);
  assert.deepEqual(places.pointsOf(spot, [wall(455, 0, 455, 600)]).beam, [450, 300], "down to half a cell");
  assert.equal(places.pointsOf(spot, [wall(440, 0, 440, 600)]).beam, undefined, "nothing nearer than that");
  assert.deepEqual(places.pointsOf(spot, []).beam, [575, 300], "with room, a quarter of the radius as before");
});

/** A room over the cells x 2 to 4 and y 1 to 2, its south side made of two segments. */
const room = (id, extra = []) => ({ id, walls: [
  { type: "wall", x1: 2, y1: 1, x2: 5, y2: 1 }, { type: "window", x1: 2, y1: 1, x2: 2, y2: 3 },
  { type: "door", x1: 5, y1: 1, x2: 5, y2: 3 }, { type: "secretDoor", x1: 2, y1: 3, x2: 4, y2: 3 },
  { type: "wall", x1: 4, y1: 3, x2: 5, y2: 3 }, ...extra] });

test("indoors is what no flood from outside reaches: only a railing lets it through, and a void is not indoors", () => {
  assert.deepEqual([...indoorCells(room("a"), grid)], ["2,1", "3,1", "4,1", "2,2", "3,2", "4,2"]);
  const open = room("b");
  open.walls[2].type = "railing";
  assert.equal(indoorCells(open, grid).size, 0);
  const holed = { ...room("c"), voids: [{ y: 1, spans: [{ x: 2, length: 2 }] }] };
  assert.deepEqual([...voidCells(holed)], ["2,1", "3,1"]);
  assert.deepEqual([...indoorCells(holed, grid)], ["4,1", "2,2", "3,2", "4,2"]);
});

test("the cell to stand in is one room cell for every level, else one per level, else the middle", () => {
  const same = roomCells([room("a"), room("b")], grid);
  assert.deepEqual(same, { cells: [{ x: 3, y: 2 }, { x: 3, y: 2 }], note: null });
  const corner = { id: "c", walls: [{ type: "wall", x1: 0, y1: 0, x2: 1, y2: 0 }, { type: "wall", x1: 0, y1: 1, x2: 1, y2: 1 },
    { type: "wall", x1: 0, y1: 0, x2: 0, y2: 1 }, { type: "wall", x1: 1, y1: 0, x2: 1, y2: 1 }] };
  const apart = roomCells([room("a"), corner, { id: "roof", walls: [] }], grid);
  assert.deepEqual(apart.cells, [{ x: 3, y: 2 }, { x: 0, y: 0 }, { x: 4, y: 3 }]);
  assert.match(apart.note, /each level uses its own.*the middle is used: roof/);
});

test("the unlit point is one a token sees and no light reaches, indoors first", () => {
  const level = (lights, walls = [], indoors = [], voids = []) => ({ lights, walls, indoors: new Set(indoors), voids: new Set(voids) });
  const small = lamp(400, 300, 1);
  const outdoors = places.unlitPoint([level([small])]);
  assert.equal(outdoors.indoor, false);
  assert(Math.hypot(outdoors.point[0] - 400, outdoors.point[1] - 300) > 125, "beyond the radius");
  assert.deepEqual(places.unlitPoint([level([small]), level([small], [], ["0,0"])]), { index: 1, point: [50, 50], indoor: true });
  const big = lamp(50, 50, 20);
  assert.equal(places.unlitPoint([level([big], [], ["6,2"])]), null, "everything is reached");
  const shaded = places.unlitPoint([level([big], [wall(500, 0, 500, 600)], ["6,2"])]);
  assert.deepEqual(shaded, { index: 0, point: [650, 250], indoor: true });
  const window = wall(500, 0, 500, 600, { sight: 30, light: 30 });
  assert.equal(places.unlitPoint([level([big], [window], ["6,2"])]), null, "a window does not shade");
  assert.equal(places.unlitPoint([level([{ ...big, hidden: true }], [], ["6,2"])]).indoor, true, "a hidden light reaches nothing");
  assert.equal(places.unlitPoint([level([], [], ["6,2"], ["6,2"])]).indoor, false, "a void is no point of the map");
});

const floor = (walls = [], lights = [], indoors = [], voids = []) => ({ walls, lights, indoors: new Set(indoors), voids: new Set(voids) });
const dark = { enabled: false, range: [0, 1] };

test("a segment is cut to a rectangle, and a mere touch is nothing", () => {
  assert.deepEqual(clip([0, 50, 300, 50], 100, 0, 200, 100), [100, 50, 200, 50]);
  assert.equal(clip([0, 0, 100, 100], 100, 0, 200, 100), null);
  assert.equal(clip([0, 200, 300, 200], 100, 0, 200, 100), null);
});

test("two floors differ where a cell is indoors on one only or other walls touch it", () => {
  const long = floor([wall(100, 0, 100, 600)]);
  assert.deepEqual(places.differingCells(long, floor([wall(100, 0, 100, 600)])), []);
  assert.deepEqual(places.differingCells(long, floor([wall(100, 0, 100, 100), wall(100, 100, 100, 600)])).length, 0, "cut in two is the same");
  const shorter = places.differingCells(long, floor([wall(100, 0, 100, 500)]));
  assert.deepEqual(shorter, [{ x: 0, y: 5 }, { x: 1, y: 5 }]);
  assert.deepEqual(places.differingCells(floor(), floor([], [], ["3,3"])), [{ x: 3, y: 3 }]);
});

test("a floor takes a cell of its own that differs from the first, and the first follows when it is indoors there", () => {
  const rooms = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  const first = floor([], [], ["0,0", "5,3"]), second = floor([], [], ["0,0", "5,3", "6,3"]);
  assert.deepEqual(places.floorCells([first, second], rooms), [{ x: 0, y: 0 }, { x: 6, y: 3 }]);
  assert.deepEqual(places.floorCells([first, floor([wall(500, 300, 500, 400)], [], ["0,0", "5,3"])], rooms), [{ x: 5, y: 3 }, { x: 5, y: 3 }]);
  assert.deepEqual(places.floorCells([first, first], rooms), rooms);
});

test("a tower over open ground has only its own cells to show: the voids around it show the floor below", () => {
  const cells = Array.from({ length: grid.columns * grid.rows }, (_, i) => `${i % grid.columns},${Math.floor(i / grid.columns)}`);
  const around = cells.filter(key => !["2,2", "3,2"].includes(key));
  const walls = [wall(200, 200, 400, 200), wall(200, 300, 400, 300)];
  const tower = (more = {}) => ({ ...floor(more.walls ?? walls, [], ["2,2", "3,2"], around), seesFirst: true, ...more });
  const ground = floor();
  assert.equal(places.differingCells(ground, tower()).length, cells.length, "indoors, voids and walls all differ");
  assert.deepEqual(places.ownCells(ground, tower()), [{ x: 2, y: 2 }, { x: 3, y: 2 }]);
  assert.equal(places.ownCells(ground, tower({ seesFirst: false })).length, cells.length, "a void that shows nothing below");
  assert.deepEqual(places.ownCells(floor(walls, [], ["2,2", "3,2"]), tower()), [], "a tower like the floor below it");
});

test("what a token that sees nothing by itself is shown comes from the darkness, the lights and the walls", () => {
  const unlit = floor();
  assert.equal(places.shownCells([50, 50], unlit, 1, dark).length, 0);
  assert.equal(places.shownCells([50, 50], unlit, 0.5, { enabled: true, range: [0, 0.75] }).length, grid.columns * grid.rows);
  const lit = floor([wall(400, 0, 400, 600)], [lamp(550, 50, 1)]);
  assert.equal(places.shownCells([50, 50], lit, 1, dark).length, 0, "behind a wall");
  assert.deepEqual(places.shownCells([450, 50], lit, 1, dark), [{ x: 4, y: 0 }, { x: 5, y: 0 }, { x: 6, y: 0 }, { x: 5, y: 1 }]);
});

test("the places around a wall keep clear of the others and follow its distance", () => {
  const window = wall(400, 200, 400, 400, { threshold: { sight: 2 } });
  assert.deepEqual(places.sidesOf(window, [window]), [[350, 300], [450, 300]]);
  const found = places.thresholdPlaces(window, [window], "sight");
  assert.deepEqual(found, { reach: 200, near: [300, 300], far: [50, 300], target: [430, 300] });
  assert.deepEqual(places.thresholdPlaces(window, [window, wall(200, 0, 200, 600)], "sight").near, [500, 300], "the other side");
  assert.equal(places.thresholdPlaces(window, [window], "light"), null);
  assert(places.sidesOf(window, [window, wall(600, 300, 700, 300)]), "a wall further along the same line is no obstacle");
});

test("a large token is judged on the walls through it, and a free place is looked for on the same side", () => {
  const walls = [{ ...wall(400, 0, 400, 600), move: 20 }];
  const rect = { x: 300, y: 100, width: 200, height: 200 };
  assert.equal(places.wallsThrough(rect, walls).length, 1);
  assert.equal(places.wallsThrough({ ...rect, x: 200 }, walls).length, 0, "against it is clear");
  assert.equal(places.onMap({ ...rect, x: 700 }), false);
  const found = places.freePlace([350, 150], 2, walls);
  assert(found.x + found.width <= 400, `same side: ${found.x}`);
});

test("the hall check stands in a void and beside it, never across a wall, and skips a map with no void", () => {
  const level = (id, elevation, extra = {}) => ({ id, elevation, seesThrough: [], voids: [], walls: [], ...extra });
  const carte = (walls = [], voids = [{ y: 2, spans: [{ x: 2, length: 2 }] }]) => ({ grid,
    levels: [level("L0", 0, { walls }), level("L1", 4, { seesThrough: ["L0"], voids })] });
  assert.deepEqual(hallSpots(carte()), { upper: 1, lower: 0, hall: [2, 2], rail: [2, 1] });
  // A wall below along the north side of that cell: the next side is taken.
  assert.deepEqual(hallSpots(carte([{ type: "wall", x1: 1, y1: 2, x2: 4, y2: 2 }])).rail, [2, 3]);
  assert.equal(hallSpots(carte([], [])), null);
  const closed = carte();
  closed.levels[1].seesThrough = [];
  assert.equal(hallSpots(closed), null);
});
