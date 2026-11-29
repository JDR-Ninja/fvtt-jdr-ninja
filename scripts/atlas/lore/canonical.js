// Canonical form of an Atlas document: what two documents are compared on, and what a fingerprint hashes.
// Pure functions.

import { DEFAULTS } from "./constants.js";

/** Attribute defaults per node type: a value equal to its default is dropped. */
const NODE_DEFAULTS = Object.freeze({
  paragraph: { textAlign: DEFAULTS.textAlign },
  heading: { textAlign: DEFAULTS.textAlign },
  callout: { variant: DEFAULTS.calloutVariant },
  secret: { audience: DEFAULTS.secretAudience },
  tableCell: { colspan: 1, rowspan: 1 },
  tableHeader: { colspan: 1, rowspan: 1 },
  atlasFactBox: { variant: DEFAULTS.factBoxVariant },
  atlasBox: {
    kind: DEFAULTS.boxKind, frame: DEFAULTS.boxFrame, tone: DEFAULTS.boxTone,
    align: DEFAULTS.boxAlign, width: DEFAULTS.boxWidth
  }
});

const isPlain = value => value && typeof value === "object" && !Array.isArray(value);

/**
 * A link to the bare address of a site is the same link with or without the closing slash: Foundry stores
 * `https://host` as `https://host/`. Only that case is folded; a path, a query or a fragment is left alone.
 */
function foldHref(href) {
  const match = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)\/$/i.exec(href);
  return match ? match[1] : href;
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isPlain(value)) return value;
  const out = {};
  for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
  return out;
}

/** JSON with sorted object keys, so equal documents give equal text. */
export function canonicalJson(value) {
  return JSON.stringify(sortKeys(value));
}

function cleanAttrs(type, attrs) {
  if (!isPlain(attrs)) return undefined;
  const defaults = NODE_DEFAULTS[type] ?? {};
  const out = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false || value === "") continue;
    if (key in defaults && value === defaults[key]) continue;
    if (key === "colwidth" && (!Array.isArray(value) || value.every(w => w === null || w === undefined))) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

function cleanMarks(marks) {
  if (!Array.isArray(marks)) return undefined;
  const out = [];
  for (const mark of marks) {
    if (!isPlain(mark) || typeof mark.type !== "string") continue;
    const attrs = cleanAttrs(mark.type, mark.attrs);
    if (mark.type === "link" && attrs?.href) attrs.href = foldHref(attrs.href);
    out.push(attrs ? { type: mark.type, attrs } : { type: mark.type });
  }
  out.sort((a, b) => a.type.localeCompare(b.type) || canonicalJson(a.attrs ?? null).localeCompare(canonicalJson(b.attrs ?? null)));
  return out.length ? out : undefined;
}

function canonicalNode(node) {
  const out = { type: node.type };
  if (node.type === "text") {
    out.text = String(node.text ?? "");
    const marks = cleanMarks(node.marks);
    if (marks) out.marks = marks;
    return out;
  }
  const attrs = cleanAttrs(node.type, node.attrs);
  if (attrs) out.attrs = attrs;
  const marks = cleanMarks(node.marks);
  if (marks) out.marks = marks;
  if (Array.isArray(node.content)) {
    const content = canonicalContent(node.content);
    if (content.length) out.content = content;
  }
  return out;
}

function canonicalContent(nodes) {
  const out = [];
  for (const child of nodes) {
    if (!isPlain(child) || typeof child.type !== "string") continue;
    const node = canonicalNode(child);
    if (node.type === "text") {
      if (node.text === "") continue;
      const last = out[out.length - 1];
      if (last?.type === "text" && canonicalJson(last.marks ?? null) === canonicalJson(node.marks ?? null)) {
        last.text += node.text;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

/**
 * Canonical form of an Atlas document (`{ type: "doc", content }`), of a content array, or of one node:
 * attributes equal to null, false, "" or their default dropped, empty `attrs`/`marks`/`content` dropped,
 * adjacent text with the same marks merged, marks sorted by type, object keys sorted.
 */
export function normalizeDocument(input) {
  if (Array.isArray(input)) return { type: "doc", content: canonicalContent(input) };
  if (isPlain(input) && input.type === "doc") return { type: "doc", content: canonicalContent(input.content ?? []) };
  if (isPlain(input)) return canonicalContent([input])[0];
  return input;
}
