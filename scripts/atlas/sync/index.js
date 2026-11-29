// The one import point of the article sync engine for the windows and the entry points (lots M4, M6).
// `getSyncEngine()` is the engine of this Foundry world (one per page); `registerSyncHooks()` and `resumeSync()` are
// what the module's startup calls (see the report of lot M3: main.js is not edited by this lot).

import { atlasAccess } from "../availability.js";
import { createSyncEngine } from "./engine.js";
import { createFoundryAdapter } from "./foundry-adapter.js";

export { createSyncEngine, PackageError } from "./engine.js";
export { createFoundryAdapter, entryTypeLabel, ENTRY_TYPE_LABELS } from "./foundry-adapter.js";
export { STATE, ACTION, RESULT, JOB_STATE, ACCESS, SITE_STATUS } from "./constants.js";
export { managedByOf, isManagedOnSite, characterPushOptions, routineCharacterPlan } from "./characters.js";
export { buildReport, localizedReportLabels, REPORT_LABELS } from "./report.js";
export { refusalKey, warningKey, stateKey, actionKey, resultKey } from "./keys.js";

let engine = null, options = {};

/**
 * The engine of this Foundry world. The first call may give `{ notifyJobEnded, windowOpen }` (the window's own
 * notification with its « Ouvrir » button, and whether the window is open); later calls ignore their arguments.
 */
export function getSyncEngine(adapterOptions = {}) {
  if (!engine) { options = adapterOptions; engine = createSyncEngine({ adapter: createFoundryAdapter(options) }); }
  return engine;
}

/** Forgets the engine (a world or credential change, tests). */
export function resetSyncEngine() { engine = null; }

/** The `ready` hook's work: a bulk job saved with the world is followed again, wherever it had got to. GM only, and only while Atlas may work. */
export function resumeSync() {
  if (!atlasAccess().ok) return Promise.resolve(null);
  return getSyncEngine().resume();
}

/** The `init` hook's work: a linked journal that gets a GM secret section is closed at once (while « Inclure les secrets » is ticked). */
export function registerSyncHooks() {
  Hooks.on("updateJournalEntryPage", page => {
    if (!game.user?.isGM || !atlasAccess().ok || !page?.parent?.id) return;
    getSyncEngine().closeIfGmSecret(page.parent.id).catch(() => {});
  });
}
