// What the module's startup calls for the Atlas sync: the engine made once, with the two options only the window can
// give it (is the window open, and what to say when a bulk import ends), the hooks, and the count « Connexions » shows.

import { getSyncEngine, registerSyncHooks, resumeSync } from "../sync/index.js";
import { AtlasSyncApp } from "../sync-app.js";
import { sheetWatch, registerSheetHooks } from "../sheet-watch.js";
import { atlasAccess } from "../availability.js";
import { atlasEngine } from "./engine.js";
import { showJobEnded } from "./notify.js";

let lastTodo = null;

/** How many elements wait in « À traiter » (the Atlas line of Connections shows it): the articles, and the characters whose sheet changed. */
export function atlasTodoCount() {
  let articles = 0, sheets = 0;
  try { articles = Number(atlasEngine().view().counts.todo) || 0; } catch { /* no engine yet: no article waits */ }
  try { sheets = sheetWatch().count(); } catch { /* no sheet read yet */ }
  return articles + sheets;
}

/**
 * The `init` hook's work: the journal hook, and the engine created with `windowOpen` and `notifyJobEnded`. `onTodoChange`
 * is called when the « À traiter » count changed (the caller redraws Connections).
 */
export function configureAtlasSync({ onTodoChange = () => {} } = {}) {
  registerSyncHooks();
  registerSheetHooks();
  const engine = getSyncEngine({
    windowOpen: () => AtlasSyncApp.isOpen(),
    notifyJobEnded: summary => showJobEnded(summary, { open: () => AtlasSyncApp.open({ section: "todo" }) })
  });
  const follow = () => {
    const count = atlasTodoCount();
    if (count !== lastTodo) { lastTodo = count; onTodoChange(); }
  };
  engine.subscribe(follow);
  sheetWatch().subscribe(follow);
  return engine;
}

/**
 * The `ready` hook's work: a bulk job saved with the world is followed again, and the sheets of the linked characters are read
 * once, so Connections counts the ones that changed without the window being opened.
 */
export function resumeAtlasSync() {
  try { if (atlasAccess().ok) sheetWatch().recompute(); } catch (error) { console.error("jdr-ninja | the sheets could not be read", error); }
  return Promise.resolve(resumeSync()).catch(error => console.error("jdr-ninja | Atlas sync could not resume", error));
}
