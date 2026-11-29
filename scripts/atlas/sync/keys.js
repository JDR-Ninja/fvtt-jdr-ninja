// From a code the engine returns to the language key the window shows (lot M3). Pure: no Foundry global.

const I18N = "JDRNINJA";

export const stateKey = state => `${I18N}.sync.state.${state}`;
export const actionKey = action => `${I18N}.sync.action.${action}`;
export const resultKey = result => `${I18N}.sync.result.${result}`;
/** What the window says when the site no longer honours the cursor (`needsBulk`): « Tout revérifier » in the options. */
export const cursorExpiredKey = () => `${I18N}.sync.cursorExpired`;
export const warningKey = warning => `${I18N}.sync.warn.${warning.code ?? warning}`;

/** The converters' refusal codes that have a sentence of their own (`sync.refusal.<code>`). */
const CONVERTER_REFUSALS = new Set(["secretNotAllowed", "factBoxTitleMissing", "factBoxEmpty", "factBoxTooLong", "boxInBox",
  "titleTooLong", "documentTooLarge", "payloadDamaged", "referenceTooLong"]);

/**
 * The language key of a refusal (`{ code, kind, status? }`, as a row or a result carries it):
 * a converter refusal reads `sync.refusal.<code>`; the site's `SECRET_NOT_ALLOWED` reads the same sentence as the
 * converter's; `FIRST_SYNC_REQUIRED` and `VALIDATION_FAILED` have theirs; any other site status is a status code for
 * `localizeStatus` (`kind: "site"`, `status`), which the window calls instead: this function then returns null.
 */
export function refusalKey(refusal) {
  if (!refusal) return null;
  if (CONVERTER_REFUSALS.has(refusal.code)) return `${I18N}.sync.refusal.${refusal.code}`;
  if (refusal.code === "unknownNode" || refusal.code === "conversionFailed") return `${I18N}.sync.refusal.unknownBlock`;
  if (refusal.code === "LIMIT_REACHED" || refusal.status === "LIMIT_REACHED") return `${I18N}.sync.refusal.limitReached`;
  if (refusal.code === "SECRET_NOT_ALLOWED") return `${I18N}.sync.refusal.secretNotAllowed`;
  if (refusal.code === "FIRST_SYNC_REQUIRED") return `${I18N}.sync.refusal.firstSyncRequired`;
  if (refusal.code === "TOO_LARGE" || refusal.code === "REQUEST_TOO_LARGE") return `${I18N}.sync.refusal.documentTooLarge`;
  if (refusal.kind === "site" && refusal.status === "VALIDATION_FAILED") return `${I18N}.sync.refusal.validation`;
  return null;
}
