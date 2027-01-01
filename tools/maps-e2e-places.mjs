// The pure parts of the version 2 native checks (maps-e2e-v2.mjs): where to look, where to stand and what each light
// should do at a darkness level. No Foundry and no browser, so Node tests them.
import { DAY_GLOBAL_LIGHT, NIGHT_LIGHTS } from "../scripts/maps/translate.js";

/* -------------------------------- darkness ------------------------------- */

/** The darkness range asked of a light or of global illumination, with Foundry's defaults where nothing was asked. */
export const darknessRange = asked => [asked?.min ?? 0, asked?.max ?? 1];
/** Whether a light gives light at all, darkness apart. */
export const emits = light => !light.hidden && (light.config.dim > 0 || light.config.bright > 0);
/** Whether its source is active at that darkness level (Foundry includes both bounds). */
export function activeAt(light, darkness) {
  const [min, max] = darknessRange(light.config.darkness);
  return emits(light) && darkness >= min && darkness <= max;
}
/** The darkness levels a floor's lights are taken through, and whether the emitting ones are then active. */
export const darknessSteps = globalLight => [0, 1, NIGHT_LIGHTS.min, 0]
  .map(darkness => ({ darkness, active: !globalLight || darkness >= NIGHT_LIGHTS.min }));
/** A scene's three states: before the lights, with both lights and global illumination, and after the latter. */
export const DAY_STATES = Object.freeze({ day: 0, dusk: (NIGHT_LIGHTS.min + DAY_GLOBAL_LIGHT.max) / 2, night: 1 });

/* --------------------------------- places -------------------------------- */

const side = (a, b, p) => Math.sign((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
/** Whether two segments meet, a touch included. */
const crosses = (a, b, wall) => {
  const c = wall.c.slice(0, 2), d = wall.c.slice(2);
  // Segments on one line meet only where their boxes do.
  if ([0, 1].some(i => Math.max(a[i], b[i]) < Math.min(c[i], d[i]) || Math.max(c[i], d[i]) < Math.min(a[i], b[i]))) return false;
  return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
};
/** Crossing through the inside of both segments: a wall merely touched may not stop anything. */
const cuts = (a, b, wall) => {
  const c = wall.c.slice(0, 2), d = wall.c.slice(2);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};
const solid = wall => (wall.sight > 0 || wall.light > 0) && wall.ds !== 1;
const along = ([x, y], bearing, distance) => [Math.round(x + Math.cos(bearing * Math.PI / 180) * distance),
  Math.round(y + Math.sin(bearing * Math.PI / 180) * distance)];

/**
 * The part of a segment [x1, y1, x2, y2] inside a rectangle, its ends rounded to the pixel, or null when the rectangle
 * holds none of it or a single point.
 */
export function clip([x1, y1, x2, y2], left, top, right, bottom) {
  let from = 0, to = 1;
  const dx = x2 - x1, dy = y2 - y1;
  for (const [speed, room] of [[-dx, x1 - left], [dx, right - x1], [-dy, y1 - top], [dy, bottom - y1]]) {
    if (!speed) { if (room < 0) return null; continue; }
    const at = room / speed;
    if (speed < 0) from = Math.max(from, at); else to = Math.min(to, at);
  }
  if (from >= to) return null;
  return [x1 + from * dx, y1 + from * dy, x1 + to * dx, y1 + to * dy].map(value => Math.round(value) + 0);
}

/**
 * Places in scene pixels, chosen from the walls and lights of the map itself. `size` is a grid space in pixels, `shift`
 * Foundry's padding shift, `grid` the map's own and `distance` that of a grid space.
 */
export function mapPlaces({ size, shift, grid, distance: cellDistance }) {
  const inside = ([x, y]) => {
    const left = shift.x + grid.paddingCells * size, top = shift.y + grid.paddingCells * size;
    return x >= left && x <= left + grid.columns * size && y >= top && y <= top + grid.rows * size;
  };
  /** A place for the player's token from which nothing stands between it and the point. */
  const observer = (point, walls) => [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2]]
    .map(([dx, dy]) => [point[0] + dx * size, point[1] + dy * size])
    .find(centre => inside(centre) && !walls.some(wall => solid(wall) && crosses(centre, point, wall)));
  const radiusOf = light => Math.max(light.config.dim, light.config.bright) / cellDistance * size;
  function pointsOf(light, walls) {
    const origin = [light.x, light.y], facing = light.rotation + 90;
    const radius = radiusOf(light);
    const usable = point => inside(point) && observer(point, walls);
    const clear = point => usable(point) && !walls.some(wall => solid(wall) && crosses(origin, point, wall));
    const bearings = light.config.angle < 360 ? [facing] : [0, 45, 90, 135, 180, 225, 270, 315].map(turn => facing + turn);
    let beam, distance, behind, shadow;
    const distances = [0.25, 0.35, 0.5].map(share => radius * share);
    // A wall close to the light leaves no room at those shares: nearer points then, down to half a cell.
    for (let near = distances[0] - size / 4; near > size / 2; near -= size / 4) distances.push(near);
    if (distances[0] > size / 2) distances.push(size / 2);
    for (const reach of distances) {
      const bearing = bearings.find(candidate => clear(along(origin, candidate, reach)));
      if (bearing === undefined) continue;
      distance = reach;
      beam = along(origin, bearing, distance);
      break;
    }
    if (light.config.angle < 340 && distance && clear(along(origin, facing + 180, distance))) behind = along(origin, facing + 180, distance);
    for (const wall of walls) {
      // Only a wall that stops both light and sight outright: a window or a terrain wall lets some through.
      if (wall.light !== 20 || wall.sight !== 20 || wall.ds === 1) continue;
      const middle = [(wall.c[0] + wall.c[2]) / 2, (wall.c[1] + wall.c[3]) / 2];
      const gap = Math.hypot(middle[0] - origin[0], middle[1] - origin[1]);
      if (!gap || gap > radius * 0.85) continue;
      const bearing = Math.atan2(middle[1] - origin[1], middle[0] - origin[0]) * 180 / Math.PI;
      const off = Math.abs(((bearing - facing) % 360 + 540) % 360 - 180);
      if (light.config.angle < 360 && off > light.config.angle / 2 - 5) continue;
      const point = along(origin, bearing, Math.min(radius * 0.9, gap + 0.6 * size));
      if (!usable(point) || !crosses(origin, point, wall)) continue;
      shadow = point;
      break;
    }
    return { beam, behind, shadow };
  }
  /**
   * The centre of a cell that no light of its level reaches (out of its radius, or behind a solid wall) and that a token
   * can see: indoors on any level before outdoors, then the lower level index, then the nearest to the middle.
   * Each level is { walls, lights } of the Scene and the `indoors` and `voids` cell keys of the description.
   */
  function unlitPoint(levels) {
    const cells = [];
    for (let y = 0; y < grid.rows; y++) for (let x = 0; x < grid.columns; x++) cells.push({ x, y });
    const gap = ({ x, y }) => Math.hypot(x + 0.5 - grid.columns / 2, y + 0.5 - grid.rows / 2);
    cells.sort((a, b) => gap(a) - gap(b));
    for (const indoor of [true, false]) for (const [index, { walls, lights, indoors, voids }] of levels.entries()) {
      for (const { x, y } of cells) {
        const key = `${x},${y}`;
        if (indoors.has(key) !== indoor || voids.has(key)) continue;
        const point = [shift.x + (grid.paddingCells + x + 0.5) * size, shift.y + (grid.paddingCells + y + 0.5) * size];
        const unreached = lights.filter(emits).every(light =>
          // A quarter cell beyond the radius, so that the rounding of its polygon does not decide.
          Math.hypot(point[0] - light.x, point[1] - light.y) > radiusOf(light) + size / 4
          || walls.some(wall => wall.light === 20 && wall.ds !== 1 && cuts([light.x, light.y], point, wall)));
        if (unreached && observer(point, walls)) return { index, point, indoor };
      }
    }
    return null;
  }
  const rectOf = ({ x, y }) => ({ x: shift.x + (grid.paddingCells + x) * size, y: shift.y + (grid.paddingCells + y) * size,
    width: size, height: size });
  const centreOf = cell => [rectOf(cell).x + size / 2, rectOf(cell).y + size / 2];
  const cellsOfGrid = () => Array.from({ length: grid.columns * grid.rows }, (_, i) => ({ x: i % grid.columns, y: Math.floor(i / grid.columns) }));

  /**
   * The cells that two floors, each { walls, indoors, voids }, do not have in common: indoors or a void on one only, or
   * other walls (or parts of walls) touching it.
   */
  function differingCells(one, other) {
    const signature = ({ walls, indoors, voids }, cell) => {
      const { x, y } = rectOf(cell), key = `${cell.x},${cell.y}`;
      const parts = walls.map(wall => [clip(wall.c, x, y, x + size, y + size), wall]).filter(([part]) => part)
        .map(([part, wall]) => `${[part.slice(0, 2).join(), part.slice(2).join()].sort().join(" ")} ${wall.sight}/${wall.light}/${wall.door ?? 0}`);
      return [indoors.has(key), voids.has(key), ...parts.sort()].join("|");
    };
    return cellsOfGrid().filter(cell => signature(one, cell) !== signature(other, cell));
  }

  /**
   * The cells of `other` that have something of their own to show against `first`: they differ, and they are no void through
   * which the first floor is seen (`seesFirst`), where `other` rightly looks like it.
   */
  const ownCells = (first, other) => differingCells(first, other).filter(({ x, y }) => !(other.seesFirst && other.voids.has(`${x},${y}`)));

  /** Whether a level is lit at a cell at that darkness: global illumination in its range, or a source that reaches it. */
  function litCell(cell, { walls, lights }, darkness, { enabled, range }) {
    if (enabled && darkness >= range[0] && darkness <= range[1]) return true;
    const point = centreOf(cell);
    return lights.some(light => activeAt(light, darkness) && Math.hypot(point[0] - light.x, point[1] - light.y) <= radiusOf(light)
      && !walls.some(wall => wall.light > 0 && wall.ds !== 1 && cuts([light.x, light.y], point, wall)));
  }
  /** Whether nothing that stops sight stands between a place and the middle of a cell. A window counts as stopping it. */
  const inSight = (from, cell, walls) => !walls.some(wall => wall.sight > 0 && wall.ds !== 1 && cuts(from, centreOf(cell), wall));
  /** The cells a token at `from` that sees nothing by itself is shown: in sight, lit and no void. */
  const shownCells = (from, level, darkness, global) => cellsOfGrid().filter(cell => !level.voids.has(`${cell.x},${cell.y}`)
    && inSight(from, cell, level.walls) && litCell(cell, level, darkness, global));

  /**
   * The cell to stand in on each floor, from those of roomCells: a floor after the first takes its indoor cell nearest the
   * middle that differs from the first floor, when it has one, and the first floor takes the same cell when it is indoors there.
   */
  function floorCells(floors, rooms) {
    const gap = ({ x, y }) => Math.hypot(x + 0.5 - grid.columns / 2, y + 0.5 - grid.rows / 2);
    const cells = [...rooms];
    let shared = null;
    for (let i = 1; i < floors.length; i++) {
      const found = differingCells(floors[0], floors[i]).filter(({ x, y }) => floors[i].indoors.has(`${x},${y}`)).sort((a, b) => gap(a) - gap(b));
      if (!found.length) continue;
      cells[i] = found.find(({ x, y }) => floors[0].indoors.has(`${x},${y}`)) ?? found[0];
      shared ??= cells[i];
    }
    if (shared && floors[0].indoors.has(`${shared.x},${shared.y}`)) cells[0] = shared;
    return cells;
  }

  /** The points on both sides of the middle of a wall, `ahead` and `beyond` pixels from it, or null when it has no length. */
  function across(wall, ahead, beyond, side) {
    const [x1, y1, x2, y2] = wall.c, length = Math.hypot(x2 - x1, y2 - y1);
    if (!length) return null;
    const nx = -(y2 - y1) / length * side, ny = (x2 - x1) / length * side, mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    return [[Math.round(mx + nx * ahead), Math.round(my + ny * ahead)], [Math.round(mx - nx * beyond), Math.round(my - ny * beyond)]];
  }
  const free = (from, to, walls, self) => !walls.some(other => other !== self && crosses(from, to, other));
  /** Two places half a cell on each side of a wall with no other wall between them, or null. */
  function sidesOf(wall, walls) {
    for (const side of [1, -1]) {
      const pair = across(wall, size / 2, size / 2, side);
      if (pair && pair.every(inside) && free(pair[0], pair[1], walls, wall)) return pair;
    }
    return null;
  }
  /**
   * Places to test the distance rule of a wall for one sense: `near` at half the distance, `far` at the distance and a cell
   * and a half, and the `target` just behind the wall, with no other wall in the way. Null when the map leaves no room.
   */
  function thresholdPlaces(wall, walls, sense) {
    const reach = wall.threshold?.[sense] / cellDistance * size;
    if (!(reach > 0)) return null;
    for (const side of [1, -1]) {
      const near = across(wall, reach / 2, size * 0.3, side), far = across(wall, reach + size * 1.5, size * 0.3, side);
      if (!near || ![...near, far[0]].every(inside)) continue;
      const blocking = walls.filter(other => other !== wall && (other.sight > 0 || other.light > 0) && other.ds !== 1);
      if (!free(far[0], near[1], blocking) || !free(near[0], near[1], blocking)) continue;
      return { reach, near: near[0], far: far[0], target: near[1] };
    }
    return null;
  }

  /** The walls that stop movement and run through the inside of a rectangle. */
  const wallsThrough = ({ x, y, width, height }, walls) => walls.filter(wall => wall.move > 0 && wall.ds !== 1
    && clip(wall.c, x + 2, y + 2, x + width - 2, y + height - 2));
  const onMap = ({ x, y, width, height }) => inside([x, y]) && inside([x + width, y + height]);
  /** The nearest place of the grid, within four cells, where a token of that many cells stands clear and on the same side. */
  function freePlace(point, cells, walls) {
    const offsets = [];
    for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) offsets.push([dx, dy]);
    const corner = [0, 1].map(axis => Math.floor((point[axis] - [shift.x, shift.y][axis]) / size) * size + [shift.x, shift.y][axis]);
    const places = offsets.map(([dx, dy]) => ({ x: corner[0] + dx * size, y: corner[1] + dy * size, width: cells * size, height: cells * size }));
    const apart = place => Math.hypot(place.x + place.width / 2 - point[0], place.y + place.height / 2 - point[1]);
    return places.sort((a, b) => apart(a) - apart(b)).find(place => onMap(place) && !wallsThrough(place, walls).length
      && !walls.some(wall => wall.move > 0 && wall.ds !== 1 && cuts(point, [place.x + place.width / 2, place.y + place.height / 2], wall))) ?? null;
  }
  return { inside, observer, pointsOf, unlitPoint, rectOf, centreOf, differingCells, ownCells, litCell, inSight, shownCells, floorCells,
    sidesOf, thresholdPlaces, wallsThrough, onMap, freePlace };
}

/* ----------------------------------- rooms ------------------------------- */

/** The void cells of a level of the description, as "x,y" keys. */
export const voidCells = level => new Set((level.voids ?? []).flatMap(({ y, spans }) => spans.flatMap(span =>
  Array.from({ length: span.length }, (_, i) => `${span.x + i},${y}`))));

/**
 * The indoor cells of a level of the description, as "x,y" keys: those a flood from outside the grid does not reach and
 * that are not voids. It reads the grid `walls`, which run along cell sides; only a railing lets it through.
 */
export function indoorCells(level, { columns, rows }) {
  const blocked = new Set();
  for (const { type, x1, y1, x2, y2 } of level.walls ?? []) {
    if (type === "railing") continue;
    // "h:x,y" is the top side of a cell, "v:x,y" its left side.
    for (let x = x1; x < x2; x++) blocked.add(`h:${x},${y1}`);
    for (let y = y1; y < y2; y++) blocked.add(`v:${x1},${y}`);
  }
  const reached = new Set(["-1,-1"]), queue = [[-1, -1]];
  while (queue.length) {
    const [x, y] = queue.pop();
    for (const [nx, ny, edge] of [[x - 1, y, `v:${x},${y}`], [x + 1, y, `v:${x + 1},${y}`], [x, y - 1, `h:${x},${y}`], [x, y + 1, `h:${x},${y + 1}`]]) {
      const key = `${nx},${ny}`;
      if (nx < -1 || ny < -1 || nx > columns || ny > rows || reached.has(key) || blocked.has(edge)) continue;
      reached.add(key);
      queue.push([nx, ny]);
    }
  }
  const voids = voidCells(level), indoors = new Set();
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const key = `${x},${y}`;
    if (!reached.has(key) && !voids.has(key)) indoors.add(key);
  }
  return indoors;
}

/**
 * The cell to stand in on each level, inside a room: the same one on every level when one is indoors on all of them,
 * else each level's own, else the middle of the grid. `note` says which fallback was taken.
 */
export function roomCells(levels, grid) {
  const { columns, rows } = grid;
  const middle = { x: Math.floor(columns / 2), y: Math.floor(rows / 2) };
  const gap = ({ x, y }) => Math.hypot(x + 0.5 - columns / 2, y + 0.5 - rows / 2);
  // Keys come row by row, so a tie goes to the upper, then the left cell.
  const nearest = keys => keys.map(key => { const [x, y] = key.split(",").map(Number); return { x, y }; })
    .reduce((best, cell) => !best || gap(cell) < gap(best) ? cell : best, null);
  const indoors = levels.map(level => indoorCells(level, grid));
  const common = nearest([...indoors[0] ?? []].filter(key => indoors.every(cells => cells.has(key))));
  if (common) return { cells: levels.map(() => common), note: null };
  const own = indoors.map(cells => nearest([...cells]));
  const outside = levels.filter((level, i) => !own[i]).map(level => level.id);
  const notes = ["no cell is indoors on every level: each level uses its own"];
  if (outside.length) notes.push(`no indoor cell, the middle is used: ${outside.join(", ")}`);
  return { cells: own.map(cell => cell ?? middle), note: notes.join("; ") };
}

/* ----------------------------------- halls ------------------------------- */

/**
 * Where to stand to check sight between a hall and its gallery: a void cell of a level that sees through, and the cell
 * beside it on that level's floor, with no wall between them but a railing above. `upper` and `lower` are indexes of the
 * description's levels. Null when no level has such a void.
 */
export function hallSpots(carte) {
  const cuts = (walls, [x, y], [nx, ny]) => (walls ?? []).some(w => nx === x
    ? w.y1 === Math.max(y, ny) && w.y2 === w.y1 && w.x1 <= x && w.x2 > x
    : w.x1 === Math.max(x, nx) && w.x2 === w.x1 && w.y1 <= y && w.y2 > y);
  for (const [upper, level] of carte.levels.entries()) {
    const seen = carte.levels.map((other, i) => [other, i]).filter(([other]) => (level.seesThrough ?? []).includes(other.id)
      && other.elevation < level.elevation).sort((a, b) => b[0].elevation - a[0].elevation);
    const voids = voidCells(level);
    for (const [below, lower] of seen) {
      for (const key of voids) {
        const hall = key.split(",").map(Number), [x, y] = hall;
        const rail = [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]].find(cell => cell[0] >= 0 && cell[1] >= 0
          && cell[0] < carte.grid.columns && cell[1] < carte.grid.rows && !voids.has(cell.join())
          && !cuts(level.walls?.filter(w => w.type !== "railing"), hall, cell) && !cuts(below.walls, hall, cell));
        if (rail) return { upper, lower, hall, rail };
      }
    }
  }
  return null;
}
