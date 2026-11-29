/**
 * The one-time notice of the update that retired the Atlas world token. A world that still holds the old `atlasToken`
 * setting (a pasted world token) is told once, permanently, that Atlas now uses the account connection and that its
 * Atlas world is chosen in the Atlas window; then the old `atlasToken` and `atlasOrigin` settings are deleted. Actor
 * links are untouched: they hold Atlas character ids, which do not depend on the credential.
 *
 * Runs at `ready` on one client per world, the active GM's, so two GMs loading at once never show it twice. The old
 * settings are no longer registered, so `game.settings.get` would throw: their Setting documents are read directly.
 * The old standalone Atlas module (`LEGACY_MODULE_ID`) still active is warned about here too, as before.
 */
import { MODULE_ID, SETTINGS } from "../constants.js";
import { LEGACY_MODULE_ID } from "./constants.js";

/** The keys of the retired settings, as they were stored (`jdr-ninja.<key>`). */
export const RETIRED_SETTINGS = Object.freeze(["atlasToken", "atlasOrigin"]);

const stored = key => game.settings.storage?.get("world")?.getSetting(`${MODULE_ID}.${key}`) ?? null;

/** True while the world still holds a non-empty world token from module 0.6.0 or older. */
export function hasRetiredAtlasToken() {
  const value = stored("atlasToken")?.value;
  return typeof value === "string" && value.trim() !== "";
}

export async function checkAccountNotice() {
  if (game.user?.isGM !== true || game.users?.activeGM?.id !== game.user.id) return;
  const documents = RETIRED_SETTINGS.map(stored).filter(Boolean);
  if (documents.length) {
    // The notice first, so a failed deletion shows it again on the next load rather than never.
    if (hasRetiredAtlasToken() && !game.settings.get(MODULE_ID, SETTINGS.atlasAccountNotice)) {
      ui.notifications.info(game.i18n.localize("JDRNINJA.atlas.accountNotice"), { permanent: true });
      await game.settings.set(MODULE_ID, SETTINGS.atlasAccountNotice, new Date().toISOString());
    }
    for (const document of documents) await document.delete();
  }
  if (game.modules?.get(LEGACY_MODULE_ID)?.active === true) {
    ui.notifications.warn(game.i18n.localize("JDRNINJA.atlas.status.LEGACY_MODULE_ACTIVE"), { permanent: true });
  }
}
