/**
 * Helpers shared by the full sheet converters, pure and null-safe. The full sheet is the detailed
 * play sheet that goes beside the summary of a character: the API contract refuses it whole on a
 * wrong type, an unknown code, a text over its bound or a list over its cap, so a converter trims,
 * cuts, defaults and clamps everything through these before it sends anything.
 */
import { cutText } from "../converters/text.js";

/** The languages the site prints a play sheet in. */
export const LOCALES = Object.freeze(["fr", "en", "es", "de", "it"]);

/**
 * The full sheet of this actor cannot be sent for a reason its GM must read (`reason` is a code such
 * as `BEASTFORM`). The summary still goes: only the full sheet is left out.
 */
export class FullSheetBlocked extends Error {
  constructor(reason) {
    super(`Full sheet blocked: ${reason}`);
    this.name = "FullSheetBlocked";
    this.reason = reason;
  }
}

/** `value` as a whole number, truncated then clamped to the bounds; `fallback` as it is for what is no number. */
export function whole(value, min, max, fallback = 0) {
  const number = toNumber(value);
  if (number === null) return fallback;
  // `+ 0` turns the -0 a truncation can give into 0.
  return Math.min(Math.max(Math.trunc(number), min), max) + 0;
}

/** Characters that cannot travel: a lone half of a surrogate pair makes the whole request unreadable for the site. */
export const UNSENDABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

let coded = false;
/**
 * Runs `build`, which is synchronous, with the game system's labels left as codes: they follow the language of each GM's
 * Foundry, and two GMs of one world must find the same fingerprint.
 */
export function withCodes(build) {
  coded = true;
  try { return build(); } finally { coded = false; }
}
/** True while the labels of the game system stay codes (`withCodes`). */
export const showsCodes = () => coded;

/** `value` as one line of at most `max` UTF-16 code units: every run of white space becomes one space. */
export function line(value, max) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  // Without what cannot travel, so that a name made of nothing else is seen as blank here and not by the site.
  return cutText(String(value).replace(/[\s\u0085]+/g, " ").replace(UNSENDABLE, "").replace(/ {2,}/g, " "), max);
}

/** `value` when `allowed` (an array, a Set, or an object's own keys) holds it, `fallback` otherwise. */
export function code(value, allowed, fallback) {
  if (Array.isArray(allowed)) return allowed.includes(value) ? value : fallback;
  if (allowed instanceof Set) return allowed.has(value) ? value : fallback;
  return typeof value === "string" && Object.hasOwn(allowed ?? {}, value) ? value : fallback;
}

/** The first `max` entries of a list; what is left out is reported as `LIST_CUT:name`. */
export function list(entries, max, name, ctx) {
  const all = setOrArray(entries);
  if (all.length <= max) return all;
  ctx?.warn?.("LIST_CUT", name);
  return all.slice(0, max);
}

/** `value` as an entry's Foundry reference, or null when the API contract would refuse it. */
export function extOf(value) {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(value) ? value : null;
}

/** The actor's items of these types (all of them without a type), in the order its sheet shows them. */
export function itemsOf(actor, ...types) {
  // The sort is stable, so items that share a `sort` keep the order of the collection.
  return valuesOf(actor?.items)
    .filter((item) => item && (types.length === 0 || types.includes(item.type)))
    .sort((a, b) => (toNumber(a.sort) ?? 0) - (toNumber(b.sort) ?? 0));
}

/** A Set, an array or any other iterable but a string as a new array; everything else is an empty one. */
export function setOrArray(value) {
  if (value === null || typeof value !== "object" || typeof value[Symbol.iterator] !== "function") return [];
  return [...value];
}

/** A number as the site's language writes it, two decimals at most and no thousands separator; "" for no number. */
export function number(value, locale) {
  const parsed = toNumber(value);
  if (parsed === null) return "";
  const text = String(Math.round(parsed * 100) / 100 + 0);
  return locale === "en" ? text : text.replace(".", ",");
}

/** A finite number, or null. An empty string is no number, where `Number("")` would give 0. */
function toNumber(value) {
  if (typeof value === "string" ? value.trim() === "" : typeof value !== "number") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The documents of an embedded collection: Foundry's iterates over values, a Map over pairs. */
function valuesOf(collection) {
  if (collection instanceof Map && typeof collection.values === "function") return [...collection.values()];
  return setOrArray(collection);
}
