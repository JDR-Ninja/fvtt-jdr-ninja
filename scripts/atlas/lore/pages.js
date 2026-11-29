// A journal (its name and its pages) <-> an article: the title, the merge of several text pages, the size and
// title limits, the fingerprint. Pure apart from `parseHtml`, which is injected (default: the browser's parser).

import { LIMITS, REFUSAL, WARNING } from "./constants.js";
import { fingerprintArticle } from "./fingerprint.js";
import { toAtlas } from "./to-atlas.js";
import { toHtml } from "./to-html.js";

/**
 * Thin wrapper over the browser's own HTML parser: the page HTML as a tree `toAtlas` reads. It is the only
 * place that needs a DOM; tests and callers without one inject `ctx.parseHtml`.
 */
export function parseHtmlWithBrowser(html) {
  if (typeof globalThis.DOMParser !== "function") throw new Error("No HTML parser is available.");
  return new globalThis.DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
}

/** `toAtlas` for a page given as text: parses it with `ctx.parseHtml` (default: the browser's parser). */
export function pageHtmlToAtlas(html, ctx = {}) {
  return toAtlas((ctx.parseHtml ?? parseHtmlWithBrowser)(String(html ?? "")), ctx);
}

const TEXT_FORMAT_HTML = 1;

/** A page the converters read: a text page in HTML (format 1, or none stated). */
function isTextPage(page) {
  return page?.type === "text" && (page.text?.format === undefined || page.text.format === TEXT_FORMAT_HTML);
}

function shiftHeadings(nodes) {
  return nodes.map(node => {
    const copy = { ...node };
    if (node.type === "heading") copy.attrs = { ...node.attrs, level: Math.min(LIMITS.headingMax, (Number(node.attrs?.level) || 1) + 1) };
    if (Array.isArray(node.content)) copy.content = shiftHeadings(node.content);
    return copy;
  });
}

/**
 * The article held by a journal: `journal` is `{ name, pages: [{ name, type, sort, text: { format, content } }] }`
 * (a plain object, or an array of pages with `name` given apart). Returns
 * `{ title, doc, warnings, refusal, fingerprint }`:
 * - `title` is the journal's name; one longer than 120 characters is refused (`titleTooLong`);
 * - several text pages are merged in `sort` order: each page's name becomes a level 1 heading and the page's own
 *   headings move down one level (clamped to 3); a single text page adds nothing;
 * - `warnings` are `{ code, count? }` objects: the codes of `toAtlas` (`imageDropped`, `mediaDropped`), plus
 *   `pagesMerged` (`count` text pages) and `nonTextPages` (`count` pages left alone);
 * - `fingerprint` is taken from what was read (`null` when refused). `ctx.hash` replaces the hash function.
 */
export function journalToArticle(journal, ctx = {}) {
  const title = String(journal?.name ?? "");
  const pages = [...(journal?.pages ?? [])].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const textPages = pages.filter(isTextPage);
  const warnings = [];
  const refused = refusal => ({ title, doc: null, warnings, refusal, fingerprint: null });
  if (title.trim().length > LIMITS.title) return refused({ code: REFUSAL.titleTooLong });

  const content = [];
  for (const page of textPages) {
    const read = pageHtmlToAtlas(page.text?.content ?? "", ctx);
    for (const code of read.warnings) if (!warnings.some(w => w.code === code)) warnings.push({ code });
    if (read.refusal) return refused(read.refusal);
    let blocks = read.doc.content;
    if (textPages.length > 1) {
      blocks = shiftHeadings(blocks);
      const name = String(page.name ?? "").trim();
      if (name) blocks = [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: name }] }, ...blocks];
    }
    // An empty page is a single empty paragraph: it adds nothing to a merge.
    if (textPages.length > 1 && read.doc.content.length === 1 && !read.doc.content[0].content && read.doc.content[0].type === "paragraph") {
      blocks = blocks.filter(block => block.content || block.type !== "paragraph");
    }
    content.push(...blocks);
  }
  if (textPages.length > 1) warnings.push({ code: WARNING.pagesMerged, count: textPages.length });
  const others = pages.length - textPages.length;
  if (others > 0) warnings.push({ code: WARNING.nonTextPages, count: others });

  const doc = { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
  if (new TextEncoder().encode(JSON.stringify(doc)).length > LIMITS.documentBytes) return refused({ code: REFUSAL.documentTooLarge });
  return { title, doc, warnings, refusal: null, fingerprint: fingerprintArticle(title, doc, ctx.hash) };
}

/**
 * The fingerprint of a journal as stored (`{ name, pages }`), or `null` when its content is refused: a journal
 * the converter refuses has no fingerprint, the caller decides what that state means.
 */
export function fingerprintOfJournal(journal, ctx = {}) {
  return journalToArticle(journal, ctx).fingerprint;
}

/** The journal data for an article: one text page named like the journal, in HTML. */
export function articleToJournal(title, atlasDoc, ctx = {}) {
  return { name: String(title ?? ""), pages: [{ name: String(title ?? ""), type: "text", text: { format: TEXT_FORMAT_HTML, content: toHtml(atlasDoc, ctx) } }] };
}
