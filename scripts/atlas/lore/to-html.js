// Atlas document -> the HTML of a journal page, in the authored form (rules: conversion-spec, "Block by block"
// and "Inline content"). Pure: no Foundry global, no DOM.

import { ConversionError, DEFAULTS, PROTECTED_BLOCKS, PROTECTED_INLINES } from "./constants.js";
import { encodePayload } from "./payload.js";

const escapeText = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttr = value => escapeText(value).replace(/"/g, "&quot;");
const attr = (name, value) => (value === undefined || value === null || value === "" ? "" : ` ${name}="${escapeAttr(value)}"`);
const LINK_SCHEME = /^(?:https?:|mailto:)/i;

/** Marks innermost first: the link ends up outermost. */
const MARK_ORDER = ["code", "strike", "italic", "bold", "link"];
const MARK_TAGS = { code: "code", strike: "s", italic: "em", bold: "strong" };

function withMarks(html, marks) {
  let out = html;
  const list = Array.isArray(marks) ? marks : [];
  for (const type of MARK_ORDER) {
    const mark = list.find(m => m?.type === type);
    if (!mark) continue;
    if (type === "link") {
      const href = String(mark.attrs?.href ?? "");
      if (LINK_SCHEME.test(href)) out = `<a${attr("href", href)}>${out}</a>`;
    } else {
      out = `<${MARK_TAGS[type]}>${out}</${MARK_TAGS[type]}>`;
    }
  }
  return out;
}

function inline(nodes, ctx) {
  return (nodes ?? []).map(node => inlineNode(node, ctx)).join("");
}

function inlineNode(node, ctx) {
  const a = node.attrs ?? {};
  switch (node.type) {
    case "text":
      return withMarks(escapeText(node.text), node.marks);
    case "hardBreak":
      return "<br>";
    case "entryMention": {
      const journalId = ctx?.journalIdOfEntry?.(a.entryId);
      return journalId
        ? `@UUID[JournalEntry.${journalId}]${a.label ? `{${escapeText(a.label)}}` : ""}`
        : `<span class="atlas-mention"${attr("data-atlas-entry", a.entryId)}>${escapeText(a.label)}</span>`;
    }
    case "diceRoll":
      return withMarks(`[[/r ${escapeText(a.expression)}]]${a.label ? `{${escapeText(a.label)}}` : ""}`, node.marks);
    case "foundryRef":
      return withMarks(escapeText(a.source), node.marks);
    default:
      if (PROTECTED_INLINES.includes(node.type)) {
        return `<span class="atlas-mention"${attr("data-atlas-node", encodePayload(node))}>${escapeText(a.label)}</span>`;
      }
      throw new ConversionError("unknownNode", node.type);
  }
}

const childOfType = (node, type) => (node.content ?? []).find(child => child.type === type);
const bodyOf = (node, type) => (node.content ?? []).filter(child => child.type !== type);
const alignStyle = value => (value === "center" || value === "right" ? ` style="text-align: ${value}"` : "");

function youtubeId(src) {
  const match = /[?&]v=([\w-]{6,})/.exec(src) ?? /youtu\.be\/([\w-]{6,})/.exec(src)
    ?? /\/(?:embed|shorts|live)\/([\w-]{6,})/.exec(src);
  return match?.[1] ?? "";
}

function protectedBlock(node) {
  const a = node.attrs ?? {};
  const open = (tag, kind, inner) =>
    `<${tag} class="atlas-block atlas-${kind}"${attr("data-atlas-node", encodePayload(node))} contenteditable="false">${inner}</${tag}>`;
  switch (node.type) {
    case "image": {
      const text = a.caption || a.alt;
      return open("figure", "image", text ? `<figcaption>${escapeText(text)}</figcaption>` : "");
    }
    case "youtube": {
      const id = youtubeId(String(a.src ?? ""));
      return open("figure", "youtube", id ? `<iframe src="https://www.youtube-nocookie.com/embed/${escapeAttr(id)}"></iframe>` : "");
    }
    case "tableOfContents":
      return open("div", "toc", a.title ? `<p>${escapeText(a.title)}</p>` : "");
    default:
      return open("div", "map", a.mapSlug ? `<p>Carte : ${escapeText(a.mapSlug)}</p>` : "");
  }
}

function blocks(nodes, ctx) {
  return (nodes ?? []).map(node => block(node, ctx)).join("");
}

function factBox(node, ctx) {
  const a = node.attrs ?? {};
  let html = `<aside class="atlas-factbox"${attr("data-atlas-variant", a.variant || DEFAULTS.factBoxVariant)}${attr("data-atlas-icon", a.icon)}>`;
  const title = childOfType(node, "atlasFactBoxTitle");
  const subtitle = childOfType(node, "atlasFactBoxSubtitle");
  if (title) html += `<p class="atlas-factbox-title">${inline(title.content, ctx)}</p>`;
  if (subtitle) html += `<p class="atlas-factbox-subtitle">${inline(subtitle.content, ctx)}</p>`;
  const rows = (node.content ?? []).filter(child => child.type === "atlasFactBoxRow");
  html += "<dl>";
  for (const row of rows) {
    const label = childOfType(row, "atlasFactBoxLabel");
    const value = childOfType(row, "atlasFactBoxValue");
    html += `<dt><p>${inline(label?.content, ctx)}</p></dt><dd><p>${inline(value?.content, ctx)}</p></dd>`;
  }
  return `${html}</dl></aside>`;
}

function table(node, ctx) {
  const rows = (node.content ?? []).map(row => {
    const cells = (row.content ?? []).map(cell => {
      const tag = cell.type === "tableHeader" ? "th" : "td";
      const a = cell.attrs ?? {};
      const widths = Array.isArray(a.colwidth) && a.colwidth.some(w => w !== null && w !== undefined)
        ? a.colwidth.map(w => w ?? "").join(",") : "";
      const inner = blocks(cell.content, ctx) || "<p></p>";
      return `<${tag}${a.colspan > 1 ? attr("colspan", a.colspan) : ""}${a.rowspan > 1 ? attr("rowspan", a.rowspan) : ""}${attr("data-atlas-colwidth", widths)}>${inner}</${tag}>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  });
  return `<table><tbody>${rows.join("")}</tbody></table>`;
}

function block(node, ctx) {
  const a = node.attrs ?? {};
  switch (node.type) {
    case "paragraph":
      return `<p${alignStyle(a.textAlign)}${a.dropCap ? " data-atlas-drop-cap=\"true\"" : ""}>${inline(node.content, ctx)}</p>`;
    case "heading": {
      const level = Math.min(3, Math.max(1, Number(a.level) || 1));
      return `<h${level}${alignStyle(a.textAlign)}>${inline(node.content, ctx)}</h${level}>`;
    }
    case "bulletList":
      return `<ul>${blocks(node.content, ctx)}</ul>`;
    case "orderedList":
      return `<ol>${blocks(node.content, ctx)}</ol>`;
    case "listItem":
      return `<li>${blocks(node.content, ctx)}</li>`;
    case "blockquote":
      return `<blockquote>${blocks(node.content, ctx)}</blockquote>`;
    case "attributedQuote":
      return `<blockquote class="atlas-quote">${blocks(node.content, ctx)}${a.attribution ? `<p class="atlas-quote-by">${escapeText(a.attribution)}</p>` : ""}</blockquote>`;
    case "codeBlock":
      return `<pre>${(node.content ?? []).map(child => escapeText(child.text)).join("")}</pre>`;
    case "horizontalRule":
      return "<hr>";
    case "table":
      return table(node, ctx);
    case "callout": {
      const title = childOfType(node, "calloutTitle");
      return `<aside class="atlas-callout"${attr("data-atlas-variant", a.variant || DEFAULTS.calloutVariant)}${attr("data-atlas-icon", a.icon)}>`
        + `${title ? `<p class="atlas-callout-title">${inline(title.content, ctx)}</p>` : ""}${blocks(bodyOf(node, "calloutTitle"), ctx)}</aside>`;
    }
    case "atlasBox": {
      const title = childOfType(node, "atlasBoxTitle");
      const optional = (name, value, fallback) => (value && value !== fallback ? attr(name, value) : "");
      return `<aside class="atlas-box"${attr("data-atlas-kind", a.kind || DEFAULTS.boxKind)}${attr("data-atlas-frame", a.frame || DEFAULTS.boxFrame)}`
        + `${attr("data-atlas-tone", a.tone || DEFAULTS.boxTone)}${attr("data-atlas-icon", a.icon)}${optional("data-atlas-align", a.align, DEFAULTS.boxAlign)}`
        + `${optional("data-atlas-width", a.width, DEFAULTS.boxWidth)}>${title ? `<p class="atlas-box-title">${inline(title.content, ctx)}</p>` : ""}`
        + `${blocks(bodyOf(node, "atlasBoxTitle"), ctx)}</aside>`;
    }
    case "spoiler":
      return `<details class="atlas-spoiler">${a.title ? `<summary>${escapeText(a.title)}</summary>` : ""}${blocks(node.content, ctx)}</details>`;
    case "secret":
      return `<section class="secret"${attr("id", a.id)} data-atlas-audience="${a.audience === "members" ? "members" : DEFAULTS.secretAudience}">${blocks(node.content, ctx)}</section>`;
    case "atlasFactBox":
      return factBox(node, ctx);
    case "atlasRow":
      return `<div class="atlas-row">${blocks(node.content, ctx)}</div>`;
    case "atlasCol":
      return `<div class="atlas-col"${attr("data-atlas-span", a.span)}>${blocks(node.content, ctx)}</div>`;
    default:
      if (PROTECTED_BLOCKS.includes(node.type)) return protectedBlock(node);
      throw new ConversionError("unknownNode", node.type);
  }
}

/**
 * The HTML of a journal page for an Atlas document (`{ type: "doc", content }` or its content array).
 * `ctx.journalIdOfEntry(entryId)` gives the journal linked to an article, or a falsy value.
 * Throws a `ConversionError` (`unknownNode`) for a node type it does not know.
 */
export function toHtml(atlasDoc, ctx = {}) {
  const content = Array.isArray(atlasDoc) ? atlasDoc : atlasDoc?.content ?? [];
  return blocks(content, ctx);
}
