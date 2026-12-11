/**
 * The language of the full sheet's printed words: the GM's own language on the site (`sheetLocale` of a campaign's character
 * list), never Foundry's. The last one read is kept in this browser with the account it belongs to, so a push normally needs
 * no request of its own.
 */
import { MODULE_ID, SETTINGS, DEFAULT_ORIGIN } from "../constants.js";
import { LOCALES } from "./full-sheet/shared.js";
import { hashText } from "../util/hash.js";

/** After a week the language is read again, in case the GM changed it on the site. */
const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
/** How long a read that gave no language is not tried again, so that syncing many characters does not repeat it for each one. */
const RETRY_MS = 60 * 1000;
/** The last read and the account it was for, shared by the pushes made at the same time. */
let asked = { account: null, at: 0, done: null };

const setting = key => globalThis.game.settings.get(MODULE_ID, key);
const accountKey = () => hashText(`${setting(SETTINGS.accountOrigin) || DEFAULT_ORIGIN} ${setting(SETTINGS.accountToken) ?? ""}`);

/** Keeps the language a character list answered. An older site answers none: nothing changes. */
export async function rememberSheetLocale(locale) {
  if (!LOCALES.includes(locale)) return;
  try { await globalThis.game.settings.set(MODULE_ID, SETTINGS.atlasSheetLocale, { account: accountKey(), locale, at: Date.now() }); }
  catch { /* A browser that keeps nothing reads it again in the next session. */ }
}

/**
 * The language of the next full sheet. `read` asks the site for a character list (its answer goes through
 * `rememberSheetLocale`) and is called at most once a minute while nothing recent is known. Without an answer: the last
 * language known for this account, then Foundry's own when the site has it, then French. Never throws.
 */
export async function sheetLocale(read) {
  const account = accountKey();
  const known = () => {
    const kept = setting(SETTINGS.atlasSheetLocale);
    return kept?.account === account && LOCALES.includes(kept.locale) ? kept : null;
  };
  let kept = known();
  if (!(kept && Date.now() - kept.at < FRESH_MS)) {
    // A read that fails leaves the language known so far.
    if (asked.account !== account || Date.now() - asked.at >= RETRY_MS) asked = { account, at: Date.now(), done: Promise.resolve().then(read).catch(() => {}) };
    await asked.done;
    kept = known();
  }
  const foundry = String(globalThis.game.i18n?.lang ?? "").split("-")[0];
  return kept?.locale ?? (LOCALES.includes(foundry) ? foundry : LOCALES[0]);
}

/** Forgets the read of the session (tests). */
export function resetSheetLocale() { asked = { account: null, at: 0, done: null }; }
