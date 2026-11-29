import { MODULE_ID, I18N, SETTINGS } from "../constants.js";
import { STATUS, isSyncableActor } from "./constants.js";
import { atlasAccess } from "./availability.js";
import { cancelAtlasRequests } from "./api.js";
import { AtlasSyncApp } from "./sync-app.js";
import { getLink } from "./flags.js";
import { pushActor, createActor, notify } from "./sync.js";
import { removeShortcuts, shortcutRow, shortcutButton } from "../ui/directory.js";
import {
  atlasReady, nodeOf, actorFromEntry, journalFromEntry, linkedArticle, isLinkedActor, openSyncWindow, syncActor, syncJournal,
  openActorInAtlas, openJournalInAtlas, sendJournal, unlinkJournal, linkJournalToArticle
} from "./entry-actions.js";

export { atlasReady };

/**
 * What waits in « À traiter », for the badge of the row's Atlas button. The sync window sets `ConnectionPanel.atlasTodoCount`
 * and Connections reads it the same way; it is a number already in memory, never a call. The panel is loaded late so that this file
 * does not import the whole Connections window; before it is loaded (and in a test) the count is zero.
 */
let connectionPanel = null;
let countSource = () => connectionPanel?.atlasTodoCount?.();
/** A seam for the tests (and for a window that would rather say its count than set it on Connections). */
export function useTodoCount(source) { countSource = source ?? (() => connectionPanel?.atlasTodoCount?.()); }
function todoCount() {
  const count = Number(countSource());
  return Number.isFinite(count) && count > 0 ? count : 0;
}

/**
 * The Atlas button of a directory's shared row, first in the row whichever integration rendered first (Atlas, then the
 * generators). The window opens on « Personnages » from Actors and on « À traiter » from Journal.
 */
function atlasRowButton(root, section) {
  removeShortcuts(root, ".jdr-ninja-atlas-open");
  if (!atlasReady()) return;
  shortcutRow(root).prepend(shortcutButton({
    className: "jdr-ninja-atlas-open", icon: "fa-solid fa-globe",
    title: game.i18n.localize(`${I18N}.atlas.app.title`), count: todoCount(),
    onClick: () => openSyncWindow({ section })
  }));
}

/** The Actors shortcut: the icon, the window's full title as its hint, and the count of what waits. */
export function renderAtlasButton(_app, html) {
  const root = nodeOf(html);
  if (root) atlasRowButton(root, "characters");
}

/** The Journal shortcut: the same row and the same button, opening on « À traiter ». */
export function renderAtlasJournalButton(_app, html) {
  const root = nodeOf(html);
  if (root) atlasRowButton(root, "todo");
}

/**
 * Always adds the entries and decides their visibility each time the menu opens. V14's DocumentDirectory
 * collects its context entries once, at first render (`_onFirstRender` → `_createContextMenus`), and
 * a later `render({ force: true })` does not ask again: an entry left out while Atlas was disabled
 * would stay missing after a GM enables it, until Foundry reloads. V14 field names (`label`,
 * `visible`, `onClick`); `name`, `condition` and `callback` are deprecated since 14.
 */
export function atlasContextOptions(_app, items) {
  const character = li => { const actor = actorFromEntry(li); return atlasReady() && isSyncableActor(actor) ? actor : null; };
  items.push({
    label: "JDRNINJA.atlas.context.sync", icon: "fa-solid fa-globe",
    visible: li => Boolean(character(li)),
    onClick: async (_event, li) => {
      const access = atlasAccess();
      if (!access.ok) { notify(access); return; }
      const actor = actorFromEntry(li);
      if (!isSyncableActor(actor)) return;
      try {
        if (getLink(actor)?.atlasCharacterId) {
          const result = await pushActor(actor);
          // A character managed on the site is never pushed from here: taking it over is the window's confirmation.
          if (result.status === STATUS.CHARACTER_MANAGED_ON_SITE) await syncActor(actor);
          else notify(result);
          return;
        }
        const campaignId = game.settings.get(MODULE_ID, SETTINGS.atlasCampaignId);
        if (!campaignId) {
          ui.notifications.warn(game.i18n.localize("JDRNINJA.atlas.notify.pickCampaign")); return;
        }
        notify(await createActor(actor, campaignId, game.settings.get(MODULE_ID, SETTINGS.atlasMarkClaimable)),
          "JDRNINJA.atlas.notify.created");
      } catch { notify({ ok: false, status: STATUS.VALIDATION_FAILED, body: {} }); }
    },
  }, {
    label: "JDRNINJA.menu.openInAtlas", icon: "fa-solid fa-arrow-up-right-from-square",
    visible: li => { const actor = character(li); return Boolean(actor) && isLinkedActor(actor); },
    onClick: (_event, li) => openActorInAtlas(actorFromEntry(li)),
  });
}

/** The Journal directory's right-click entries: unlinked, send or link; linked, sync, open or unlink. */
export function atlasJournalContextOptions(_app, items) {
  const journal = li => atlasReady() ? journalFromEntry(li) : null;
  const unlinked = li => { const doc = journal(li); return doc && !linkedArticle(doc) ? doc : null; };
  const linked = li => { const doc = journal(li); return doc && linkedArticle(doc) ? doc : null; };
  items.push(
    { label: "JDRNINJA.menu.sendToAtlas", icon: "fa-solid fa-cloud-arrow-up", visible: li => Boolean(unlinked(li)),
      onClick: (_event, li) => sendJournal(journalFromEntry(li)) },
    { label: "JDRNINJA.menu.linkToArticle", icon: "fa-solid fa-link", visible: li => Boolean(unlinked(li)),
      onClick: (_event, li) => linkJournalToArticle(journalFromEntry(li)) },
    { label: "JDRNINJA.menu.syncWithAtlas", icon: "fa-solid fa-globe", visible: li => Boolean(linked(li)),
      onClick: (_event, li) => syncJournal(journalFromEntry(li)) },
    { label: "JDRNINJA.menu.openInAtlas", icon: "fa-solid fa-arrow-up-right-from-square", visible: li => Boolean(linked(li)),
      onClick: (_event, li) => openJournalInAtlas(journalFromEntry(li)) },
    { label: "JDRNINJA.atlas.row.unlink", icon: "fa-solid fa-link-slash", visible: li => Boolean(linked(li)),
      onClick: (_event, li) => unlinkJournal(journalFromEntry(li)) }
  );
}

let registered = false;
/** Registered once, however many times it is called (the entry-points registration calls it too). */
export function registerAtlasIntegration() {
  if (registered) return;
  registered = true;
  Hooks.on("renderActorDirectory", renderAtlasButton);
  Hooks.on("renderJournalDirectory", renderAtlasJournalButton);
  Hooks.on("getActorContextOptions", atlasContextOptions);
  Hooks.on("getJournalEntryContextOptions", atlasJournalContextOptions);
  // Late, so that registering a hook never waits for the Connections window and its dependencies.
  import("../connection-panel.js").then(module => { connectionPanel = module.ConnectionPanel; }).catch(() => {});
}

/** For tests: forgets the registration and the loaded panel. */
export function resetAtlasIntegration() { registered = false; connectionPanel = null; }

/** Gives the Atlas buttons their count again (the sync window calls it when what waits changes), and the other open directories. */
export function refreshAtlasDirectories() {
  for (const directory of [ui.actors, ui.journal]) if (directory?.rendered) directory.render({ force: true });
}

/** World switch/credential changes immediately invalidate the old sync surface on every client. */
export function refreshAtlasIntegration() {
  cancelAtlasRequests();
  if (AtlasSyncApp.instance?.rendered) {
    AtlasSyncApp.instance.close().catch(() => {});
  }
  refreshAtlasDirectories();
}
