// Words and small formatters shared by the Atlas window's models (no Foundry global at import time).

import { I18N } from "../../constants.js";
import { PILL_ICONS } from "../../ui/states.js";
import { formatMoment } from "../../ui/format.js";
import { localizeStatus } from "../constants.js";
import { STATE } from "../sync/constants.js";
import { refusalKey, warningKey, stateKey } from "../sync/keys.js";

/** `JDRNINJA.<key>`. Named `tr`, never `L` or `text`: the check script reads those two as prefixed helpers. */
export const tr = key => game.i18n.localize(`${I18N}.${key}`);
export const trf = (key, data) => game.i18n.format(`${I18N}.${key}`, data);

export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

/** A pill: its level, the level's icon and its word. */
export const pillOf = (level, label, icon = PILL_ICONS[level]) => ({ level, icon, label });

/** The pill level of a synced element, from the mocks' table of state words. */
export const STATE_LEVEL = Object.freeze({
  [STATE.upToDate]: "neutral", [STATE.siteNewer]: "info", [STATE.foundryNewer]: "success", [STATE.both]: "error",
  [STATE.newOnSite]: "info", [STATE.newInFoundry]: "neutral", [STATE.deletedOnSite]: "warning", [STATE.deletedInFoundry]: "warning",
  [STATE.cannotSend]: "warning", [STATE.excluded]: "neutral", [STATE.notIncluded]: "neutral", [STATE.managedOnSite]: "neutral",
  [STATE.sheetChanged]: "success"
});

export const statePill = state => pillOf(STATE_LEVEL[state] ?? "neutral", game.i18n.localize(stateKey(state)));

/** The sentence of a refusal (`{ code, kind, status? }`): its own string, else the site's status sentence. */
export function refusalText(refusal) {
  const key = refusalKey(refusal);
  return key ? game.i18n.localize(key) : localizeStatus(refusal?.status ?? refusal?.code);
}

/** The sentence of a warning (`{ code, count? }`). */
export const warningText = warning => game.i18n.format(warningKey(warning), { count: warning.count ?? "" });

/** A date or moment in Foundry's language, or an empty string. */
export const momentText = value => formatMoment(value, game.i18n.lang) ?? "";

export const accessLabel = access => tr(`sync.access.${access}`);

/** A text for a search: case and accents ignored. */
export const searchKey = text => String(text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().trim();
