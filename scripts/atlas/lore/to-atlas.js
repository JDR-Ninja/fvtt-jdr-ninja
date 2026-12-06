// The HTML of a journal page, as Foundry stores it -> an Atlas document (rules: conversion-spec).
// Pure: it reads a parsed tree (the subset of the DOM described below), never a string, and touches no
// Foundry global.
//
// The tree: a container whose `childNodes` are the page's top-level nodes. A node is a text node
// (`nodeType` 3, `nodeValue`) or an element (`nodeType` 1, `nodeName`, `getAttribute(name)` returning null when
// absent, `childNodes`). A browser `Element`, a `DocumentFragment` or a plain array of nodes all fit.

import {
  ALLOWED, DEFAULTS, GUID_PATTERN, ICON_PATTERN, LIMITS, PROTECTED_BLOCKS, PROTECTED_INLINES, REFUSAL, WARNING
} from "./constants.js";
import { normalizeDocument } from "./canonical.js";
import { guid } from "../../util/ids.js";
import { decodePayload } from "./payload.js";

/** Thrown inside the reader to stop at a refusal; never leaves `toAtlas`. */
class Refusal extends Error {
  constructor(code, detail = {}) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

// ── tree helpers ────────────────────────────────────────────────────────────

const isText = node => node?.nodeType === 3;
const isElement = node => node?.nodeType === 1;
const tagOf = node => (isElement(node) ? String(node.nodeName).toLowerCase() : "");
const kids = node => (Array.isArray(node) ? node : Array.from(node?.childNodes ?? []));
const attrOf = (node, name) => node.getAttribute?.(name) ?? null;
const classesOf = node => String(attrOf(node, "class") ?? "").split(/\s+/).filter(Boolean);
const hasClass = (node, name) => classesOf(node).includes(name);
const childElements = node => kids(node).filter(isElement);

/** Plain text of a subtree, `<br>` as a newline (a code block keeps its line breaks). */
function plainText(node) {
  if (isText(node)) return node.nodeValue ?? "";
  if (!isElement(node)) return "";
  if (tagOf(node) === "br") return "\n";
  return kids(node).map(plainText).join("");
}

const INLINE_TAGS = new Set([
  "a", "strong", "b", "em", "i", "s", "del", "strike", "u", "span", "sup", "sub", "mark", "abbr", "small", "code",
  "br", "img", "picture", "video", "audio", "object", "embed", "iframe", "font", "kbd", "samp", "var", "cite", "q",
  "label", "big", "tt", "ins", "time", "bdi", "bdo", "wbr", "svg", "script", "style", "noscript"
]);
const BLOCK_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "hr", "table", "thead", "tbody",
  "tfoot", "tr", "td", "th", "caption", "aside", "details", "summary", "section", "div", "article", "header",
  "footer", "nav", "main", "figure", "figcaption", "dl", "dt", "dd", "form", "fieldset", "address", "center"
]);

function hasBlockDescendant(node) {
  return childElements(node).some(child => BLOCK_TAGS.has(tagOf(child)) || hasBlockDescendant(child));
}

/** A block element is read on its own; an inline one joins the paragraph around it. */
function isBlock(el) {
  const tag = tagOf(el);
  if (BLOCK_TAGS.has(tag)) return true;
  return !INLINE_TAGS.has(tag) && hasBlockDescendant(el);
}

// ── state, warnings ─────────────────────────────────────────────────────────

function newState(ctx) {
  return { ctx: ctx ?? {}, warnings: [], insideBox: false, secretIds: new Set() };
}

function warn(st, code) {
  if (!st.warnings.includes(code)) st.warnings.push(code);
}

/** Default GUID source (dashed form): the module's shared id helper, which needs no secure context. */
export function defaultGuid() { return guid(); }

// ── inline content ──────────────────────────────────────────────────────────

const REFERENCE = /@[A-Za-z]+\[[^\]\n]*\](?:\{[^}\n]*\})?|\[\[[\s\S]*?\]\](?:\{[^}\n]*\})?|&[A-Za-z]+\[[^\]\n]*\]/g;
const PLAIN_DICE = /^(?:\d+|d|kh|kl|r|x|min|max|[+\-*/().])+$/;
const textNode = (text, marks) => (marks.length ? { type: "text", text, marks: marks.map(m => ({ ...m, ...(m.attrs ? { attrs: { ...m.attrs } } : {}) })) } : { type: "text", text });

function referenceNode(token, marks, st) {
  const braces = /\{([^}]*)\}$/.exec(token);
  const label = braces ? braces[1] : null;
  const journal = /^@UUID\[JournalEntry\.([^\].\s]+)\](?:\{[^}]*\})?$/.exec(token);
  if (journal) {
    const entryId = st.ctx.entryIdOfJournal?.(journal[1]);
    if (entryId) {
      const text = label || st.ctx.titleOfJournal?.(journal[1]) || "";
      return { type: "entryMention", attrs: text ? { entryId, label: text } : { entryId } };
    }
  }
  const dice = /^\[\[\/(?:r|roll)\s+([^\]]+?)\s*\]\](?:\{[^}]*\})?$/.exec(token);
  if (dice && PLAIN_DICE.test(dice[1].replace(/\s+/g, ""))) {
    return { type: "diceRoll", attrs: label ? { expression: dice[1], label } : { expression: dice[1] } };
  }
  if (token.length > LIMITS.referenceSource || (label !== null && label.length > LIMITS.referenceLabel)) {
    throw new Refusal(REFUSAL.referenceTooLong);
  }
  const node = { type: "foundryRef", attrs: { source: token, label: label || token.slice(0, LIMITS.referenceLabel) } };
  if (marks.length) node.marks = marks.map(m => ({ ...m }));
  return node;
}

function pushText(text, marks, st, run) {
  let last = 0;
  for (const match of text.matchAll(REFERENCE)) {
    if (match.index > last) run.nodes.push(textNode(text.slice(last, match.index), marks));
    run.nodes.push(referenceNode(match[0], marks, st));
    last = match.index + match[0].length;
  }
  if (last < text.length) run.nodes.push(textNode(text.slice(last), marks));
}

function linkMark(el) {
  const href = String(attrOf(el, "href") ?? "").trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href);
  return scheme && ["http", "https", "mailto"].includes(scheme[1].toLowerCase()) ? { type: "link", attrs: { href } } : null;
}

function mentionNode(el, st) {
  const payload = attrOf(el, "data-atlas-node");
  if (payload !== null) {
    const node = decodePayload(payload);
    if (!node || !PROTECTED_INLINES.includes(node.type)) throw new Refusal(REFUSAL.payloadDamaged);
    return node;
  }
  const entryId = attrOf(el, "data-atlas-entry");
  if (entryId) {
    const label = plainText(el).trim();
    return { type: "entryMention", attrs: label ? { entryId, label } : { entryId } };
  }
  return null;
}

const MARK_OF_TAG = { strong: "bold", b: "bold", em: "italic", i: "italic", s: "strike", del: "strike", strike: "strike", code: "code" };

function readInline(node, marks, st, run) {
  if (isText(node)) {
    pushText(node.nodeValue ?? "", marks, st, run);
    return;
  }
  if (!isElement(node)) return;
  const tag = tagOf(node);
  switch (tag) {
    case "br":
      run.nodes.push({ type: "hardBreak" });
      return;
    case "img":
    case "picture":
      warn(st, WARNING.imageDropped);
      run.media = true;
      return;
    case "video": case "audio": case "object": case "embed": case "iframe":
      warn(st, WARNING.mediaDropped);
      run.media = true;
      return;
    case "script": case "style": case "noscript": case "svg":
      return;
    case "span": {
      if (hasClass(node, "atlas-mention")) {
        const mention = mentionNode(node, st);
        if (mention) {
          run.nodes.push(mention);
          return;
        }
      }
      break;
    }
    default:
  }
  if (tag === "i" && classesOf(node).some(c => c === "fa" || c.startsWith("fa-"))) return;
  let inner = marks;
  if (MARK_OF_TAG[tag]) inner = marks.some(m => m.type === MARK_OF_TAG[tag]) ? marks : [...marks, { type: MARK_OF_TAG[tag] }];
  else if (tag === "a") {
    const link = linkMark(node);
    if (link && !marks.some(m => m.type === "link")) inner = [...marks, link];
  }
  for (const child of kids(node)) readInline(child, inner, st, run);
}

const newRun = () => ({ nodes: [], media: false });
const isBlank = node => node.type === "text" && !node.text.trim();
const hasContent = nodes => nodes.some(node => !isBlank(node));

/** Inline nodes of a sequence of children (a paragraph's content). */
function readInlineList(children, st) {
  const run = newRun();
  for (const child of children) readInline(child, [], st, run);
  return run;
}

/** Text of the inline nodes as a reader sees it, mentions excluded (the site counts typed text only). */
const typedLength = nodes => nodes.reduce((sum, n) => sum + (n.type === "text" ? n.text.length : 0), 0);

/** Inline nodes reduced to text: a mention, a roll or a reference keeps what it shows; a line break is a space. */
function flattenInline(nodes, { keepEntryMention = false } = {}) {
  const out = [];
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        out.push(node);
        break;
      case "hardBreak":
        out.push({ type: "text", text: " " });
        break;
      case "entryMention":
        if (keepEntryMention) out.push(node);
        else if (node.attrs?.label) out.push({ type: "text", text: node.attrs.label });
        break;
      case "diceRoll":
        if (keepEntryMention) out.push(node);
        else out.push({ type: "text", text: node.attrs?.label || node.attrs?.expression || "" });
        break;
      case "foundryRef":
        out.push({ type: "text", text: node.attrs?.label || node.attrs?.source || "", ...(node.marks ? { marks: node.marks } : {}) });
        break;
      default:
        if (node.attrs?.label) out.push({ type: "text", text: node.attrs.label });
    }
  }
  return out;
}

/** The inline content of the paragraphs and loose text of a container, one space between two of them. */
function segmentsOf(children, st) {
  const segments = [];
  let run = newRun();
  const flush = () => {
    if (run.nodes.some(n => !isBlank(n))) segments.push(run.nodes);
    run = newRun();
  };
  for (const child of children) {
    if (isElement(child) && isBlock(child)) {
      flush();
      for (const inner of segmentsOf(kids(child), st)) segments.push(inner);
    } else readInline(child, [], st, run);
  }
  flush();
  return segments;
}

function joinSegments(segments) {
  return segments.flatMap((segment, index) => (index ? [{ type: "text", text: " " }, ...segment] : segment));
}

// ── blocks ──────────────────────────────────────────────────────────────────

const emptyParagraph = () => ({ type: "paragraph" });

function paragraphOf(nodes, attrs) {
  const node = { type: "paragraph" };
  if (attrs && Object.keys(attrs).length) node.attrs = attrs;
  if (nodes.length) node.content = nodes;
  return node;
}

function alignOf(el) {
  const match = /text-align\s*:\s*(left|center|right)/i.exec(attrOf(el, "style") ?? "");
  const value = match?.[1].toLowerCase();
  return value && value !== DEFAULTS.textAlign ? value : undefined;
}

function readBlocks(children, st) {
  const out = [];
  let run = newRun();
  const flush = () => {
    if (run.media || run.nodes.some(n => !isBlank(n))) out.push(paragraphOf(run.nodes));
    run = newRun();
  };
  for (const child of children) {
    if (isElement(child) && isBlock(child)) {
      flush();
      out.push(...readBlockElement(child, st));
    } else readInline(child, [], st, run);
  }
  flush();
  return out;
}

const bodyOrEmpty = blocks => (blocks.length ? blocks : [emptyParagraph()]);

function readTitle(el, st) {
  const nodes = flattenInline(readInlineList(kids(el), st).nodes);
  const text = nodes.map(n => n.text).join("").trim();
  if (text.length > LIMITS.title) throw new Refusal(REFUSAL.titleTooLong);
  return text ? nodes : null;
}

const clamp = (value, list, fallback) => (list.includes(value) ? value : fallback);
const iconOf = el => {
  const icon = attrOf(el, "data-atlas-icon");
  return icon && ICON_PATTERN.test(icon) ? icon : undefined;
};

function protectedBlock(el) {
  const payload = attrOf(el, "data-atlas-node");
  const node = payload === null ? null : decodePayload(payload);
  if (!node || !PROTECTED_BLOCKS.includes(node.type)) throw new Refusal(REFUSAL.payloadDamaged);
  return [node];
}

/** The first direct child paragraph carrying `className` is the title; the other children are the body. */
function splitTitle(el, className) {
  const children = kids(el);
  const index = children.findIndex(child => isElement(child) && tagOf(child) === "p" && hasClass(child, className));
  return index < 0 ? { title: null, body: children } : { title: children[index], body: children.filter((_, i) => i !== index) };
}

function callout(el, st) {
  const { title, body } = splitTitle(el, "atlas-callout-title");
  const attrs = {};
  const variant = clamp(attrOf(el, "data-atlas-variant"), ALLOWED.calloutVariant, DEFAULTS.calloutVariant);
  if (variant !== DEFAULTS.calloutVariant) attrs.variant = variant;
  if (iconOf(el)) attrs.icon = iconOf(el);
  const content = [];
  const titleNodes = title ? readTitle(title, st) : null;
  if (titleNodes) content.push({ type: "calloutTitle", content: titleNodes });
  content.push(...bodyOrEmpty(readBlocks(body, st)));
  return [{ type: "callout", ...(Object.keys(attrs).length ? { attrs } : {}), content }];
}

function box(el, st) {
  if (st.insideBox) throw new Refusal(REFUSAL.boxInBox);
  const { title, body } = splitTitle(el, "atlas-box-title");
  const attrs = {
    kind: clamp(attrOf(el, "data-atlas-kind"), ALLOWED.boxKind, DEFAULTS.boxKind),
    frame: clamp(attrOf(el, "data-atlas-frame"), ALLOWED.boxFrame, DEFAULTS.boxFrame),
    tone: clamp(attrOf(el, "data-atlas-tone"), ALLOWED.boxTone, DEFAULTS.boxTone),
    align: clamp(attrOf(el, "data-atlas-align"), ALLOWED.boxAlign, DEFAULTS.boxAlign),
    width: clamp(attrOf(el, "data-atlas-width"), ALLOWED.boxWidth, DEFAULTS.boxWidth)
  };
  if (iconOf(el)) attrs.icon = iconOf(el);
  const content = [];
  const titleNodes = title ? readTitle(title, st) : null;
  if (titleNodes) content.push({ type: "atlasBoxTitle", content: titleNodes });
  st.insideBox = true;
  try {
    content.push(...bodyOrEmpty(readBlocks(body, st)));
  } finally {
    st.insideBox = false;
  }
  return [{ type: "atlasBox", attrs, content }];
}

/** `dt` and `dd` children of a `dl` as rows: a `dt` opens a row, a `dd` joins the open row when it lacks one. */
function pairsOfList(dl) {
  const rows = [];
  for (const child of childElements(dl)) {
    const tag = tagOf(child);
    if (tag === "dt") rows.push({ dt: child, dd: null });
    else if (tag === "dd") {
      const open = rows[rows.length - 1];
      if (open && !open.dd) open.dd = child;
      else rows.push({ dt: null, dd: child });
    }
  }
  return rows;
}

function factBox(el, st) {
  const children = kids(el);
  const find = name => children.find(child => isElement(child) && tagOf(child) === "p" && hasClass(child, name));
  const titleEl = find("atlas-factbox-title");
  // The site saves a fact box with an empty title (its page simply shows none), so an empty or missing title reads
  // as an empty title, never as a refusal: a journal received with one must read back as the same article.
  const titleNodes = (titleEl ? readTitle(titleEl, st) : null) ?? [];
  const subtitleEl = find("atlas-factbox-subtitle");
  const subtitleNodes = subtitleEl ? flattenInline(readInlineList(kids(subtitleEl), st).nodes) : null;
  const rows = [];
  for (const dl of children.filter(child => isElement(child) && tagOf(child) === "dl")) {
    for (const pair of pairsOfList(dl)) {
      const label = flattenInline(joinSegments(pair.dt ? segmentsOf(kids(pair.dt), st) : []));
      const value = flattenInline(joinSegments(pair.dd ? segmentsOf(kids(pair.dd), st) : []), { keepEntryMention: true })
        .filter(n => n.type === "text" || n.type === "entryMention" || n.type === "diceRoll");
      if (!hasContent(label) && !hasContent(value)) continue;
      rows.push({ label, value });
    }
  }
  if (!rows.length) throw new Refusal(REFUSAL.factBoxEmpty);
  const subtitleText = subtitleNodes?.map(n => n.text).join("").trim() ?? "";
  if (rows.length > LIMITS.factBoxRows || subtitleText.length > LIMITS.factBoxSubtitle
    || rows.some(r => typedLength(r.label) > LIMITS.factBoxLabel || typedLength(r.value) > LIMITS.factBoxValue)) {
    throw new Refusal(REFUSAL.factBoxTooLong);
  }
  const attrs = {};
  const variant = clamp(attrOf(el, "data-atlas-variant"), ALLOWED.factBoxVariant, DEFAULTS.factBoxVariant);
  if (variant !== DEFAULTS.factBoxVariant) attrs.variant = variant;
  if (iconOf(el)) attrs.icon = iconOf(el);
  const field = (type, nodes) => (nodes.length ? { type, content: nodes } : { type });
  const content = [field("atlasFactBoxTitle", titleNodes)];
  if (subtitleText) content.push({ type: "atlasFactBoxSubtitle", content: subtitleNodes });
  for (const row of rows) {
    content.push({ type: "atlasFactBoxRow", content: [field("atlasFactBoxLabel", row.label), field("atlasFactBoxValue", row.value)] });
  }
  return [{ type: "atlasFactBox", ...(Object.keys(attrs).length ? { attrs } : {}), content }];
}

function columns(el, st) {
  const children = kids(el).filter(child => !(isText(child) && !(child.nodeValue ?? "").trim()));
  const isCol = child => isElement(child) && tagOf(child) === "div" && hasClass(child, "atlas-col");
  if (!children.length || !children.every(isCol)) return readBlocks(kids(el), st);
  const share = Math.max(1, Math.floor(12 / children.length));
  const cols = children.map(col => {
    const raw = Number.parseInt(attrOf(col, "data-atlas-span") ?? "", 10);
    const span = Number.isFinite(raw) ? Math.min(12, Math.max(1, raw)) : share;
    return { type: "atlasCol", attrs: { span }, content: bodyOrEmpty(readBlocks(kids(col), st)) };
  });
  return [{ type: "atlasRow", content: cols }];
}

function secret(el, st) {
  if (st.ctx.includeSecrets !== true) throw new Refusal(REFUSAL.secretNotAllowed);
  let id = attrOf(el, "id");
  if (!id || !GUID_PATTERN.test(id) || st.secretIds.has(id.toLowerCase())) id = (st.ctx.newGuid ?? defaultGuid)();
  st.secretIds.add(id.toLowerCase());
  const attrs = { id };
  if (attrOf(el, "data-atlas-audience") === "members") attrs.audience = "members";
  return [{ type: "secret", attrs, content: bodyOrEmpty(readBlocks(kids(el), st)) }];
}

function spoiler(el, st) {
  const children = kids(el);
  const summary = children.find(child => isElement(child) && tagOf(child) === "summary");
  const title = summary ? plainText(summary).trim() : "";
  if (title.length > LIMITS.title) throw new Refusal(REFUSAL.titleTooLong);
  return [{
    type: "spoiler", ...(title ? { attrs: { title } } : {}),
    content: bodyOrEmpty(readBlocks(children.filter(child => child !== summary), st))
  }];
}

function quote(el, st) {
  const children = kids(el);
  let byIndex = -1;
  if (hasClass(el, "atlas-quote")) {
    children.forEach((child, i) => { if (isElement(child) && tagOf(child) === "p" && hasClass(child, "atlas-quote-by")) byIndex = i; });
  }
  const attribution = byIndex >= 0 ? plainText(children[byIndex]).trim() : "";
  const body = bodyOrEmpty(readBlocks(byIndex >= 0 && attribution ? children.filter((_, i) => i !== byIndex) : children, st));
  return [attribution ? { type: "attributedQuote", attrs: { attribution }, content: body } : { type: "blockquote", content: body }];
}

function list(el, st) {
  const items = childElements(el).filter(child => tagOf(child) === "li")
    .map(li => ({ type: "listItem", content: bodyOrEmpty(readBlocks(kids(li), st)) }));
  return items.length ? [{ type: tagOf(el) === "ol" ? "orderedList" : "bulletList", content: items }] : [];
}

function rowsOf(el) {
  return childElements(el).flatMap(child => (tagOf(child) === "tr" ? [child] : ["thead", "tbody", "tfoot"].includes(tagOf(child)) ? rowsOf(child) : []));
}

function table(el, st) {
  const rows = rowsOf(el).map(tr => {
    const cells = childElements(tr).filter(cell => ["td", "th"].includes(tagOf(cell))).map(cell => {
      const attrs = {};
      const colspan = Number.parseInt(attrOf(cell, "colspan") ?? "", 10);
      const rowspan = Number.parseInt(attrOf(cell, "rowspan") ?? "", 10);
      if (colspan > 1) attrs.colspan = colspan;
      if (rowspan > 1) attrs.rowspan = rowspan;
      const widths = attrOf(cell, "data-atlas-colwidth");
      if (widths) {
        const parsed = widths.split(",").map(w => (Number.isFinite(Number.parseInt(w, 10)) ? Number.parseInt(w, 10) : null));
        if (parsed.some(w => w !== null)) attrs.colwidth = parsed;
      }
      return { type: tagOf(cell) === "th" ? "tableHeader" : "tableCell", ...(Object.keys(attrs).length ? { attrs } : {}), content: bodyOrEmpty(readBlocks(kids(cell), st)) };
    });
    return cells.length ? { type: "tableRow", content: cells } : null;
  }).filter(Boolean);
  return rows.length ? [{ type: "table", content: rows }] : [];
}

/** A `dl` outside a fact box: one paragraph per pair, the term in bold, then « : », then the definition. */
function definitionList(el, st) {
  return pairsOfList(el).map(pair => {
    const term = pair.dt ? joinSegments(segmentsOf(kids(pair.dt), st)) : [];
    const definition = pair.dd ? joinSegments(segmentsOf(kids(pair.dd), st)) : [];
    const nodes = [];
    for (const node of term) nodes.push(node.type === "text" ? { ...node, marks: [{ type: "bold" }, ...(node.marks ?? []).filter(m => m.type !== "bold")] } : node);
    if (term.length && definition.length) nodes.push({ type: "text", text: " : " });
    nodes.push(...definition);
    return paragraphOf(nodes);
  });
}

function figure(el, st) {
  const out = [];
  for (const child of kids(el)) {
    if (isElement(child) && tagOf(child) === "figcaption") {
      const run = readInlineList(kids(child), st);
      if (run.nodes.some(n => !isBlank(n))) out.push(paragraphOf(run.nodes));
    } else out.push(...readBlocks([child], st));
  }
  return out;
}

function readBlockElement(el, st) {
  const tag = tagOf(el);
  if (hasClass(el, "atlas-block")) return protectedBlock(el);
  if (hasClass(el, "atlas-callout")) return callout(el, st);
  if (hasClass(el, "atlas-box")) return box(el, st);
  if (hasClass(el, "atlas-factbox")) return factBox(el, st);
  if (hasClass(el, "atlas-row")) return columns(el, st);
  if (tag === "section" && hasClass(el, "secret")) return secret(el, st);
  switch (tag) {
    case "p":
      if (hasBlockDescendant(el)) return readBlocks(kids(el), st);
      return [paragraphOf(readInlineList(kids(el), st).nodes, {
        ...(alignOf(el) ? { textAlign: alignOf(el) } : {}),
        ...(attrOf(el, "data-atlas-drop-cap") === "true" ? { dropCap: true } : {})
      })];
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": {
      const level = Math.min(LIMITS.headingMax, Number(tag[1]));
      const nodes = readInlineList(kids(el), st).nodes;
      const attrs = { level, ...(alignOf(el) ? { textAlign: alignOf(el) } : {}) };
      return [{ type: "heading", attrs, ...(nodes.length ? { content: nodes } : {}) }];
    }
    case "ul": case "ol":
      return list(el, st);
    case "blockquote":
      return quote(el, st);
    case "pre": {
      const text = plainText(el);
      return [{ type: "codeBlock", ...(text ? { content: [{ type: "text", text }] } : {}) }];
    }
    case "hr":
      return [{ type: "horizontalRule" }];
    case "table":
      return table(el, st);
    case "details":
      return spoiler(el, st);
    case "dl":
      return definitionList(el, st);
    case "figure":
      return figure(el, st);
    case "figcaption": {
      const run = readInlineList(kids(el), st);
      return run.nodes.some(n => !isBlank(n)) ? [paragraphOf(run.nodes)] : [];
    }
    default:
      return readBlocks(kids(el), st);
  }
}

// ── entry point ─────────────────────────────────────────────────────────────

function utf8Length(text) {
  return new TextEncoder().encode(text).length;
}

/**
 * Reads a parsed page into an Atlas document.
 * `ctx`: `entryIdOfJournal(journalId)` (the article linked to a journal, or a falsy value), `titleOfJournal?(journalId)`
 * (the label of a mention written without one), `includeSecrets` (secret sections are refused unless it is `true`),
 * `newGuid?()`.
 * Returns `{ doc, warnings, refusal }`: `doc` is the canonical Atlas document (`null` when refused), `warnings` a list
 * of codes, `refusal` `null` or `{ code }`. Nothing is thrown for a page the GM can fix.
 */
export function toAtlas(tree, ctx = {}) {
  const st = newState(ctx);
  try {
    const blocks = readBlocks(kids(tree), st);
    const doc = normalizeDocument({ type: "doc", content: bodyOrEmpty(blocks) });
    if (utf8Length(JSON.stringify(doc)) > LIMITS.documentBytes) throw new Refusal(REFUSAL.documentTooLarge);
    return { doc, warnings: st.warnings, refusal: null };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return { doc: null, warnings: st.warnings, refusal: { code: error.code, ...error.detail } };
  }
}
