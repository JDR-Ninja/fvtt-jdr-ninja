/**
 * The shapes of the map description, in grid cells. Pure: no Foundry globals.
 *
 * A footprint (the `from` or a `to` of a transition) is a rectangle, row spans of cells or a simple polygon. For the
 * overlap tests it is cut into convex pieces, each `{ points: [[x, y], ...], box: {minX, minY, maxX, maxY} }`.
 */

const EPSILON = 1e-9;

/**
 * Merges the row spans of a cell set into rectangles, in cells: spans touching in a row join first, then a span that
 * repeats the previous row's x and length grows that rectangle downwards. Sorted by (y, x).
 */
export function cellRectangles(map) {
  const rows = new Map();
  for (const row of map ?? []) {
    const spans = rows.get(row.y) ?? [];
    for (const span of row.spans) spans.push({ x: span.x, end: span.x + span.length });
    rows.set(row.y, spans);
  }
  const rectangles = [];
  let open = new Map();
  let previous = null;
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const merged = [];
    for (const span of rows.get(y).sort((a, b) => a.x - b.x || a.end - b.end)) {
      const last = merged.at(-1);
      if (last && span.x <= last.end) last.end = Math.max(last.end, span.end);
      else merged.push({ ...span });
    }
    const next = new Map();
    for (const span of merged) {
      const key = `${span.x}:${span.end}`;
      const rectangle = previous === y - 1 ? open.get(key) : undefined;
      if (rectangle) { rectangle.height++; next.set(key, rectangle); }
      else {
        const created = { x: span.x, y, width: span.end - span.x, height: 1 };
        rectangles.push(created); next.set(key, created);
      }
    }
    open = next; previous = y;
  }
  return rectangles.sort((a, b) => a.y - b.y || a.x - b.x || a.width - b.width || a.height - b.height);
}

/** The rectangles of a footprint that is not a polygon. */
export const footprintRectangles = endpoint => endpoint.cells ? cellRectangles(endpoint.cells)
  : [{ x: endpoint.x, y: endpoint.y, width: endpoint.width, height: endpoint.height }];

/** A string equal for two footprints of the same shape at the same place (rectangles and the cells that fill them too). */
export const footprintKey = endpoint => endpoint.polygon
  ? `p${endpoint.polygon.map(p => `${p.x},${p.y}`).join(";")}`
  : `r${footprintRectangles(endpoint).map(r => `${r.x},${r.y},${r.width},${r.height}`).join(";")}`;

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Twice the signed area of a ring of points. */
function signedArea(points) {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i], [x2, y2] = points[(i + 1) % points.length];
    total += x1 * y2 - x2 * y1;
  }
  return total;
}

const onSegment = (a, b, p) => Math.abs(cross(a, b, p)) <= EPSILON
  && p[0] >= Math.min(a[0], b[0]) - EPSILON && p[0] <= Math.max(a[0], b[0]) + EPSILON
  && p[1] >= Math.min(a[1], b[1]) - EPSILON && p[1] <= Math.max(a[1], b[1]) + EPSILON;

function segmentsTouch(a, b, c, d) {
  if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) - EPSILON || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) - EPSILON
    || Math.max(a[1], b[1]) < Math.min(c[1], d[1]) - EPSILON || Math.max(c[1], d[1]) < Math.min(a[1], b[1]) - EPSILON) return false;
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  if (((d1 > EPSILON && d2 < -EPSILON) || (d1 < -EPSILON && d2 > EPSILON))
    && ((d3 > EPSILON && d4 < -EPSILON) || (d3 < -EPSILON && d4 > EPSILON))) return true;
  return onSegment(c, d, a) || onSegment(c, d, b) || onSegment(a, b, c) || onSegment(a, b, d);
}

/**
 * Why a polygon (a list of `{x, y}`) is not a simple one with an area, or null: a repeated vertex, edges that cross,
 * touch or fold back, or no area.
 */
export function polygonProblem(vertices) {
  const points = vertices.map(v => [v.x, v.y]), n = points.length;
  if (new Set(points.map(p => `${p[0]},${p[1]}`)).size !== n) return "repeated vertex";
  for (let i = 0; i < n; i++) {
    const a = points[i], b = points[(i + 1) % n], c = points[(i + 2) % n];
    // Two neighbouring edges may only share their vertex: a straight continuation is fine, a fold back is not.
    if (Math.abs(cross(a, b, c)) <= EPSILON && (a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1]) > 0) return "edge folds back";
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsTouch(a, b, points[j], points[(j + 1) % n])) return "self intersection";
    }
  }
  return Math.abs(signedArea(points)) > EPSILON ? null : "no area";
}

/** Triangles of a simple polygon, by ear clipping. */
function triangles(vertices) {
  let ring = vertices.map(v => [v.x, v.y]);
  if (signedArea(ring) < 0) ring.reverse();
  ring = ring.filter((p, i) => Math.abs(cross(ring[(i + ring.length - 1) % ring.length], p, ring[(i + 1) % ring.length])) > EPSILON);
  const out = [];
  const inside = (p, a, b, c) => cross(a, b, p) >= -EPSILON && cross(b, c, p) >= -EPSILON && cross(c, a, p) >= -EPSILON;
  let i = 0, misses = 0;
  while (ring.length > 3 && misses <= ring.length) {
    const n = ring.length, a = ring[(i + n - 1) % n], b = ring[i % n], c = ring[(i + 1) % n];
    const turn = cross(a, b, c);
    if (Math.abs(turn) <= EPSILON) { ring.splice(i % n, 1); misses = 0; continue; }
    if (turn > 0 && !ring.some(p => p !== a && p !== b && p !== c && inside(p, a, b, c))) {
      out.push([a, b, c]); ring.splice(i % n, 1); misses = 0; continue;
    }
    i = (i + 1) % n; misses++;
  }
  if (ring.length >= 3) out.push(ring.slice(0, 3));
  return out;
}

function piece(points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return { points, box: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } };
}

/** The convex pieces of a footprint. */
export function footprintPieces(endpoint) {
  if (endpoint.polygon) return triangles(endpoint.polygon).map(piece);
  return footprintRectangles(endpoint).map(r => piece([[r.x, r.y], [r.x + r.width, r.y],
    [r.x + r.width, r.y + r.height], [r.x, r.y + r.height]]));
}

function separated(a, b) {
  for (let i = 0; i < a.length; i++) {
    const [x1, y1] = a[i], [x2, y2] = a[(i + 1) % a.length];
    const nx = y1 - y2, ny = x2 - x1;
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const [x, y] of a) { const d = x * nx + y * ny; minA = Math.min(minA, d); maxA = Math.max(maxA, d); }
    for (const [x, y] of b) { const d = x * nx + y * ny; minB = Math.min(minB, d); maxB = Math.max(maxB, d); }
    if (maxA <= minB + EPSILON || maxB <= minA + EPSILON) return true;
  }
  return false;
}

/** Whether two convex pieces share an area (touching edges or corners do not count). */
export function piecesOverlap(a, b) {
  if (a.box.maxX <= b.box.minX + EPSILON || b.box.maxX <= a.box.minX + EPSILON
    || a.box.maxY <= b.box.minY + EPSILON || b.box.maxY <= a.box.minY + EPSILON) return false;
  return !separated(a.points, b.points) && !separated(b.points, a.points);
}

