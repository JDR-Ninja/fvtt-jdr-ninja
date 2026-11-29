/**
 * The entry points of lot M6, registered together by `registerAtlasEntryPoints()` (call it at `init`, in place of
 * `registerAtlasIntegration()`, which it calls itself):
 *
 *  - the editor's « Atlas » menu: four insert entries (a callout, a box, a fact box, two columns) and
 *    « Ajouter une ligne à la fiche ». What they insert is what the article converter writes for a new block of that kind,
 *    so the converter reads it back as that block (tests/atlas-entry-editor.test.mjs);
 *  - the header controls of a character sheet and of a journal (the newer kind of sheet, a « ⋮ » menu built when it opens);
 *  - on the older kind of character sheet (pf2e, sf2e, fallout) one labelled « Atlas » button in the title bar;
 *  - the sidebar rows and right-click entries, which live in `integration.js`.
 *
 * Every one of them is for a GM only, while Atlas is on and an account is connected (`atlasReady()`).
 */

import { I18N } from "../constants.js";
import { isSyncableActor } from "./constants.js";
import { toHtml } from "./lore/index.js";
import { registerAtlasIntegration } from "./integration.js";
import {
  atlasReady, syncActor, isLinkedActor, openActorInAtlas, syncJournal, linkedArticle, openJournalInAtlas, sendJournal,
  unlinkJournal, linkJournalToArticle
} from "./entry-actions.js";

const text = key => game.i18n.localize(`${I18N}.${key}`);

// ── the editor's « Atlas » menu ──────────────────────────────────────────────────────────────

const empty = type => ({ type, content: [] });
const paragraph = () => ({ type: "paragraph", content: [] });

/** The new blocks, as Atlas nodes: `toHtml` writes them exactly as it writes an article's, defaults included. */
const NEW_BLOCKS = Object.freeze({
  callout: () => ({ type: "callout", attrs: { variant: "info" }, content: [empty("calloutTitle"), paragraph()] }),
  box: () => ({ type: "atlasBox", attrs: { kind: "aside", frame: "card", tone: "neutral" }, content: [empty("atlasBoxTitle"), paragraph()] }),
  factBox: () => ({ type: "atlasFactBox", attrs: { variant: "neutral" }, content: [empty("atlasFactBoxTitle"), factBoxRow()] }),
  columns: () => ({ type: "atlasRow", content: [6, 6].map(span => ({ type: "atlasCol", attrs: { span }, content: [paragraph()] })) })
});
const factBoxRow = () => ({ type: "atlasFactBoxRow", content: [empty("atlasFactBoxLabel"), empty("atlasFactBoxValue")] });

/** The HTML each entry inserts (exported for the tests). */
export function newBlockHtml(kind) { return toHtml([NEW_BLOCKS[kind]()]); }
const ROW_HTML = () => toHtml([{ type: "atlasFactBox", attrs: {}, content: [factBoxRow()] }]).replace(/^.*?<dl>|<\/dl>.*$/g, "");

const parse = html => foundry.prosemirror.dom.parseString(html);

/** Inserts a block after the top-level block the caret is in (a block never lands inside another one the GM is typing in). */
function insertBlock(kind) {
  return (state, dispatch, view) => {
    const { $from } = state.selection;
    const doc = parse(newBlockHtml(kind));
    const transaction = state.tr.insert($from.depth >= 1 ? $from.after(1) : $from.pos, doc.content);
    (dispatch ?? view?.dispatch)?.(transaction);
    return true;
  };
}

const MAX_ROWS = 24;
const isFactBox = node => node.type.name === "aside" && String(node.attrs?.classes ?? "").split(/\s+/).includes("atlas-factbox");

/**
 * « Ajouter une ligne à la fiche »: a label and a value appended to the fact box the caret is in. A GM cannot add a row by
 * typing (Enter inside a value adds a paragraph to it), so this entry is the way. It does nothing outside a fact box (and says
 * so in a notification), and at the 24 rows the site accepts.
 */
export function addFactBoxRow(state, dispatch, view) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const box = $from.node(depth);
    if (!isFactBox(box)) continue;
    let list = null;
    box.forEach((child, offset) => { if (child.type.name === "dl") list = { node: child, offset }; });
    if (!list) return false;
    let rows = 0;
    list.node.forEach(child => { if (child.type.name === "dt") rows++; });
    if (rows >= MAX_ROWS) return false;
    const end = $from.start(depth) + list.offset + list.node.nodeSize - 1;
    const transaction = state.tr.insert(end, parse(`<dl>${ROW_HTML()}</dl>`).firstChild.content);
    (dispatch ?? view?.dispatch)?.(transaction);
    return true;
  }
  // Outside a fact box nothing happens, and the GM is told why (not when the command is only asked whether it applies).
  if (dispatch || view) globalThis.ui?.notifications?.info?.(text("editor.menu.noFactBox"));
  return false;
}

/** `getProseMirrorMenuDropDowns`: a dedicated menu, checked with the mouse in Foundry 14 (spike 2). */
export function editorMenu(_menu, menus) {
  if (!atlasReady()) return;
  menus.atlas = {
    title: text("editor.menu.atlas"), cssClass: "jn-atlas",
    entries: [
      { action: "jn-atlas-callout", title: text("editor.menu.callout"), cmd: insertBlock("callout") },
      { action: "jn-atlas-box", title: text("editor.menu.box"), cmd: insertBlock("box") },
      { action: "jn-atlas-factbox", title: text("editor.menu.factBox"), cmd: insertBlock("factBox") },
      { action: "jn-atlas-columns", title: text("editor.menu.columns"), cmd: insertBlock("columns") },
      { action: "jn-atlas-factbox-row", title: text("editor.menu.factBoxRow"), cmd: addFactBoxRow }
    ]
  };
}

// ── the sheets' header ───────────────────────────────────────────────────────────────────────

const control = (action, icon, labelKey, onClick) => ({ action, icon, label: text(labelKey), onClick });
const add = (controls, entry) => { if (!controls.some(existing => existing.action === entry.action)) controls.push(entry); };

/** The character sheet's « ⋮ » menu: « Synchroniser avec Atlas » (the window on that row, never a push), and « Ouvrir dans Atlas » for a linked character. */
function actorControls(actor, controls) {
  if (!atlasReady() || !isSyncableActor(actor)) return;
  add(controls, control("jnAtlasSync", "fa-solid fa-globe", "menu.syncWithAtlas", () => syncActor(actor)));
  if (isLinkedActor(actor)) add(controls, control("jnAtlasOpen", "fa-solid fa-arrow-up-right-from-square", "menu.openInAtlas", () => openActorInAtlas(actor)));
}

/** The journal's menu: linked, sync / open / unlink; not linked, send / link. */
function journalControls(journal, controls) {
  if (!atlasReady()) return;
  if (linkedArticle(journal)) {
    add(controls, control("jnAtlasSync", "fa-solid fa-globe", "menu.syncWithAtlas", () => syncJournal(journal)));
    add(controls, control("jnAtlasOpen", "fa-solid fa-arrow-up-right-from-square", "menu.openInAtlas", () => openJournalInAtlas(journal)));
    add(controls, control("jnAtlasUnlink", "fa-solid fa-link-slash", "atlas.row.unlink", () => unlinkJournal(journal)));
  } else {
    add(controls, control("jnAtlasSend", "fa-solid fa-cloud-arrow-up", "menu.sendToAtlas", () => sendJournal(journal)));
    add(controls, control("jnAtlasLink", "fa-solid fa-link", "menu.linkToArticle", () => linkJournalToArticle(journal)));
  }
}

/**
 * `getHeaderControlsApplicationV2` (every sheet of the newer kind: dnd5e, tor2e, wfrp4e, daggerheart and the journal),
 * filtered on the sheet's document. The narrower `getHeaderControlsActorSheetV2` was checked on dnd5e only; this one was
 * checked live on all four systems of the newer kind (spike 8).
 */
export function headerControls(app, controls) {
  const document = app?.document;
  if (!Array.isArray(controls)) return;
  if (document?.documentName === "Actor") actorControls(document, controls);
  else if (document?.documentName === "JournalEntry") journalControls(document, controls);
}

/**
 * The older kind of character sheet (pf2e, sf2e, fallout) has no menu: its title bar gets one « Atlas » button, which opens
 * the sync window on that character's row (owner, 2026-11-28). `buttons.unshift` puts it beside the system's own.
 */
export function legacyActorButton(app, buttons) {
  const actor = app?.actor ?? app?.document ?? app?.object;
  if (!Array.isArray(buttons) || actor?.documentName !== "Actor") return;
  if (!atlasReady() || !isSyncableActor(actor)) return;
  if (buttons.some(button => button.class === "jdr-ninja-atlas-sheet")) return;
  buttons.unshift({
    label: text("atlas.app.openButton"), class: "jdr-ninja-atlas-sheet", icon: "fa-solid fa-globe",
    onclick: () => { void syncActor(actor); }
  });
}

let registered = false;
/** Every hook of the lot. Called once at `init`; it also registers the sidebar rows and context entries (`registerAtlasIntegration`). */
export function registerAtlasEntryPoints() {
  if (registered) return;
  registered = true;
  Hooks.on("getProseMirrorMenuDropDowns", editorMenu);
  Hooks.on("getHeaderControlsApplicationV2", headerControls);
  Hooks.on("getActorSheetHeaderButtons", legacyActorButton);
  registerAtlasIntegration();
}

/** For tests. */
export function resetAtlasEntryPoints() { registered = false; }
