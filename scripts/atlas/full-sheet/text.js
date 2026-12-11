/**
 * Foundry HTML to the plain text of the full sheet: one line per paragraph, list item or table row. Foundry's own
 * enrichment turns links, references and inline rolls into their label first. What a GM hides never gets through: the play
 * sheet is read by the player.
 */
import { parseHtmlWithBrowser } from "../lore/pages.js";
import { cutText } from "../converters/text.js";

const BLOCKS = new Set(["ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BODY", "CAPTION", "DD", "DETAILS", "DIV", "DL", "DT", "FIELDSET",
  "FIGCAPTION", "FIGURE", "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "NAV", "OL", "P", "PRE",
  "SECTION", "SUMMARY", "TABLE", "TBODY", "TFOOT", "THEAD", "TR", "UL"]);
const SKIPPED = new Set(["INPUT", "SCRIPT", "SELECT", "STYLE", "TEMPLATE", "TEXTAREA"]);
/** The letters Pathfinder's icon font draws as action symbols: printed as they are, they would read as stray characters. */
const ACTION_GLYPHS = { 1: "◆", a: "◆", 2: "◆◆", d: "◆◆", 3: "◆◆◆", t: "◆◆◆", f: "◇", r: "↺" };

const classesOf = node => String(node.getAttribute?.("class") ?? "").split(/\s+/);

/** GM text: a secret block, revealed or not, and what a system marks for the GM's eyes only. */
function isHidden(node) {
  if (classesOf(node).includes("secret")) return true;
  return ["gm", "none"].includes(node.getAttribute?.("data-visibility"));
}

function glyphs(text) {
  return text.trim().toLowerCase().split("").map(letter => ACTION_GLYPHS[letter] ?? letter).join("");
}

/** The text of a node with `\n` around each block. HTML's own white space is one space; a no-break space stays. */
function flatten(node) {
  if (node.nodeType === 3) return String(node.nodeValue ?? "").replace(/[ \t\r\n\f]+/g, " ");
  if (node.nodeType !== 1) return "";
  const name = node.nodeName.toUpperCase();
  if (SKIPPED.has(name) || isHidden(node)) return "";
  if (name === "BR") return "\n";
  const children = [...node.childNodes];
  if (name === "TR") {
    const cells = children.filter(child => child.nodeType === 1).map(cell => flatten(cell).replace(/\s*\n\s*/g, " ").trim());
    return cells.some(Boolean) ? `\n${cells.join(" | ")}\n` : "";
  }
  const text = children.map(flatten).join("");
  if (classesOf(node).includes("action-glyph")) return glyphs(text);
  return BLOCKS.has(name) ? `\n${text}\n` : text;
}

/** What the enrichment left as it was written (a broken reference, no enrichment at all) is reduced to its label. */
function reduceTokens(text) {
  return text
    .replace(/@Embed(?:Table)?\[[^\]]*](?:\{[^}]*})?/gi, "")
    .replace(/@\w+\[[^\]]*](?:\{([^}]*)})?/g, (_, label = "") => label)
    .replace(/&Reference\[([^\]]*)](?:\{([^}]*)})?/gi, (_, target, label) => label ?? target.split(/\s+\w+=/)[0].split("=").pop().replace(/^"|"$/g, ""))
    .replace(/\[\[(\/\w{1,30}\s+)?(.{0,500}?)]](?:\{([^}]*)})?/g, (_, command = "", formula, label) =>
      label ?? (command === "" || /^\/(?:r|roll|gmr|gmroll|br|broll|sr|sroll|pr|publicroll)\s/i.test(command) ? formula.split("#")[0].trim() : ""));
}

/** HTML as plain text, with no enrichment. A source without any tag is plain text already: its line breaks are kept. */
export function htmlToText(html, parseHtml = parseHtmlWithBrowser) {
  const source = String(html ?? "");
  // Only marked-up text needs a parser.
  const text = /[<&]/.test(source.replace(/<br>/g, "")) ? flatten(parseHtml(source)) : source.replace(/[ \t\r\n\f]+/g, " ").replaceAll("<br>", "\n");
  return reduceTokens(text).split("\n").map(row => row.replace(/ {2,}/g, " ").trim()).filter(Boolean).join("\n");
}

/** `text` in at most `max` UTF-16 code units, cut between two words and ended with an ellipsis. */
export function cutWords(text, max) {
  if (text.length <= max) return text;
  if (max < 2) return cutText(text, Math.max(max, 0));
  const head = text.slice(0, max - 1);
  // A single word longer than the whole room has no boundary to cut at.
  const boundary = /\s/.test(text[max - 1]) ? head.length : head.search(/\s\S*$/);
  return `${cutText(boundary > 0 ? head.slice(0, boundary) : head, max - 1)}…`;
}

/**
 * The source as the enrichment gets it: no embedded document (a whole journal page inside a description), and an inline roll
 * that Foundry would roll on the spot (`[[1d6]]`) left as its label or its dice, since a description must not hold one result.
 */
function prepareSource(html) {
  const source = String(html ?? "")
    .replace(/@Embed(?:Table)?\[[^\]]*](?:\{[^}]*})?/gi, "")
    .replace(/\[\[(?!\/)([^\]]{1,500})]](?:\{([^}]*)})?/g, (whole, formula, label) => (/\dd\d|^d\d/i.test(formula) ? label ?? formula.trim() : whole));
  return /<[a-z!/]/i.test(source) ? source : source.trim().replace(/\r?\n/g, "<br>");
}

// Foundry's own enrichment slows down with the square of a text's length: past this one, a text does without it.
const MAX_ENRICHED = 100_000;

/** Foundry 14's enrichment, or null outside Foundry. */
function foundryEnricher() {
  const editor = globalThis.foundry?.applications?.ux?.TextEditor?.implementation;
  return typeof editor?.enrichHTML === "function" ? (html, options) => editor.enrichHTML(html, options) : null;
}

/**
 * A description as plain text. `relativeTo` is the document it belongs to: relative links and the values of the inline rolls
 * are read from it. A description whose enrichment fails is converted without it rather than lost.
 */
export async function richText(html, { relativeTo = null, enrich = foundryEnricher(), parseHtml } = {}) {
  let source = prepareSource(html);
  if (!source) return "";
  if (enrich && source.length <= MAX_ENRICHED) {
    try {
      // An object and not a function, which some systems' own enrichers cannot call; read only for a text that uses it.
      const rollData = /\[\[|@(?!UUID\b)/.test(source) ? relativeTo?.getRollData?.() ?? {} : {};
      // `processVisibility` is Pathfinder's: off, so that the marks `isHidden` reads are still there.
      source = await enrich(source, { secrets: false, documents: true, links: false, embeds: false, rolls: true, custom: true, relativeTo,
        rollData, processVisibility: false });
    } catch (error) { console.warn("jdr-ninja | a description was converted without its links", error); }
  }
  return htmlToText(source, parseHtml);
}
