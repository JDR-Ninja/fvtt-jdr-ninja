// Article converters (Atlas document <-> Foundry journal page), against the shared examples
// (tests/fixtures/conversion-examples.json, a snapshot of the site's file). Plain Node, no Foundry global.
//   node --test tests/article-conversion.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  articleToJournal, fingerprintArticle, fingerprintOfJournal, hashText, journalToArticle, normalizeDocument, toAtlas, toHtml
} from "../scripts/atlas/lore/index.js";
import { ConversionError } from "../scripts/atlas/lore/constants.js";
import { parseTree } from "./article-dom.mjs";

const fixture = JSON.parse(await readFile(new URL("./fixtures/conversion-examples.json", import.meta.url), "utf8"));
const journalOfEntry = fixture.ids.journalOfEntry;
const entryOfJournal = Object.fromEntries(Object.entries(journalOfEntry).map(([entry, journal]) => [journal, entry]));

const ctx = {
  journalIdOfEntry: entryId => journalOfEntry[entryId],
  entryIdOfJournal: journalId => entryOfJournal[journalId],
  includeSecrets: true,
  parseHtml: parseTree
};
const read = (html, extra = {}) => toAtlas(parseTree(html), { ...ctx, ...extra });
const doc = content => ({ type: "doc", content });
const norm = value => normalizeDocument(value);

test("the snapshot holds the 18 examples", () => {
  assert.equal(fixture.examples.length, 18);
  assert.equal(fixture.examples.filter(e => e.direction === "up").length, 4);
});

test("the snapshot is the site's file when the site checkout is given (JDR_SITE_CHECKOUT)", async t => {
  const site = process.env.JDR_SITE_CHECKOUT;
  if (!site) return t.skip("JDR_SITE_CHECKOUT is not set");
  // A checkout may hold the file with other line endings: they are not part of the examples.
  const sha = bytes => createHash("sha256").update(bytes.toString("utf8").split("\r\n").join("\n")).digest("hex");
  const theirs = await readFile(join(site, "src/JdrNinja.Tests/Fixtures/FoundryConversion/conversion-examples.json"));
  const ours = await readFile(new URL("./fixtures/conversion-examples.json", import.meta.url));
  assert.equal(sha(ours), sha(theirs));
});

for (const example of fixture.examples) {
  const up = example.direction === "up";
  const expectedWarnings = example.warnings ?? [];

  test(`example ${example.id}: toAtlas(foundryStored) equals atlas (requirement 2)`, () => {
    const result = read(example.foundryStored);
    assert.equal(result.refusal, null);
    assert.deepEqual(result.doc, norm(doc(example.atlas)));
    assert.deepEqual(result.warnings, expectedWarnings);
  });

  test(`example ${example.id}: the authored html reads back to atlas`, () => {
    const result = read(example.html);
    assert.equal(result.refusal, null);
    assert.deepEqual(result.doc, norm(doc(example.atlas)));
    assert.deepEqual(result.warnings, expectedWarnings);
  });

  if (!up) {
    test(`example ${example.id}: toHtml(atlas) equals html (requirement 1)`, () => {
      assert.equal(toHtml(doc(example.atlas), ctx), example.html);
    });

    test(`example ${example.id}: nothing is lost on a round trip (requirement 3)`, () => {
      const written = toHtml(doc(example.atlas), ctx);
      // Through Foundry's storage: the example's stored form stands for it, since toHtml gives example.html.
      assert.equal(written, example.html);
      assert.deepEqual(read(example.foundryStored).doc, norm(doc(example.atlas)));
      // And without storage: the authored form straight back.
      assert.deepEqual(read(written).doc, norm(doc(example.atlas)));
    });
  }
}

test("the content array and the doc object give the same html", () => {
  const example = fixture.examples.find(e => e.id === "text-basic");
  assert.equal(toHtml(example.atlas, ctx), toHtml(doc(example.atlas), ctx));
});

test("a node toHtml does not know is an error, never a silent loss", () => {
  assert.throws(() => toHtml(doc([{ type: "somethingNew" }]), ctx), error => error instanceof ConversionError && error.code === "unknownNode");
});

// ── refusals ────────────────────────────────────────────────────────────────

test("secrets are refused unless the switch is on", () => {
  const html = fixture.examples.find(e => e.id === "secrets").foundryStored;
  assert.equal(read(html, { includeSecrets: false }).refusal.code, "secretNotAllowed");
  assert.equal(read(html, { includeSecrets: undefined }).refusal.code, "secretNotAllowed");
  assert.equal(read(html).refusal, null);
});

test("a secret without a GUID id, or a duplicated one, gets a new GUID", () => {
  let n = 0;
  const newGuid = () => `0198c3a2-7b1e-7c44-9f0a-2d6b1c3e4f0${++n}`;
  const id = "0198c3a2-7b1e-7c44-9f0a-2d6b1c3e4f50";
  const html = `<section class="secret"><p>a</p></section><section class="secret" id="${id}"><p>b</p></section>`
    + `<section class="secret" id="${id}"><p>c</p></section><section class="secret" id="not-a-guid"><p>d</p></section>`;
  const ids = read(html, { newGuid }).doc.content.map(s => s.attrs.id);
  assert.deepEqual(ids, ["0198c3a2-7b1e-7c44-9f0a-2d6b1c3e4f01", id, "0198c3a2-7b1e-7c44-9f0a-2d6b1c3e4f02", "0198c3a2-7b1e-7c44-9f0a-2d6b1c3e4f03"]);
  assert.match(read("<section class=\"secret\"><p>x</p></section>").doc.content[0].attrs.id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
});

const factBox = inner => `<aside class="atlas-factbox" data-atlas-variant="world">${inner}</aside>`;
const row = (label, value) => `<dt><p>${label}</p></dt><dd><p>${value}</p></dd>`;

test("a fact box without a title reads as the site stores it: an empty title, and the journal written from it reads back the same", () => {
  for (const inner of [`<dl>${row("a", "b")}</dl>`, `<p class="atlas-factbox-title"></p><dl>${row("a", "b")}</dl>`, `<p class="atlas-factbox-title"> </p><dl>${row("a", "b")}</dl>`]) {
    const result = read(factBox(inner));
    assert.equal(result.refusal, null, inner);
    assert.deepEqual(result.doc.content[0].content[0], { type: "atlasFactBoxTitle" }, inner);
  }
  // As received from the site (an Althar article): the title field is there and empty.
  const site = doc([{ type: "atlasFactBox", content: [{ type: "atlasFactBoxTitle" },
    { type: "atlasFactBoxRow", content: [{ type: "atlasFactBoxLabel", content: [{ type: "text", text: "Type" }] }, { type: "atlasFactBoxValue", content: [{ type: "text", text: "Auberge" }] }] }] }]);
  const back = read(toHtml(site, ctx));
  assert.equal(back.refusal, null);
  assert.equal(fingerprintArticle("Auberge du Quai", back.doc), fingerprintArticle("Auberge du Quai", site), "an untouched journal reads « up to date », not « cannot be sent »");
});

test("fact box refusals", () => {
  assert.equal(read(factBox("<p class=\"atlas-factbox-title\">T</p><dl></dl>")).refusal.code, "factBoxEmpty");
  assert.equal(read(factBox(`<p class="atlas-factbox-title">T</p><dl>${row("", "")}</dl>`)).refusal.code, "factBoxEmpty");
  const rows = n => Array.from({ length: n }, (_, i) => row(`l${i}`, "v")).join("");
  assert.equal(read(factBox(`<p class="atlas-factbox-title">T</p><dl>${rows(24)}</dl>`)).refusal, null);
  assert.equal(read(factBox(`<p class="atlas-factbox-title">T</p><dl>${rows(25)}</dl>`)).refusal.code, "factBoxTooLong");
  assert.equal(read(factBox(`<p class="atlas-factbox-title">T</p><dl>${row("x".repeat(81), "v")}</dl>`)).refusal.code, "factBoxTooLong");
  assert.equal(read(factBox(`<p class="atlas-factbox-title">T</p><dl>${row("x".repeat(80), "v".repeat(300))}</dl>`)).refusal, null);
  assert.equal(read(factBox(`<p class="atlas-factbox-title">T</p><dl>${row("x", "v".repeat(301))}</dl>`)).refusal.code, "factBoxTooLong");
});

test("fact box repairs: lonely dt or dd, empty rows, mentions in a label", () => {
  const html = factBox(`<p class="atlas-factbox-title">T</p><dl><dt><p>Seul</p></dt><dt><p>Pair</p></dt><dd><p>v</p></dd>`
    + `<dd><p>orpheline</p></dd><dt><p></p></dt><dd><p></p></dd><dt><p>M @UUID[JournalEntry.JrnlAAAAAAAAAAA1]{Le roi}</p></dt><dd><p>x</p></dd></dl>`);
  const rows = read(html).doc.content[0].content.slice(1);
  const text = nodes => (nodes ?? []).map(n => n.text ?? n.attrs?.label).join("");
  assert.deepEqual(rows.map(r => [text(r.content[0].content), text(r.content[1].content)]),
    [["Seul", ""], ["Pair", "v"], ["", "orpheline"], ["M Le roi", "x"]]);
  assert.ok(rows.every(r => !JSON.stringify(r.content[0]).includes("entryMention")));
});

test("a box in a box is refused at any depth, a box in a callout or a column is fine", () => {
  const inner = "<aside class=\"atlas-box\"><p>dedans</p></aside>";
  assert.equal(read(`<aside class="atlas-box"><p>a</p>${inner}</aside>`).refusal.code, "boxInBox");
  assert.equal(read(`<aside class="atlas-box"><aside class="atlas-callout"><div class="atlas-row"><div class="atlas-col">${inner}</div></div></aside></aside>`).refusal.code, "boxInBox");
  assert.equal(read(`<aside class="atlas-callout">${inner}</aside>`).refusal, null);
  assert.equal(read(`${inner}${inner}`).refusal, null);
});

test("a title over 120 characters is refused", () => {
  const long = "t".repeat(121);
  assert.equal(read(`<aside class="atlas-callout"><p class="atlas-callout-title">${long}</p><p>x</p></aside>`).refusal.code, "titleTooLong");
  assert.equal(read(`<aside class="atlas-box"><p class="atlas-box-title">${long}</p><p>x</p></aside>`).refusal.code, "titleTooLong");
  assert.equal(read(`<details><summary>${long}</summary><p>x</p></details>`).refusal.code, "titleTooLong");
  assert.equal(read(factBox(`<p class="atlas-factbox-title">${long}</p><dl>${row("a", "b")}</dl>`)).refusal.code, "titleTooLong");
  assert.equal(journalToArticle({ name: long, pages: [] }, ctx).refusal.code, "titleTooLong");
  assert.equal(journalToArticle({ name: "t".repeat(120), pages: [] }, ctx).refusal, null);
});

test("a damaged protected block is refused, a deleted one is simply gone", () => {
  const good = "eyJ0eXBlIjoidGFibGVPZkNvbnRlbnRzIiwiYXR0cnMiOnsidGl0bGUiOiJTb21tYWlyZSJ9fQ==";
  const block = payload => `<div class="atlas-block atlas-toc" data-atlas-node="${payload}" contenteditable="false"><p>x</p></div>`;
  assert.equal(read(block(good)).refusal, null);
  assert.equal(read(block("%%%")).refusal.code, "payloadDamaged");
  assert.equal(read(block(Buffer.from("not json").toString("base64"))).refusal.code, "payloadDamaged");
  assert.equal(read(block(Buffer.from(JSON.stringify({ type: "paragraph" })).toString("base64"))).refusal.code, "payloadDamaged");
  assert.equal(read(block(Buffer.from(JSON.stringify({ type: "sessionMention", attrs: {} })).toString("base64"))).refusal.code, "payloadDamaged");
  assert.equal(read("<div class=\"atlas-block atlas-toc\" contenteditable=\"false\"></div>").refusal.code, "payloadDamaged");
  const span = payload => `<p><span class="atlas-mention" data-atlas-node="${payload}">x</span></p>`;
  assert.equal(read(span(good)).refusal.code, "payloadDamaged");
  assert.equal(read("<p>plus rien</p>").refusal, null);
});

test("a Foundry reference over 500 characters, or with a label over 200, is refused", () => {
  assert.equal(read(`<p>@Embed[${"a".repeat(492)}]</p>`).refusal, null);
  assert.equal(read(`<p>@Embed[${"a".repeat(493)}]</p>`).refusal.code, "referenceTooLong");
  assert.equal(read(`<p>@Check[x]{${"l".repeat(201)}}</p>`).refusal.code, "referenceTooLong");
  assert.equal(read(`<p>@Check[x]{${"l".repeat(200)}}</p>`).refusal, null);
});

test("a document over 1 MiB once converted is refused", () => {
  const paragraph = `<p>${"x".repeat(1000)}</p>`;
  assert.equal(read(paragraph.repeat(1100)).refusal.code, "documentTooLarge");
  assert.equal(read(paragraph.repeat(100)).refusal, null);
});

// ── what Foundry holds that Atlas refuses ───────────────────────────────────

test("media are removed with a warning, formatting marks are dropped without one", () => {
  const result = read("<p>a<video src=\"x.mp4\"></video><img src=\"y.webp\">b</p><p><u>c</u><mark>d</mark><i class=\"fas fa-skull\"></i></p>");
  assert.deepEqual(result.warnings, ["mediaDropped", "imageDropped"]);
  assert.deepEqual(result.doc.content.map(p => p.content[0].text), ["ab", "cd"]);
});

test("a figure that is not a protected block keeps its caption as a paragraph", () => {
  const result = read("<figure><img src=\"a.png\"><figcaption>Légende</figcaption></figure>");
  assert.deepEqual(result.doc.content, [{ type: "paragraph" }, { type: "paragraph", content: [{ type: "text", text: "Légende" }] }]);
  assert.deepEqual(result.warnings, ["imageDropped"]);
});

test("headings 4 to 6 become level 3, unknown containers are unwrapped, loose text gets its paragraph", () => {
  const result = read("<h6>a</h6><article><header><p>b</p></header></article><ul><li>nu</li></ul>texte libre");
  assert.deepEqual(result.doc.content, [
    { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: "a" }] },
    { type: "paragraph", content: [{ type: "text", text: "b" }] },
    { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "nu" }] }] }] },
    { type: "paragraph", content: [{ type: "text", text: "texte libre" }] }
  ]);
});

test("an empty page is one empty paragraph; whitespace between blocks adds nothing", () => {
  assert.deepEqual(read("").doc, { type: "doc", content: [{ type: "paragraph" }] });
  assert.deepEqual(read("<p>a</p>\n  <p>b</p>\n").doc.content.length, 2);
});

test("links: http, https and mailto stay, any other scheme loses the mark and keeps the text", () => {
  const marks = html => read(html).doc.content[0].content.map(n => n.marks?.map(m => m.attrs.href));
  // "j" and "r" lose their link and, with no mark left, merge into one text node.
  assert.deepEqual(marks("<p><a href=\"mailto:a@b.c\">m</a><a href=\"javascript:void(0)\">j</a><a href=\"/rel\">r</a><a href=\"https://x.test/p?q=1\">h</a></p>"),
    [["mailto:a@b.c"], undefined, ["https://x.test/p?q=1"]]);
  assert.equal(read("<p><a href=\"data:text/html,x\">z</a></p>").doc.content[0].content[0].text, "z");
});

test("a link to a bare address is the same link with or without the closing slash", () => {
  const link = href => ({ type: "paragraph", content: [{ type: "text", text: "l", marks: [{ type: "link", attrs: { href } }] }] });
  assert.deepEqual(norm(doc([link("https://www.jdr.ninja")])), norm(doc([link("https://www.jdr.ninja/")])));
  assert.notDeepEqual(norm(doc([link("https://www.jdr.ninja/a")])), norm(doc([link("https://www.jdr.ninja/a/")])));
});

// ── inline references ───────────────────────────────────────────────────────

test("inline references: linked journal, unlinked journal, dice, anything else", () => {
  const nodes = html => read(html).doc.content[0].content;
  assert.deepEqual(nodes("<p>@UUID[JournalEntry.JrnlAAAAAAAAAAA1]</p>"), [{ type: "entryMention", attrs: { entryId: "0198aaaa-0000-7000-8000-000000000001" } }]);
  assert.deepEqual(read("<p>@UUID[JournalEntry.JrnlAAAAAAAAAAA1]</p>", { titleOfJournal: () => "Le roi" }).doc.content[0].content,
    [{ type: "entryMention", attrs: { entryId: "0198aaaa-0000-7000-8000-000000000001", label: "Le roi" } }]);
  assert.equal(nodes("<p>@UUID[JournalEntry.Inconnu1]{Ailleurs}</p>")[0].type, "foundryRef");
  assert.equal(nodes("<p>@UUID[JournalEntry.JrnlAAAAAAAAAAA1.JournalEntryPage.P1]{Page}</p>")[0].type, "foundryRef");
  assert.deepEqual(nodes("<p>[[/roll 2d6 + 3]]</p>"), [{ type: "diceRoll", attrs: { expression: "2d6 + 3" } }]);
  assert.deepEqual(nodes("<p>[[/r 4d6kh3]]{Stats}</p>"), [{ type: "diceRoll", attrs: { expression: "4d6kh3", label: "Stats" } }]);
  assert.equal(nodes("<p>[[/r 1d20 # commentaire]]</p>")[0].type, "foundryRef");
  assert.equal(nodes("<p>[[/r @abilities.str.mod]]</p>")[0].type, "foundryRef");
  assert.equal(nodes("<p>[[/gmroll 1d6]]</p>")[0].type, "foundryRef");
  assert.deepEqual(nodes("<p>&Reference[condition=prone]</p>")[0].attrs, { source: "&Reference[condition=prone]", label: "&Reference[condition=prone]" });
  assert.deepEqual(nodes("<p>@Check[dex dc=12]{Jet de Dex}</p>")[0].attrs, { source: "@Check[dex dc=12]{Jet de Dex}", label: "Jet de Dex" });
});

test("a mark over a reference stays on the node", () => {
  const node = read("<p><strong>@Check[dex]{x}</strong></p>").doc.content[0].content[0];
  assert.deepEqual(node.marks, [{ type: "bold" }]);
});

// ── repairs ─────────────────────────────────────────────────────────────────

test("callout and box: the first title paragraph wins wherever it sits, a body is always there", () => {
  const callout = read("<aside class=\"atlas-callout\"><p>avant</p><p class=\"atlas-callout-title\">Titre</p><p class=\"atlas-callout-title\">Second</p></aside>").doc.content[0];
  assert.deepEqual(callout.content.map(n => n.type), ["calloutTitle", "paragraph", "paragraph"]);
  assert.equal(callout.content[2].content[0].text, "Second");
  const empty = read("<aside class=\"atlas-box\"><p class=\"atlas-box-title\">T</p></aside>").doc.content[0];
  assert.deepEqual(empty.content.map(n => n.type), ["atlasBoxTitle", "paragraph"]);
  assert.deepEqual(read("<aside class=\"atlas-callout\" data-atlas-variant=\"bogus\" data-atlas-icon=\"Bad Icon\"><p>x</p></aside>").doc.content[0].attrs, undefined);
});

test("columns: spans clamped, shared evenly when missing, a row without columns is unwrapped", () => {
  const spans = html => read(html).doc.content[0].content.map(c => c.attrs.span);
  assert.deepEqual(spans("<div class=\"atlas-row\"><div class=\"atlas-col\"><p>a</p></div><div class=\"atlas-col\"><p>b</p></div><div class=\"atlas-col\"><p>c</p></div></div>"), [4, 4, 4]);
  assert.deepEqual(spans("<div class=\"atlas-row\"><div class=\"atlas-col\" data-atlas-span=\"20\"><p>a</p></div><div class=\"atlas-col\" data-atlas-span=\"0\"><p>b</p></div></div>"), [12, 1]);
  assert.deepEqual(read("<div class=\"atlas-row\"><p>a</p></div>").doc.content.map(n => n.type), ["paragraph"]);
  assert.deepEqual(read("<div class=\"atlas-row\"><div class=\"atlas-col\"></div></div>").doc.content[0].content[0].content, [{ type: "paragraph" }]);
});

test("an attributed quote without its attribution is a plain blockquote", () => {
  assert.equal(read("<blockquote class=\"atlas-quote\"><p>x</p></blockquote>").doc.content[0].type, "blockquote");
  assert.equal(read("<blockquote class=\"atlas-quote\"><p>x</p><p class=\"atlas-quote-by\"></p></blockquote>").doc.content[0].type, "blockquote");
  assert.equal(read("<blockquote class=\"atlas-quote\"><p>x</p><p class=\"atlas-quote-by\">Qui</p></blockquote>").doc.content[0].attrs.attribution, "Qui");
});

test("a table keeps its column widths and spans, drops the defaults", () => {
  const html = "<table><tbody><tr><td colspan=\"1\" data-atlas-colwidth=\"120,,80\"><p>a</p></td><th rowspan=\"2\"><p>b</p></th></tr></tbody></table>";
  const cells = read(html).doc.content[0].content[0].content;
  assert.deepEqual(cells[0].attrs, { colwidth: [120, null, 80] });
  assert.deepEqual(cells[1].attrs, { rowspan: 2 });
  assert.equal(toHtml(doc([{ type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", attrs: { colwidth: [120, null, 80] }, content: [{ type: "paragraph" }] }] }] }])),
    "<table><tbody><tr><td data-atlas-colwidth=\"120,,80\"><p></p></td></tr></tbody></table>");
});

test("a code block keeps its line breaks, with or without the inner code element", () => {
  assert.equal(read("<pre><code>a\nb</code></pre>").doc.content[0].content[0].text, "a\nb");
  assert.equal(read("<pre>a<br>b</pre>").doc.content[0].content[0].text, "a\nb");
});

test("text that looks like markup is escaped on the way down and comes back unchanged", () => {
  const original = doc([{ type: "paragraph", content: [{ type: "text", text: "1 < 2 & 3 > 2 <b>non</b>" }] }]);
  assert.equal(toHtml(original), "<p>1 &lt; 2 &amp; 3 &gt; 2 &lt;b&gt;non&lt;/b&gt;</p>");
  assert.deepEqual(read(toHtml(original)).doc, norm(original));
});

// ── pages, title, fingerprint ───────────────────────────────────────────────

const page = (name, html, sort, extra = {}) => ({ name, type: "text", sort, text: { format: 1, content: html }, ...extra });

test("one text page: nothing is added, the title is the journal's name", () => {
  const article = journalToArticle({ name: "Althar", pages: [page("Autre nom", "<h1>H</h1><p>x</p>", 0)] }, ctx);
  assert.equal(article.title, "Althar");
  assert.deepEqual(article.doc.content.map(n => n.type), ["heading", "paragraph"]);
  assert.deepEqual(article.warnings, []);
  assert.equal(article.doc.content[0].attrs.level, 1);
});

test("several text pages are merged in sort order, each name a level 1 heading, headings moved down and clamped", () => {
  const article = journalToArticle({
    name: "J",
    pages: [page("Deux", "<h3>c</h3><p>d</p>", 200), page("Un", "<h1>a</h1><h2>b</h2>", 100), { name: "Carte", type: "image", sort: 300 }, { name: "Notes", type: "text", sort: 400, text: { format: 2, content: "# md" } }]
  }, ctx);
  assert.deepEqual(article.doc.content.map(n => [n.type, n.attrs?.level, n.content?.[0]?.text]), [
    ["heading", 1, "Un"], ["heading", 2, "a"], ["heading", 3, "b"],
    ["heading", 1, "Deux"], ["heading", 3, "c"], ["paragraph", undefined, "d"]
  ]);
  assert.deepEqual(article.warnings, [{ code: "pagesMerged", count: 2 }, { code: "nonTextPages", count: 2 }]);
});

test("the warnings of a page and the refusal of a page reach the article", () => {
  assert.deepEqual(journalToArticle({ name: "J", pages: [page("p", "<p><img src=\"a.png\"></p>", 0)] }, ctx).warnings, [{ code: "imageDropped" }]);
  const refused = journalToArticle({ name: "J", pages: [page("p", "<aside class=\"atlas-factbox\"></aside>", 0)] }, ctx);
  assert.equal(refused.refusal.code, "factBoxEmpty");
  assert.equal(refused.doc, null);
  assert.equal(refused.fingerprint, null);
});

test("articleToJournal writes one text page named like the journal", () => {
  const journal = articleToJournal("Althar", doc([{ type: "paragraph", content: [{ type: "text", text: "x" }] }]), ctx);
  assert.deepEqual(journal, { name: "Althar", pages: [{ name: "Althar", type: "text", text: { format: 1, content: "<p>x</p>" } }] });
});

test("fingerprint: same for the same article however it was written, different when title or content change", () => {
  const stored = fixture.examples.find(e => e.id === "callout");
  const a = journalToArticle({ name: "T", pages: [page("T", stored.foundryStored, 0)] }, ctx);
  const b = journalToArticle({ name: "T", pages: [page("T", stored.html, 0)] }, ctx);
  assert.match(a.fingerprint, /^[0-9a-f]{32}$/);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(a.fingerprint, fingerprintOfJournal({ name: "T", pages: [page("T", stored.html, 0)] }, ctx));
  assert.notEqual(a.fingerprint, journalToArticle({ name: "T2", pages: [page("T", stored.html, 0)] }, ctx).fingerprint);
  assert.notEqual(a.fingerprint, journalToArticle({ name: "T", pages: [page("T", `${stored.html}<p>de plus</p>`, 0)] }, ctx).fingerprint);
  // A default attribute and a key order are not a change.
  const x = doc([{ type: "paragraph", attrs: { textAlign: "left", dropCap: false }, content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }]);
  const y = doc([{ content: [{ text: "ab", type: "text" }], type: "paragraph" }]);
  assert.equal(fingerprintArticle("T", x), fingerprintArticle("T", y));
});

test("fingerprint: the hash function is injected, and the default needs no crypto.subtle", async () => {
  const seen = [];
  assert.equal(fingerprintArticle("T", doc([{ type: "paragraph" }]), text => { seen.push(text); return "h"; }), "h");
  assert.equal(seen[0], "{\"doc\":{\"content\":[{\"type\":\"paragraph\"}],\"type\":\"doc\"},\"title\":\"T\"}");
  assert.equal(hashText("a"), hashText("a"));
  assert.notEqual(hashText("a"), hashText("b"));
  assert.notEqual(hashText("ab"), hashText("ba"));
  for (const file of ["fingerprint.js", "canonical.js", "to-html.js", "to-atlas.js", "pages.js", "payload.js"]) {
    const source = await readFile(new URL(`../scripts/atlas/lore/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /crypto\.subtle|randomUUID|navigator\.clipboard/, file);
  }
});

test("the converters need no Foundry global", () => {
  for (const name of ["game", "foundry", "Hooks", "ui", "CONFIG", "canvas"]) assert.equal(typeof globalThis[name], "undefined", name);
});
