/**
 * Translates a validated map description (see description.js) into the data of one Foundry V14 Scene: its Levels,
 * Walls, Regions and, for a hall open to the floor above, Tiles. Pure: no Foundry globals, so it runs in Node tests; the
 * Foundry side (import.js) feeds it the uploaded image paths, the world's scale and the padding shift.
 */
import { MAP_VERSION_2, levelWalls } from "./description.js";
import { COST_AREA_TYPES, planTransitions } from "./description-v2.js";
import { cellRectangles } from "./geometry.js";

export { cellRectangles };

export const GRID_SIZE = 100;
export const SCENE_PADDING = 0.25;
const SQUARE_GRID = 1;
const NONE = 0, NORMAL = 20, PROXIMITY = 30;
const REGION_VISIBILITY_LAYER = 0;
const DOOR = 1, SECRET_DOOR = 2;
const DOOR_STATE = Object.freeze({ closed: 0, open: 1, locked: 2 });
const DOOR_TYPE = Object.freeze({ door: DOOR, secretDoor: SECRET_DOOR });
/** Version 2 darkness ranges where the map has global illumination: its lights wait for the dusk, and global
 * illumination ends at night, when only lights and tokens' own vision show anything. */
export const NIGHT_LIGHTS = Object.freeze({ min: 0.25, max: 1 });
export const DAY_GLOBAL_LIGHT = Object.freeze({ min: 0, max: 0.75 });

/** How each wall type blocks movement, sight, light and sound (CONST.EDGE_SENSE_TYPES: 0 none, 20 normal,
 * 30 proximity). A window is Foundry's own « Window » wall preset: sight and light pass it only for a source close to
 * it (see the threshold set in buildSceneData). */
const WALLS = Object.freeze({
  wall: { door: 0, move: NORMAL, sight: NORMAL, light: NORMAL, sound: NORMAL },
  door: { door: DOOR, move: NORMAL, sight: NORMAL, light: NORMAL, sound: NORMAL },
  secretDoor: { door: SECRET_DOOR, move: NORMAL, sight: NORMAL, light: NORMAL, sound: NORMAL },
  window: { door: 0, move: NORMAL, sight: PROXIMITY, light: PROXIMITY, sound: NORMAL },
  railing: { door: 0, move: NORMAL, sight: NONE, light: NONE, sound: NONE },
});

const COLORS = Object.freeze({ link: "#7a5af8", floor: "#6b7280", water: "#3b82f6", ice: "#7dd3fc", squeeze: "#d97706", dropSource: "#dc2626", dropDestination: "#16a34a" });

/** Region names. The Foundry side passes localized ones; these are the fallback. A number follows each. */
export const DEFAULT_NAMES = Object.freeze({
  scene: "JDR Ninja map", level: "Level", link: "Passage between levels", stairs: "Stairs", ladder: "Ladder",
  lift: "Lift", hatch: "Hatch", ramp: "Ramp", water: "Water", ice: "Ice", squeeze: "Tight squeeze",
  dropSource: "Drop", dropDestination: "Drop landing", passage: "Passage", portal: "Portal", landing: "Arrival",
  floor: "Floor",
});

const LINK_KINDS = Object.freeze(["stairs", "ladder", "lift", "hatch", "ramp"]);
/** The difficult ground that becomes a movement cost Region. Lava and pits stay on the image. */
const COST_AREAS = COST_AREA_TYPES;

/* ---------------------------------- ids ---------------------------------- */

/** A 128-bit string hash (four 32-bit lanes, after the public-domain cyrb128), enough to derive document ids. */
function hash128(text) {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}
const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** A 16-character alphanumeric Foundry id derived from the element's path in the description. */
export function idFromPath(path) {
  let id = "";
  for (const lane of hash128(String(path))) for (let shift = 0; shift < 32; shift += 8) id += ALPHABET[((lane >>> shift) & 255) % ALPHABET.length];
  return id;
}

/** Hands out ids and never repeats one within a scene (a collision, vanishingly rare, rehashes the path). */
class Ids {
  used = new Set();
  make(path) {
    let key = String(path), attempt = 0, id = idFromPath(key);
    while (this.used.has(id)) id = idFromPath(`${key}#${++attempt}`);
    this.used.add(id);
    return id;
  }
}

/* ------------------------------- geometry -------------------------------- */

/**
 * The offset Foundry draws the scene rectangle at: its square grid's `calculateDimensions` pads each side by
 * `ceil(padding * length / size)` whole grid spaces.
 */
export function paddingShift(width, height, size = GRID_SIZE, padding = SCENE_PADDING) {
  // Same expression order as Foundry's (`* (1 / size)`), so a rounding edge case cannot differ.
  return { x: Math.ceil((padding * width) * (1 / size)) * size, y: Math.ceil((padding * height) * (1 / size)) * size };
}

/** The row spans of a list of `{x, y}` cells. */
export function cellsToMap(cells) {
  const rows = new Map();
  for (const { x, y } of cells ?? []) {
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push(x);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([y, xs]) => ({ y, spans: runs(xs) }));
}
function runs(xs) {
  const spans = [];
  for (const x of [...new Set(xs)].sort((a, b) => a - b)) {
    const last = spans.at(-1);
    if (last && last.x + last.length === x) last.length++;
    else spans.push({ x, length: 1 });
  }
  return spans;
}

/* ------------------------------ open storeys ----------------------------- */

/** A floor stops sight, light and sound, and nothing else: movement and the drawing stay as they are. */
const FLOOR_SURFACE = Object.freeze({ placement: "bottom", light: true, sight: true, sound: true,
  move: false, occlusion: false, exposure: false, culling: false });

/**
 * Lets the levels a map joins by `seesThrough` (a hall and the gallery above it) see each other, without anyone seeing
 * through a floor. Changes `levels` in place and returns the Tiles and floor Regions this takes; without
 * `seesThrough`, nothing changes.
 *
 * @param {object[]} levels    The Level data, `visibility.levels` holding what the map says each one sees.
 * @param {object} options
 * @param {{x: number, y: number, width: number, height: number}} options.area  The scene rectangle, padding cells in.
 * @param {(levelId: string) => object[]} options.holes  The Region hole shapes of a level's voids.
 * @param {(key: string) => string} options.makeId
 * @param {() => string} options.floorName
 */
function openStoreys(levels, { area, holes, makeId, floorName }) {
  const sees = new Map(levels.map(level => [level._id, [...level.visibility.levels]]));
  // Foundry shows a token of another level only if the viewed level lists it: the hall has to list its gallery too.
  for (const upper of levels) {
    for (const lower of levels.filter(level => sees.get(upper._id).includes(level._id))) {
      if (!lower.visibility.levels.includes(upper._id)) lower.visibility.levels.push(upper._id);
    }
  }
  const byHeight = [...levels].sort((a, b) => a.elevation.bottom - b.elevation.bottom);

  // A level's background is drawn over every level that level is seen from, and would hide the hall. A Tile is drawn
  // on its own levels only: this one and those above that look down on it.
  const tiles = [];
  for (const level of byHeight) {
    if (!sees.get(level._id).length) continue;
    const above = byHeight.filter(other => other.elevation.bottom > level.elevation.bottom && sees.get(other._id).includes(level._id));
    tiles.push({ _id: makeId(`tiles/${level._id}`), texture: { src: level.background.src, fit: "fill" },
      x: area.x + area.width / 2, y: area.y + area.height / 2, width: area.width, height: area.height,
      elevation: level.elevation.bottom, levels: [level._id, ...above.map(other => other._id)],
      // Below anything the Gamemaster adds at the same height.
      sort: -1, locked: true, restrictions: { light: true, weather: true } });
    level.background = { src: null };
  }

  // The groups of levels that see one another, directly or in a chain.
  let groups = [];
  for (const level of levels) {
    const linked = new Set([level._id, ...level.visibility.levels]);
    const joined = groups.filter(group => [...linked].some(id => group.has(id)));
    groups = [...groups.filter(group => !joined.includes(group)), new Set([...linked, ...joined.flatMap(group => [...group])])];
  }

  // One floor under each level that stands between two levels of a group, whether the group skips it or not.
  const regions = [];
  for (let i = 1; i < byHeight.length; i++) {
    const below = byHeight[i - 1], level = byHeight[i];
    const inGroup = groups.filter(group => group.size > 1 && byHeight.slice(0, i).some(l => group.has(l._id))
      && byHeight.slice(i).some(l => group.has(l._id)));
    if (!inGroup.length || level.elevation.bottom === below.elevation.bottom) continue;
    // Foundry tests a floor against the level a ray leaves and the level it reaches: every linked level lists it.
    const members = byHeight.filter(l => inGroup.some(group => group.has(l._id))).map(l => l._id);
    // Halfway up the storey below: at the floor's own height, a token at a railing would see through the floor it
    // stands on, its eyes being above it.
    const height = round((below.elevation.bottom + level.elevation.bottom) / 2);
    const key = `floors/${level._id}`;
    regions.push({ _id: makeId(`${key}/region`), name: floorName(), color: COLORS.floor,
      shapes: [{ type: "rectangle", hole: false, ...area, anchorX: 0, anchorY: 0, rotation: 0, gridBased: false }, ...holes(level._id)],
      elevation: { bottom: height, top: height }, levels: members, visibility: REGION_VISIBILITY_LAYER,
      behaviors: [{ _id: makeId(`${key}/behavior`), name: "", type: "defineSurface", system: { ...FLOOR_SURFACE } }] });
  }
  return { tiles, regions };
}

/* ------------------------------- the scene ------------------------------- */

/** The scene's distance per grid space and its units, from the world's game system: metres or, otherwise, feet. */
export function sceneScale(carte, units) {
  return String(units ?? "").trim().toLowerCase() === "m"
    ? { distance: carte.scale.metresPerCell, units: "m" } : { distance: carte.scale.feetPerCell, units: "ft" };
}

/** Rounds away float noise (and a negative zero) from an elevation. */
const round = value => Math.round(value * 1e6) / 1e6 + 0;

/**
 * The creation data of the Scene, as `Scene.create(data, { keepId: true })` takes it.
 *
 * @param {object} carte               A description accepted by validateDescription (version 1 or 2).
 * @param {object} options
 * @param {number} options.distance    Distance of one grid space, in `units`.
 * @param {string} options.units       "m" or "ft".
 * @param {Record<string, string>} options.images  The uploaded image path of each level, by description level id.
 * @param {number} [options.gridSize=100]
 * @param {number} [options.padding=0.25]          The Scene padding.
 * @param {{x: number, y: number}} [options.paddingShift]  Foundry's own shift for that padding (see paddingShift).
 * @param {string} [options.sceneId]   The Scene's id; derived from the description when absent.
 * @param {string[]} [options.movementActions]     The movement actions a movement cost Region sets (squeeze: all).
 * @param {Partial<typeof DEFAULT_NAMES>} [options.names]  Localized names.
 * @param {Map<string, string>} [options.transitionIds]  Version 2: filled with the transition of each behavior id.
 */
export function buildSceneData(carte, options = {}) {
  if (carte.version === MAP_VERSION_2) return buildSceneDataV2(carte, options);
  const { distance, units, images = {} } = options;
  if (!(distance > 0) || !units) throw new TypeError("buildSceneData needs the distance and the units of a grid space");
  const size = options.gridSize ?? GRID_SIZE;
  const padding = options.padding ?? SCENE_PADDING;
  const names = { ...DEFAULT_NAMES, ...options.names };
  const movementActions = options.movementActions?.length ? options.movementActions : ["walk"];
  const { columns, rows, paddingCells: pad } = carte.grid;
  const width = (columns + 2 * pad) * size, height = (rows + 2 * pad) * size;
  const shift = options.paddingShift ?? paddingShift(width, height, size, padding);
  const px = x => shift.x + (x + pad) * size;
  const py = y => shift.y + (y + pad) * size;
  // A wall's ends are whole pixels; the same point always rounds the same way, so walls that meet still do.
  const end = (x, y) => [Math.round(px(x)), Math.round(py(y))];
  const ids = new Ids();

  const levels = [], walls = [], regions = [];
  const sceneId = options.sceneId ?? ids.make("scene");
  ids.used.add(sceneId);
  const byId = new Map();
  for (const [index, level] of carte.levels.entries()) {
    const band = { bottom: round(level.elevation * distance), top: round((level.elevation + level.height) * distance) };
    byId.set(level.id, { id: ids.make(`levels/${index}`), band });
  }
  for (const [index, level] of carte.levels.entries()) {
    const { id, band } = byId.get(level.id);
    const src = images[level.id];
    if (typeof src !== "string" || !src) throw new TypeError(`No uploaded image for the level ${level.id}`);
    levels.push({
      _id: id, name: level.label?.trim() || `${names.level} ${level.order}`, sort: level.order,
      elevation: { ...band }, background: { src }, textures: { fit: "fill" },
      visibility: { levels: (level.seesThrough ?? []).map(other => byId.get(other).id) },
    });
    for (const [i, wall] of levelWalls(level).entries()) {
      walls.push({ _id: ids.make(`levels/${index}/walls/${i}`), c: [...end(wall.x1, wall.y1), ...end(wall.x2, wall.y2)],
        levels: [id], ...WALLS[wall.type], ds: 0, dir: 0,
        // The preset's range: two grid spaces, in the scene's distance units, fading in.
        ...(wall.type === "window" && { threshold: { light: 2 * distance, sight: 2 * distance, attenuation: true } }) });
    }
  }

  const shapes = map => cellRectangles(map).map(r => ({ type: "rectangle", hole: false, x: px(r.x), y: py(r.y),
    width: r.width * size, height: r.height * size, anchorX: 0, anchorY: 0, rotation: 0, gridBased: false }));
  const counters = {};
  const nameOf = (kind, base) => `${base} ${counters[kind] = (counters[kind] ?? 0) + 1}`;
  const region = (path, name, color, map, levelIds, band, behaviors = []) => {
    const shape = shapes(map);
    if (!shape.length) return null;
    return { _id: ids.make(`${path}/region`), name, color, shapes: shape, elevation: { ...band }, levels: levelIds,
      visibility: REGION_VISIBILITY_LAYER, behaviors };
  };
  const behavior = (path, type, system) => ({ _id: ids.make(`${path}/behavior`), name: "", type, system });

  // Links: one Region over the stair's cells, in every level it joins, that offers the level change.
  for (const [i, link] of (carte.links ?? []).entries()) {
    const joined = link.levels.map(id => byId.get(id));
    const band = { bottom: Math.min(...joined.map(l => l.band.bottom)), top: Math.max(...joined.map(l => l.band.top)) };
    const path = `links/${i}`, kind = LINK_KINDS.includes(link.type) ? link.type : "link";
    const made = region(path, nameOf(kind, names[kind]), COLORS.link, cellsToMap(link.cells),
      joined.map(l => l.id), band, [behavior(path, "changeLevel", { movementActions: [] })]);
    if (made) regions.push(made);
  }
  // Difficult ground: walking costs double; a tight squeeze doubles every movement action.
  for (const [index, level] of carte.levels.entries()) {
    const { id, band } = byId.get(level.id);
    for (const [i, area] of (level.areas ?? []).entries()) {
      if (!COST_AREAS.includes(area.type)) continue;
      const path = `levels/${index}/areas/${i}`;
      const difficulties = area.type === "squeeze" ? Object.fromEntries(movementActions.map(action => [action, 2])) : { walk: 2 };
      const made = region(path, nameOf(area.type, names[area.type]), COLORS[area.type], area.cells, [id], band,
        [behavior(path, "modifyMovementCost", { difficulties })]);
      if (made) regions.push(made);
    }
  }
  // Drops: a landing Region on the level below and a Region on the level above that teleports into it. The
  // destination is a Region of the same Scene, written as the relative UUID Foundry itself stores for one: `..<id>`.
  // The landing Region is flat, at the lower floor: Foundry clamps a teleported token's elevation into the
  // destination Region's range (`RegionDocument#clampElevation`, feet and head), so a Region as tall as the floor would
  // leave a falling token near that floor's ceiling. A Region whose bottom equals its top is valid and tests as
  // containing exactly that elevation, so the token lands at the floor's base.
  for (const [i, drop] of (carte.drops ?? []).entries()) {
    const from = byId.get(drop.from), to = byId.get(drop.to);
    const landing = region(`drops/${i}/to`, nameOf("dropDestination", names.dropDestination), COLORS.dropDestination,
      drop.cells, [to.id], { bottom: to.band.bottom, top: to.band.bottom });
    if (!landing) continue;
    const path = `drops/${i}/from`;
    const source = region(path, nameOf("dropSource", names.dropSource), COLORS.dropSource, drop.cells, [from.id], from.band,
      [behavior(path, "teleportToken", { destinations: [relativeRegionUuid(landing._id)], placement: "relative" })]);
    regions.push(landing, source);
  }

  const open = openStoreys(levels, {
    area: { x: shift.x, y: shift.y, width, height }, makeId: key => ids.make(key), floorName: () => nameOf("floor", names.floor),
    holes: id => shapes(carte.levels.find(level => byId.get(level.id).id === id).voids).map(shape => ({ ...shape, hole: true })),
  });
  regions.push(...open.regions);

  const initial = carte.levels.find(level => level.order === 0) ?? carte.levels[0];
  return {
    _id: sceneId, name: carte.name?.trim() || names.scene,
    width, height, padding,
    grid: { type: SQUARE_GRID, size, distance, units },
    tokenVision: true, environment: { globalLight: { enabled: true } },
    initialLevel: byId.get(initial.id).id,
    levels, walls, regions,
    ...(open.tiles.length && { tiles: open.tiles }),
  };
}

/* ------------------------------- version 2 ------------------------------- */

/** A Region name can reach a teleport dialog as markup: what would be read as markup becomes a look-alike character. */
const plain = text => String(text ?? "").replace(/['`]/g, "’").replace(/"([^"]*)"/g, "“$1”").replace(/"/g, "”")
  .replace(/&/g, "＆").replace(/</g, "‹").replace(/>/g, "›").trim();

/**
 * The Scene of a version 2 description. Every document id derives from the Scene's own, so two imports of one archive
 * share none. Positions go through one transform: `shift + (cell + padding) * size`.
 */
function buildSceneDataV2(carte, options) {
  const { distance, units, images = {} } = options;
  if (!(distance > 0) || !units) throw new TypeError("buildSceneData needs the distance and the units of a grid space");
  const size = options.gridSize ?? GRID_SIZE;
  const padding = options.padding ?? SCENE_PADDING;
  const names = { ...DEFAULT_NAMES, ...options.names };
  const movementActions = options.movementActions?.length ? options.movementActions : ["walk"];
  const { columns, rows, paddingCells: pad } = carte.grid;
  const width = (columns + 2 * pad) * size, height = (rows + 2 * pad) * size;
  const shift = options.paddingShift ?? paddingShift(width, height, size, padding);
  const px = x => shift.x + (x + pad) * size;
  const py = y => shift.y + (y + pad) * size;
  const end = (x, y) => [Math.round(px(x)), Math.round(py(y))];
  const ids = new Ids();
  const sceneId = options.sceneId ?? ids.make("scene");
  ids.used.add(sceneId);
  const make = path => ids.make(`${sceneId}/${path}`);
  const scaled = cells => round(cells * distance);

  const byId = new Map();
  for (const [index, level] of carte.levels.entries()) {
    const band = { bottom: scaled(level.elevation), top: scaled(level.elevation + level.height) };
    byId.set(level.id, { id: make(`levels/${index}`), band, name: level.label?.trim() || `${names.level} ${level.order}` });
  }

  const { sourcesEnabled, globalLight, darkness } = carte.environment;
  const levels = [], walls = [], lights = [], regions = [];
  for (const [index, level] of carte.levels.entries()) {
    const { id, band, name } = byId.get(level.id);
    const src = images[level.id];
    if (typeof src !== "string" || !src) throw new TypeError(`No uploaded image for the level ${level.id}`);
    levels.push({ _id: id, name, sort: level.order, elevation: { ...band }, background: { src }, textures: { fit: "fill" },
      visibility: { levels: level.seesThrough.map(other => byId.get(other).id) } });
    for (const [i, wall] of levelWalls(level).entries()) {
      const { rules } = wall;
      const threshold = sense => Object.hasOwn(rules.distance, sense) ? scaled(rules.distance[sense]) : null;
      walls.push({ _id: make(`levels/${index}/walls/${i}`), c: [...end(wall.x1, wall.y1), ...end(wall.x2, wall.y2)], levels: [id],
        door: DOOR_TYPE[wall.type] ?? 0, ds: wall.state ? DOOR_STATE[wall.state] : 0, dir: 0,
        move: rules.move, sight: rules.sight, light: rules.light, sound: rules.sound,
        threshold: { light: threshold("light"), sight: threshold("sight"), sound: threshold("sound"), attenuation: rules.attenuation } });
    }
    for (const [i, source] of level.lights.entries()) {
      lights.push({ _id: make(`levels/${index}/lights/${i}`), x: Math.round(px(source.x)), y: Math.round(py(source.y)),
        elevation: band.bottom, levels: [id], rotation: (source.direction + 270) % 360, walls: true, vision: false,
        hidden: !sourcesEnabled || !source.enabled,
        // Without global illumination the players depend on the sources even by day: no range then.
        config: { dim: scaled(source.dim), bright: scaled(source.bright), color: source.color, alpha: source.alpha, angle: source.angle,
          ...(globalLight && { darkness: { ...NIGHT_LIGHTS } }) } });
    }
  }

  const rectangle = r => ({ type: "rectangle", hole: false, x: px(r.x), y: py(r.y), width: r.width * size, height: r.height * size,
    anchorX: 0, anchorY: 0, rotation: 0, gridBased: false });
  const shapesOf = footprint => footprint.polygon
    ? [{ type: "polygon", hole: false, points: footprint.polygon.flatMap(p => [px(p.x), py(p.y)]), gridBased: false }]
    : (footprint.cells ? cellRectangles(footprint.cells) : [footprint]).map(rectangle);
  const counters = {};
  const nameOf = kind => `${names[kind]} ${counters[kind] = (counters[kind] ?? 0) + 1}`;
  const region = (path, name, color, shapes, levelIds, band, behaviors = []) => ({ _id: make(`${path}/region`), name, color,
    shapes, elevation: { ...band }, levels: levelIds, visibility: REGION_VISIBILITY_LAYER, behaviors });
  const behavior = (path, type, system) => ({ _id: make(`${path}/behavior`), name: "", type, system });

  for (const [index, level] of carte.levels.entries()) {
    const { id, band } = byId.get(level.id);
    for (const [i, area] of level.areas.entries()) {
      if (!COST_AREAS.includes(area.type)) continue;
      const shapes = cellRectangles(area.cells).map(rectangle);
      if (!shapes.length) continue;
      const path = `levels/${index}/areas/${i}`;
      const difficulties = area.type === "squeeze" ? Object.fromEntries(movementActions.map(action => [action, 2])) : { walk: 2 };
      regions.push(region(path, nameOf(area.type), COLORS[area.type], shapes, [id], band, [behavior(path, "modifyMovementCost", { difficulties })]));
    }
  }

  for (const step of planTransitions(carte)) {
    const { item } = step, path = `transitions/${step.index}/${step.direction ?? 0}`;
    if (step.kind === "changeLevel") {
      const joined = step.levels.map(id => byId.get(id));
      const band = { bottom: Math.min(...joined.map(l => l.band.bottom)), top: Math.max(...joined.map(l => l.band.top)) };
      const made = behavior(path, "changeLevel", { movementActions: [] });
      options.transitionIds?.set(made._id, item.id);
      regions.push(region(path, nameOf(item.type), COLORS.link, shapesOf(step.source), joined.map(l => l.id), band, [made]));
      continue;
    }
    const drop = item.type === "drop";
    // A landing is flat at the base of its floor, or Foundry would leave an arriving token high in the floor's band.
    const landings = step.destinations.map((target, i) => {
      const to = byId.get(target.level);
      return region(`${path}/to/${i}`, `${plain(to.name) || names.level} · ${names.landing} ${i + 1}`,
        drop ? COLORS.dropDestination : COLORS.link, shapesOf(target), [to.id], { bottom: to.band.bottom, top: to.band.bottom });
    });
    const from = byId.get(step.source.level);
    const made = behavior(path, "teleportToken", { destinations: landings.map(l => relativeRegionUuid(l._id)),
      placement: item.placement, snap: item.snap, choice: item.confirm, revealed: item.reveal });
    options.transitionIds?.set(made._id, item.id);
    regions.push(...landings, region(`${path}/from`, nameOf(drop ? "dropSource" : item.type), drop ? COLORS.dropSource : COLORS.link,
      shapesOf(step.source), [from.id], from.band, [made]));
  }

  const open = openStoreys(levels, {
    area: { x: shift.x, y: shift.y, width, height }, makeId: make, floorName: () => nameOf("floor"),
    holes: id => cellRectangles(carte.levels.find(level => byId.get(level.id).id === id).voids).map(r => ({ ...rectangle(r), hole: true })),
  });
  regions.push(...open.regions);

  const { start } = carte;
  const first = start ? carte.levels.find(level => level.id === start.level)
    : carte.levels.find(level => level.order === 0) ?? carte.levels[0];
  return {
    _id: sceneId, name: carte.name.trim(), width, height, padding,
    grid: { type: SQUARE_GRID, size, distance, units },
    tokenVision: true,
    // A map darker than the range's end asked for global illumination at that darkness: Foundry's default covers it.
    environment: { darknessLevel: darkness, globalLight: { enabled: globalLight,
      ...(globalLight && darkness <= DAY_GLOBAL_LIGHT.max && { darkness: { ...DAY_GLOBAL_LIGHT } }) } },
    initialLevel: byId.get(first.id).id,
    ...(start && { initial: { x: Math.round(px(start.x)), y: Math.round(py(start.y)), scale: 1 } }),
    levels, walls, lights, regions,
    ...(open.tiles.length && { tiles: open.tiles }),
  };
}

/** A Region of the same Scene, as a UUID relative to a behavior of another Region: up to the Scene, then the id. */
export const relativeRegionUuid = regionId => `..${regionId}`;
export const absoluteRegionUuid = (sceneId, regionId) => `Scene.${sceneId}.Region.${regionId}`;

/** The teleport behaviors of a Scene's data and every Region each one leads to. */
export function teleportLinks(sceneData) {
  return sceneData.regions.flatMap(region => region.behaviors.filter(b => b.type === "teleportToken").map(b => ({
    regionId: region._id, behaviorId: b._id, destinationIds: b.system.destinations.map(uuid => uuid.replace(/^\.\./, "")),
  })));
}

/* ------------------------------ destination ------------------------------ */

/** Lowercase ASCII letters and digits of a map name, joined by hyphens, for a folder name. */
export function slugify(text, fallback = "carte") {
  const slug = String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  return slug || fallback;
}

const two = value => String(value).padStart(2, "0");
/** `jdr-ninja/cartes/<slug>-<YYYYMMDD-HHmmss>`, the stamp in the browser's local time. */
export function defaultFolder(name, now = new Date()) {
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return `jdr-ninja/cartes/${slugify(name)}-${stamp}`;
}

/**
 * A destination folder in the `data` source: forward slashes, segments of letters, digits, dots, hyphens and
 * underscores only (no `.` or `..` segment), so the path means the same everywhere. Returns null when invalid.
 */
export function normalizeFolder(input) {
  const path = String(input ?? "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const segments = path.split("/");
  const valid = path.length > 0 && path.length <= 200 && segments.length <= 10
    && segments.every(segment => /^[A-Za-z0-9._-]+$/.test(segment) && segment !== "." && segment !== "..");
  return valid ? segments.join("/") : null;
}
