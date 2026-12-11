/**
 * The full sheet of an actor (`fullSheet` in a push or create body): everything the site's play sheet holds, beside the
 * summary every push carries. Each system has its converter; this file gives them what they share (the texts, the warnings,
 * the envelope) and keeps the result under the sizes of the API contract.
 */
import * as daggerheart from "./daggerheart.js";
import * as dnd5e from "./dnd5e.js";
import * as mgt2 from "./mgt2.js";
import * as pf2e from "./pf2e.js";
import * as sf2e from "./sf2e.js";
import { FullSheetBlocked, LOCALES, UNSENDABLE, withCodes } from "./shared.js";
import { cutWords, richText } from "./text.js";

/** The Foundry systems whose characters have a full sheet. */
export const FULL_SHEET_SYSTEMS = Object.freeze(["dnd5e", "daggerheart", "pf2e", "sf2e", "mgt2"]);

/** Why a full sheet was left out, beside the reasons a converter gives (`FullSheetBlocked`). */
export const BLOCKED = Object.freeze({ FAILED: "FAILED", TOO_LARGE: "TOO_LARGE" });

const VERSION = 1;
const CONVERTERS = { dnd5e, daggerheart, pf2e, sf2e, mgt2 };
let converters = CONVERTERS;
/** Replaces the converters (tests); no argument puts the module's own back. */
export function useFullSheetConverters(table) { converters = table ?? CONVERTERS; }

/**
 * The API contract's caps, in characters of its escaped JSON: 512 Ki for the sheet and 16 Ki for the state. The site adds an
 * id to each entry and a few empty fields, hence the margins and the allowance per entry. Its third cap, 1 MiB as sent,
 * cannot be reached under these two: no character takes more bytes on the wire than escaped.
 */
const SHEET_CHARACTERS = 512 * 1024 - 32 * 1024;
const STATE_CHARACTERS = 16 * 1024 - 1024;
const ENTRY_ALLOWANCE = 64;
/** What a text is cut to when the sheet is too large, the longest texts first. */
const SHORT_TEXT = 300;
/** The most warnings the body carries: nothing reads them but a person looking at the request. */
const SENT_WARNINGS = 50;
/** Descriptions converted at the same time: each may look documents up in a compendium. */
const TEXTS_AT_ONCE = 8;

/** A description waiting for its conversion, left by `ctx.text` where the plain text goes. */
class TextSlot {
  constructor(html, { max = 8000, before = "", after = "", ref } = {}) {
    Object.assign(this, { html, max, before: String(before ?? ""), after: String(after ?? ""), ref });
  }
}

/**
 * A copy of what the converter built, which may hold arrays of the actor itself, with every text slot and the place it sits
 * in listed in `places`.
 */
function copy(value, places) {
  if (value === null || typeof value !== "object") return value;
  const holder = Array.isArray(value) ? [] : {};
  for (const [key, child] of Object.entries(value)) {
    if (child instanceof TextSlot) places.push({ holder, key, slot: child });
    holder[key] = child instanceof TextSlot ? "" : typeof child === "string" ? child.replace(UNSENDABLE, "") : copy(child, places);
  }
  return holder;
}

/** The length of a value in the site's escaped JSON, each entry's future id included. */
export function escapedLength(value) {
  const json = JSON.stringify(value) ?? "";
  // A quote inside a string is `\"` here (two characters) and six there: the backslash is counted as well, on the safe side.
  const escaped = json.match(/[^\x20-\x7e]|[<>&'+`]|\\"/g)?.length ?? 0;
  const entries = json.match(/"ext":/g)?.length ?? 0;
  return json.length + escaped * 5 + entries * ENTRY_ALLOWANCE;
}

/** The document a description belongs to: its `ref` starts with an item's id, or it is the actor's own. */
function ownerOf(actor, ref) {
  return actor.items?.get?.(String(ref ?? "").split(".")[0]) ?? actor;
}

async function resolveTexts(places, actor, warn) {
  const slots = [...new Set(places.map(({ slot }) => slot))];
  for (let start = 0; start < slots.length; start += TEXTS_AT_ONCE) {
    await Promise.all(slots.slice(start, start + TEXTS_AT_ONCE).map(async slot => {
      const text = await richText(slot.html, { relativeTo: ownerOf(actor, slot.ref) });
      const whole = `${slot.before}${text}${slot.after}`.replace(UNSENDABLE, "").trim();
      slot.value = whole;
      if (whole.length <= slot.max) return;
      // What the converter wrote around the description stays; the description gives way.
      const room = slot.max - slot.before.length - slot.after.length;
      slot.value = cutWords(room > 1 ? `${slot.before}${cutWords(text, room)}${slot.after}`.replace(UNSENDABLE, "").trim() : whole, slot.max);
      warn("TEXT_TRUNCATED", slot.ref);
    }));
  }
  for (const { holder, key, slot } of places) holder[key] = slot.value;
}

/** Cuts the longest texts until the sheet fits; false when it still does not with every text cut. */
function fit({ state, ...sheet }, places, warn) {
  if (escapedLength(state ?? null) > STATE_CHARACTERS) return false;
  let excess = escapedLength(sheet) - SHEET_CHARACTERS;
  const long = places.filter(({ holder, key }) => holder[key].length > SHORT_TEXT)
    .map(({ holder, key, slot }) => ({ holder, key, ref: slot.ref, size: escapedLength(holder[key]) })).sort((a, b) => b.size - a.size);
  for (const { holder, key, ref, size } of long) {
    if (excess <= 0) break;
    holder[key] = cutWords(holder[key], SHORT_TEXT);
    excess -= size - escapedLength(holder[key]);
    warn("TEXT_TRUNCATED", ref);
  }
  return excess <= 0;
}

/**
 * The full sheet of `actor`, its printed words in `locale` (the site language of the GM). Never throws: `fullSheet` is null
 * when the system has none or when it cannot be sent, and `blocked` then says why (`BLOCKED`, or the converter's own reason).
 * `warnings` are the converter's codes (`CODE` or `CODE:ref`), each once.
 */
export async function buildFullSheet(actor, { locale, systemId = globalThis.game?.system?.id } = {}) {
  const converter = FULL_SHEET_SYSTEMS.includes(systemId) ? converters[systemId] : null;
  if (!converter) return { fullSheet: null, warnings: [], blocked: null };
  const found = new Set();
  const warn = (code, ref) => { found.add(ref === undefined || ref === null || ref === "" ? String(code) : `${code}:${ref}`); };
  const language = LOCALES.includes(locale) ? locale : LOCALES[0];
  try {
    const prepared = await converter.prepare?.(actor) ?? null;
    const built = converter.build(actor, { locale: language, prepared, warn,
      text: (html, options) => new TextSlot(html, options) });
    const places = [];
    const sheet = copy(built, places);
    await resolveTexts(places, actor, warn);
    if (!fit(sheet, places, warn)) return { fullSheet: null, warnings: [...found], blocked: BLOCKED.TOO_LARGE };
    // Taken apart once the texts are in: a section that is itself a text sits in `sheet`.
    const { edition, ...sections } = sheet;
    const fullSheet = { version: VERSION, system: systemId, ...(edition === undefined ? {} : { edition }),
      origin: { systemVersion: String(globalThis.game?.system?.version ?? ""), actorId: actor.id, language: globalThis.game?.i18n?.lang ?? "", locale: language },
      ...sections, warnings: [...found].slice(0, SENT_WARNINGS) };
    return { fullSheet, warnings: [...found], blocked: null };
  } catch (error) {
    if (error instanceof FullSheetBlocked) return { fullSheet: null, warnings: [...found], blocked: error.reason };
    console.error(`jdr-ninja | the play sheet of ${actor?.name} could not be prepared`, error);
    return { fullSheet: null, warnings: [...found], blocked: BLOCKED.FAILED };
  }
}

/**
 * What « Fiche modifiée » compares of the full sheet: everything but `state`, so that hit points lost in play do not mark a
 * character as changed. Synchronous and without any DOM work, since it runs at each change of a linked character: the
 * descriptions stay as Foundry stores them and the system's labels are codes. Null for another system and for a sheet that cannot be built now.
 */
export function fullSheetFingerprintData(actor, systemId = globalThis.game?.system?.id) {
  const converter = FULL_SHEET_SYSTEMS.includes(systemId) ? converters[systemId] : null;
  if (!converter) return null;
  try {
    const { state, ...sections } = withCodes(() => converter.build(actor, { locale: LOCALES[0], prepared: null, warn() {},
      text: (html, { before = "", after = "" } = {}) => `${before ?? ""}${html ?? ""}${after ?? ""}` }));
    return sections;
  } catch { return null; }
}
