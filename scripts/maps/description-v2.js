/**
 * Version 2 of `carte.json`: strict validation and the plan of the native documents it expands into. Pure.
 *
 * Unknown keys are refused at every depth, the budgets are checked (the documents after expansion included) and nothing
 * is repaired: every failure is a `badDescription` whose `detail` is the path of the offending value.
 */
import { MapError } from "./errors.js";
import { AREA_TYPES, WALL_TYPES, imageExtension, isSafeEntryName, levelWalls } from "./description.js";
import { cellRectangles, footprintKey, footprintPieces, piecesOverlap, polygonProblem } from "./geometry.js";

export const V2_LIMITS = Object.freeze({
  levels: 32, cells: 2000, padding: 50, text: 200, lightsPerLevel: 128, lights: 4096, transitions: 4096, targets: 32,
  declaredTargets: 16384, vertices: 1024, spans: 4096, primitives: 65536, documents: 250000,
});

/** Transition types that are a native level change over one footprint. */
export const LEVEL_CHANGE_TYPES = Object.freeze(["stairs", "ladder", "lift", "hatch", "ramp"]);
export const TRANSITION_TYPES = Object.freeze([...LEVEL_CHANGE_TYPES, "passage", "portal", "drop"]);
export const PLACEMENTS = Object.freeze(["center", "relative", "random"]);
/** The difficult ground that becomes a movement cost Region. */
export const COST_AREA_TYPES = Object.freeze(["water", "ice", "squeeze"]);
const DOOR_TYPES = ["door", "secretDoor"];
const DOOR_STATES = ["closed", "open", "locked"];
const SENSES = ["sight", "light", "sound"];
const SENSE_VALUES = [0, 10, 20, 30, 40];
const THRESHOLD_VALUES = [30, 40];
const ID = /^[A-Za-z0-9_-]{1,64}$/;

const bad = detail => { throw new MapError("badDescription", { detail }); };
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isInt = value => Number.isSafeInteger(value);
const isNumber = value => typeof value === "number" && Number.isFinite(value);

/** An object with every required key, any of the optional ones and nothing else. */
function shape(value, path, required, optional = []) {
  if (!isObject(value)) bad(path);
  const prefix = path ? `${path}.` : "";
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) bad(`${prefix}${key.slice(0, 40)}: unknown field`);
  }
  for (const key of required) if (!Object.hasOwn(value, key)) bad(`${prefix}${key}: missing`);
}

function list(value, path, max = V2_LIMITS.documents) {
  if (!Array.isArray(value)) bad(path);
  if (value.length > max) bad(`${path}: more than ${max} entries`);
  return value;
}

const id = (value, path) => { if (typeof value !== "string" || !ID.test(value)) bad(path); return value; };

/* ------------------------------- the levels ------------------------------- */

function rowSpans(rows, path, bounds) {
  for (const [i, row] of list(rows, path).entries()) {
    const at = `${path}[${i}]`;
    shape(row, at, ["y", "spans"]);
    if (!isInt(row.y) || row.y < bounds.minY || row.y >= bounds.maxY) bad(`${at}.y`);
    for (const [j, span] of list(row.spans, `${at}.spans`).entries()) {
      const spanAt = `${at}.spans[${j}]`;
      shape(span, spanAt, ["x", "length"]);
      if (!isInt(span.x) || !isInt(span.length) || span.length < 1
        || span.x < bounds.minX || span.x + span.length > bounds.maxX) bad(spanAt);
    }
  }
}

function segment(wall, path, drawn, position) {
  shape(wall, path, ["type", "x1", "y1", "x2", "y2", "rules"], ["state"]);
  if (!WALL_TYPES.includes(wall.type)) bad(`${path}.type`);
  for (const key of ["x1", "y1", "x2", "y2"]) {
    if (!isNumber(wall[key]) || (!drawn && !isInt(wall[key]))) bad(`${path}.${key}`);
  }
  if (!position(wall.x1, wall.y1) || !position(wall.x2, wall.y2)) bad(`${path}: outside the grid`);
  if (drawn) {
    // Ends that round to the same pixel make no wall.
    if (Math.round(wall.x1 * 100) === Math.round(wall.x2 * 100) && Math.round(wall.y1 * 100) === Math.round(wall.y2 * 100)) bad(`${path}: no length`);
  } else if (!(wall.x1 <= wall.x2 && wall.y1 <= wall.y2 && (wall.x1 === wall.x2) !== (wall.y1 === wall.y2))) bad(path);

  if (DOOR_TYPES.includes(wall.type)) {
    if (!DOOR_STATES.includes(wall.state)) bad(`${path}.state`);
  } else if (Object.hasOwn(wall, "state")) bad(`${path}.state: only a door has a state`);

  const rules = wall.rules, at = `${path}.rules`;
  shape(rules, at, [...SENSES, "move", "distance", "attenuation"]);
  for (const sense of SENSES) if (!SENSE_VALUES.includes(rules[sense])) bad(`${at}.${sense}`);
  if (rules.move !== 0 && rules.move !== 20) bad(`${at}.move`);
  const active = SENSES.filter(sense => THRESHOLD_VALUES.includes(rules[sense]));
  shape(rules.distance, `${at}.distance`, active);
  for (const sense of active) {
    if (!isNumber(rules.distance[sense]) || rules.distance[sense] <= 0) bad(`${at}.distance.${sense}`);
  }
  if (typeof rules.attenuation !== "boolean" || (!active.length && rules.attenuation)) bad(`${at}.attenuation`);
}

function light(source, path, grid) {
  shape(source, path, ["x", "y", "dim", "bright", "color", "alpha", "angle", "direction", "enabled"]);
  if (!isNumber(source.x) || source.x < 0 || source.x > grid.columns) bad(`${path}.x`);
  if (!isNumber(source.y) || source.y < 0 || source.y > grid.rows) bad(`${path}.y`);
  if (!isNumber(source.dim) || source.dim < 0) bad(`${path}.dim`);
  if (!isNumber(source.bright) || source.bright < 0) bad(`${path}.bright`);
  if (typeof source.color !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(source.color)) bad(`${path}.color`);
  if (!isNumber(source.alpha) || source.alpha < 0 || source.alpha > 1) bad(`${path}.alpha`);
  if (!isNumber(source.angle) || source.angle <= 0 || source.angle > 360) bad(`${path}.angle`);
  if (!isNumber(source.direction) || source.direction < 0 || source.direction >= 360) bad(`${path}.direction`);
  if (typeof source.enabled !== "boolean") bad(`${path}.enabled`);
}

/* ----------------------------- the transitions ---------------------------- */

function endpoint(value, path, levelIds, grid) {
  if (!isObject(value)) bad(path);
  const kind = Object.hasOwn(value, "cells") ? "cells" : Object.hasOwn(value, "polygon") ? "polygon" : "rectangle";
  shape(value, path, kind === "rectangle" ? ["level", "x", "y", "width", "height"] : ["level", kind]);
  if (!levelIds.has(value.level)) bad(`${path}.level`);
  if (kind === "rectangle") {
    for (const key of ["x", "y", "width", "height"]) if (!isNumber(value[key])) bad(`${path}.${key}`);
    if (value.width <= 0) bad(`${path}.width`);
    if (value.height <= 0) bad(`${path}.height`);
    if (value.x < 0 || value.x + value.width > grid.columns) bad(`${path}.x: outside the grid`);
    if (value.y < 0 || value.y + value.height > grid.rows) bad(`${path}.y: outside the grid`);
  } else if (kind === "cells") {
    const rows = list(value.cells, `${path}.cells`, V2_LIMITS.spans);
    if (!rows.length) bad(`${path}.cells`);
    let declared = 0;
    const taken = new Map();
    for (const [i, row] of rows.entries()) {
      const at = `${path}.cells[${i}]`;
      shape(row, at, ["y", "spans"]);
      if (!isInt(row.y) || row.y < 0 || row.y >= grid.rows) bad(`${at}.y`);
      const spans = list(row.spans, `${at}.spans`, V2_LIMITS.spans);
      if (!spans.length) bad(`${at}.spans`);
      declared += spans.length;
      if (declared > V2_LIMITS.spans) bad(`${path}.cells: more than ${V2_LIMITS.spans} row spans`);
      if (!taken.has(row.y)) taken.set(row.y, []);
      for (const [j, span] of spans.entries()) {
        const spanAt = `${at}.spans[${j}]`;
        shape(span, spanAt, ["x", "length"]);
        if (!isInt(span.x) || !isInt(span.length) || span.length < 1 || span.x < 0 || span.x + span.length > grid.columns) bad(spanAt);
        taken.get(row.y).push({ x: span.x, end: span.x + span.length, at: spanAt });
      }
    }
    for (const spans of taken.values()) {
      spans.sort((a, b) => a.x - b.x);
      for (let i = 1; i < spans.length; i++) if (spans[i].x < spans[i - 1].end) bad(`${spans[i].at}: overlaps a span`);
    }
  } else {
    const points = list(value.polygon, `${path}.polygon`, V2_LIMITS.vertices);
    if (points.length < 3) bad(`${path}.polygon`);
    for (const [i, point] of points.entries()) {
      const at = `${path}.polygon[${i}]`;
      shape(point, at, ["x", "y"]);
      if (!isNumber(point.x) || point.x < 0 || point.x > grid.columns) bad(`${at}.x`);
      if (!isNumber(point.y) || point.y < 0 || point.y > grid.rows) bad(`${at}.y`);
    }
    const problem = polygonProblem(points);
    if (problem) bad(`${path}.polygon: ${problem}`);
  }
}

function transition(value, path, levels, grid, budget) {
  shape(value, path, ["id", "type", "from", "to", "twoWay", "confirm", "reveal", "snap", "placement"]);
  id(value.id, `${path}.id`);
  if (!TRANSITION_TYPES.includes(value.type)) bad(`${path}.type`);
  for (const key of ["twoWay", "confirm", "reveal", "snap"]) if (typeof value[key] !== "boolean") bad(`${path}.${key}`);
  if (!PLACEMENTS.includes(value.placement)) bad(`${path}.placement`);
  const to = list(value.to, `${path}.to`, V2_LIMITS.targets);
  if (!to.length) bad(`${path}.to`);
  budget.targets += to.length;
  if (budget.targets > V2_LIMITS.declaredTargets) bad(`${path}.to: more than ${V2_LIMITS.declaredTargets} destinations in all`);
  endpoint(value.from, `${path}.from`, levels, grid);
  const seen = new Set();
  for (const [i, target] of to.entries()) {
    const at = `${path}.to[${i}]`;
    endpoint(target, at, levels, grid);
    const key = `${target.level}|${footprintKey(target)}`;
    if (seen.has(key)) bad(`${at}: duplicate destination`);
    seen.add(key);
  }

  if (LEVEL_CHANGE_TYPES.includes(value.type)) {
    for (const key of ["twoWay", "confirm", "reveal"]) if (!value[key]) bad(`${path}.${key}: a level change is two-way, confirmed and revealed`);
    const source = footprintKey(value.from), joined = new Set([value.from.level]);
    for (const [i, target] of to.entries()) {
      if (joined.has(target.level)) bad(`${path}.to[${i}].level: a level change joins distinct levels`);
      joined.add(target.level);
      if (footprintKey(target) !== source) bad(`${path}.to[${i}]: a level change needs the same footprint on each level`);
    }
  } else if (value.type === "drop") {
    if (to.length !== 1) bad(`${path}.to: a drop has one destination`);
    for (const key of ["twoWay", "confirm", "reveal"]) if (value[key]) bad(`${path}.${key}: a drop is one-way and automatic`);
    if (value.placement !== "relative") bad(`${path}.placement: a drop uses relative placement`);
    if (!(levels.get(to[0].level).elevation < levels.get(value.from.level).elevation)) bad(`${path}.to[0].level: a drop goes to a lower floor`);
  } else {
    if (to.length > 1) {
      if (value.twoWay) bad(`${path}.twoWay: several destinations cannot be two-way`);
      if (!value.confirm) bad(`${path}.confirm: several destinations need a choice`);
      if (!value.reveal) bad(`${path}.reveal: several destinations are revealed`);
    }
    if (!value.confirm && value.reveal) bad(`${path}.reveal: an automatic teleport reveals nothing`);
  }
}

/**
 * What each transition becomes. A level change is one Region over its footprint on every level it joins. A teleport is,
 * for each direction, a source Region with its behavior and one landing Region per destination.
 */
export function planTransitions(carte) {
  const plan = [];
  for (const [index, item] of carte.transitions.entries()) {
    if (LEVEL_CHANGE_TYPES.includes(item.type)) {
      plan.push({ index, item, kind: "changeLevel", source: item.from, levels: [item.from.level, ...item.to.map(t => t.level)] });
      continue;
    }
    plan.push({ index, item, kind: "teleport", direction: 0, source: item.from, destinations: item.to });
    if (item.twoWay) plan.push({ index, item, kind: "teleport", direction: 1, source: item.to[0], destinations: [item.from] });
  }
  return plan;
}

/** The native embedded documents the description expands into. */
export function countDocuments(carte) {
  let count = carte.levels.length;
  for (const level of carte.levels) {
    count += levelWalls(level).length + level.lights.length;
    for (const area of level.areas) {
      if (COST_AREA_TYPES.includes(area.type) && cellRectangles(area.cells).length) count += 2;
    }
  }
  for (const step of planTransitions(carte)) count += step.kind === "changeLevel" ? 2 : 2 + step.destinations.length;
  return count;
}

/**
 * The shape primitives of the Regions that will be created: one per rectangle, polygon vertex or row span as declared
 * (before spans merge into native rectangles), movement areas and both directions of a two-way link included.
 */
function checkPrimitives(carte, plan) {
  let total = 0;
  const add = (count, path) => {
    total += count;
    if (total > V2_LIMITS.primitives) bad(`${path}: more than ${V2_LIMITS.primitives} shape primitives`);
  };
  const spans = rows => rows.reduce((count, row) => count + row.spans.length, 0);
  const cost = footprint => footprint.polygon ? footprint.polygon.length : footprint.cells ? spans(footprint.cells) : 1;
  for (const [i, level] of carte.levels.entries()) {
    for (const [j, area] of level.areas.entries()) {
      if (COST_AREA_TYPES.includes(area.type)) add(spans(area.cells), `levels[${i}].areas[${j}].cells`);
    }
  }
  for (const step of plan) {
    const path = `transitions[${step.index}]`;
    add(cost(step.source), step.direction ? `${path}.to[0]` : `${path}.from`);
    // A level change is one Region over its source footprint; a teleport also has a landing per destination.
    for (const [i, target] of (step.destinations ?? []).entries()) add(cost(target), step.direction ? `${path}.from` : `${path}.to[${i}]`);
  }
}

/**
 * Refuses two triggers that overlap on a level, a teleport that lands in its own trigger and a landing inside another
 * connection's automatic trigger. A sweep along x: only shapes whose x ranges meet are compared.
 */
function checkOverlaps(carte, plan) {
  const items = [];
  const cache = new Map();
  const piecesOf = value => cache.get(value) ?? cache.set(value, footprintPieces(value)).get(value);
  const add = (role, step, value, level, path, extra = {}) => {
    for (const part of piecesOf(value)) items.push({ role, t: step.index, direction: step.direction ?? 0, level, path, part, ...extra });
  };
  for (const step of plan) {
    const path = `transitions[${step.index}]`;
    const sourcePath = step.direction ? `${path}.to[0]` : `${path}.from`;
    if (step.kind === "changeLevel") {
      for (const level of step.levels) add("trigger", step, step.source, level, sourcePath, { automatic: false, key: `${path}|${level}` });
      continue;
    }
    add("trigger", step, step.source, step.source.level, sourcePath, { automatic: !step.item.confirm, key: `${path}|${step.direction}` });
    for (const [i, target] of step.destinations.entries()) {
      const at = step.direction ? `${path}.from` : `${path}.to[${i}]`;
      add("landing", step, target, target.level, at);
    }
  }
  items.sort((a, b) => (a.level < b.level ? -1 : a.level > b.level ? 1 : a.part.box.minX - b.part.box.minX));
  let level = null, triggers = [], landings = [];
  const clash = (trigger, landing) => (trigger.t === landing.t ? trigger.direction === landing.direction : trigger.automatic)
    && piecesOverlap(trigger.part, landing.part);
  const fail = (trigger, landing) => bad(trigger.t === landing.t ? `${landing.path}: overlaps its own trigger`
    : `${landing.path}: lands in the automatic trigger ${trigger.path}`);
  for (const item of items) {
    if (item.level !== level) { level = item.level; triggers = []; landings = []; }
    triggers = triggers.filter(other => other.part.box.maxX > item.part.box.minX);
    landings = landings.filter(other => other.part.box.maxX > item.part.box.minX);
    if (item.role === "trigger") {
      for (const other of triggers) {
        if (other.key !== item.key && piecesOverlap(item.part, other.part)) bad(`${item.path}: overlaps the trigger ${other.path}`);
      }
      for (const landing of landings) if (clash(item, landing)) fail(item, landing);
      triggers.push(item);
    } else {
      for (const trigger of triggers) if (clash(trigger, item)) fail(trigger, item);
      landings.push(item);
    }
  }
}

/* ------------------------------ the whole file ---------------------------- */

export function validateDescriptionV2(carte) {
  shape(carte, "", ["format", "version", "name", "grid", "scale", "environment", "levels", "transitions"], ["start"]);
  if (typeof carte.name !== "string" || !carte.name.trim() || carte.name.length > V2_LIMITS.text) bad("name");

  const grid = carte.grid;
  shape(grid, "grid", ["columns", "rows", "paddingCells"]);
  for (const key of ["columns", "rows"]) if (!isInt(grid[key]) || grid[key] < 1 || grid[key] > V2_LIMITS.cells) bad(`grid.${key}`);
  if (!isInt(grid.paddingCells) || grid.paddingCells < 0 || grid.paddingCells > V2_LIMITS.padding) bad("grid.paddingCells");

  shape(carte.scale, "scale", ["metresPerCell", "feetPerCell"]);
  for (const key of ["metresPerCell", "feetPerCell"]) if (!isNumber(carte.scale[key]) || carte.scale[key] <= 0) bad(`scale.${key}`);
  const largest = Math.max(carte.scale.metresPerCell, carte.scale.feetPerCell);
  /** A length in cells must still be a number once multiplied by the grid distance. */
  const scaled = (value, path) => { if (!Number.isFinite(value * largest)) bad(path); };

  const environment = carte.environment;
  shape(environment, "environment", ["darkness", "globalLight", "sourcesEnabled"]);
  if (!isNumber(environment.darkness) || environment.darkness < 0 || environment.darkness > 1) bad("environment.darkness");
  for (const key of ["globalLight", "sourcesEnabled"]) if (typeof environment[key] !== "boolean") bad(`environment.${key}`);

  const levels = list(carte.levels, "levels", V2_LIMITS.levels);
  if (!levels.length) bad("levels");
  const byId = new Map(), orders = new Set();
  for (const [i, level] of levels.entries()) {
    const at = `levels[${i}]`;
    shape(level, at, ["id", "order", "elevation", "height", "image", "seesThrough", "voids", "areas", "walls", "lights"], ["label", "drawnWalls"]);
    id(level.id, `${at}.id`);
    if (byId.has(level.id)) bad(`${at}.id`);
    byId.set(level.id, level);
    if (!isInt(level.order) || orders.has(level.order)) bad(`${at}.order`);
    orders.add(level.order);
    if (Object.hasOwn(level, "label") && (typeof level.label !== "string" || level.label.length > V2_LIMITS.text)) bad(`${at}.label`);
    if (!isNumber(level.elevation)) bad(`${at}.elevation`);
    if (!isNumber(level.height) || level.height <= 0) bad(`${at}.height`);
    scaled(level.elevation, `${at}.elevation`);
    scaled(level.elevation + level.height, `${at}.height`);
    shape(level.image, `${at}.image`, ["file", "width", "height"]);
    const file = level.image.file;
    if (!isSafeEntryName(file) || !file.startsWith("niveaux/") || file.endsWith("/") || !["webp", "png"].includes(imageExtension(file))) bad(`${at}.image.file`);
    for (const key of ["width", "height"]) if (!isInt(level.image[key]) || level.image[key] < 1) bad(`${at}.image.${key}`);
  }

  let lights = 0, walls = 0;
  const pad = grid.paddingCells;
  const bounds = { minX: -pad, maxX: grid.columns + pad, minY: -pad, maxY: grid.rows + pad };
  const position = (x, y) => x >= bounds.minX && x <= bounds.maxX && y >= bounds.minY && y <= bounds.maxY;
  for (const [i, level] of levels.entries()) {
    const at = `levels[${i}]`, seen = new Set();
    for (const [j, other] of list(level.seesThrough, `${at}.seesThrough`, V2_LIMITS.levels).entries()) {
      if (!byId.has(other) || other === level.id || seen.has(other)) bad(`${at}.seesThrough[${j}]`);
      seen.add(other);
    }
    rowSpans(level.voids, `${at}.voids`, bounds);
    for (const [j, area] of list(level.areas, `${at}.areas`).entries()) {
      const areaAt = `${at}.areas[${j}]`;
      shape(area, areaAt, ["type", "cells"]);
      if (!AREA_TYPES.includes(area.type)) bad(`${areaAt}.type`);
      rowSpans(area.cells, `${areaAt}.cells`, bounds);
    }
    for (const [name, drawn] of [["walls", false], ["drawnWalls", true]]) {
      if (drawn && !Object.hasOwn(level, name)) continue;
      for (const [j, wall] of list(level[name], `${at}.${name}`).entries()) {
        const wallAt = `${at}.${name}[${j}]`;
        segment(wall, wallAt, drawn, position);
        for (const value of Object.values(wall.rules.distance)) scaled(value, `${wallAt}.rules.distance`);
      }
    }
    walls += levelWalls(level).length;
    if (walls > V2_LIMITS.documents) bad(`${at}: more than ${V2_LIMITS.documents} documents`);
    for (const [j, source] of list(level.lights, `${at}.lights`, V2_LIMITS.lightsPerLevel).entries()) {
      light(source, `${at}.lights[${j}]`, grid);
      scaled(source.dim, `${at}.lights[${j}].dim`);
      scaled(source.bright, `${at}.lights[${j}].bright`);
    }
    lights += level.lights.length;
    if (lights > V2_LIMITS.lights) bad(`${at}.lights: more than ${V2_LIMITS.lights} lights in all`);
  }

  if (carte.start !== undefined && carte.start !== null) {
    shape(carte.start, "start", ["level", "x", "y"]);
    if (!byId.has(carte.start.level)) bad("start.level");
    if (!isNumber(carte.start.x) || carte.start.x < 0 || carte.start.x >= grid.columns) bad("start.x");
    if (!isNumber(carte.start.y) || carte.start.y < 0 || carte.start.y >= grid.rows) bad("start.y");
  }

  const budget = { targets: 0 }, transitionIds = new Set();
  for (const [i, item] of list(carte.transitions, "transitions", V2_LIMITS.transitions).entries()) {
    transition(item, `transitions[${i}]`, byId, grid, budget);
    if (transitionIds.has(item.id)) bad(`transitions[${i}].id`);
    transitionIds.add(item.id);
  }
  const documents = countDocuments(carte);
  if (documents > V2_LIMITS.documents) bad(`documents: ${documents} exceeds ${V2_LIMITS.documents}`);
  const plan = planTransitions(carte);
  checkPrimitives(carte, plan);
  checkOverlaps(carte, plan);
}

/** The counts the window shows for a version 2 map: logical transitions, not the Regions they become. */
export function summarizeV2(carte) {
  return {
    version: 2,
    name: carte.name.trim(),
    levels: carte.levels.length,
    walls: carte.levels.reduce((total, level) => total + levelWalls(level).length, 0),
    lights: carte.levels.reduce((total, level) => total + level.lights.length, 0),
    transitions: carte.transitions.length,
    areas: carte.levels.flatMap(level => level.areas).filter(area => COST_AREA_TYPES.includes(area.type)).length,
  };
}
