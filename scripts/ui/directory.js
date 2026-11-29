/**
 * The module's shortcuts in the Actors, Journal and Scenes directories share one thin row, `div.jn-directory-actions`,
 * after Foundry's own header buttons: the words « JDR Ninja » (the row's `data-label`, drawn by the stylesheet) and one
 * icon button per feature. Each button carries the name of its window as its hint and its accessible name. Each
 * integration removes its own buttons before adding them again; a row left without a button goes.
 */
import { I18N } from "../constants.js";

/** The class every shortcut button wears, whatever feature it opens. */
export const SHORTCUT_BUTTON_CLASS = "jn-directory-button";

export function removeShortcuts(root, selector) {
  root.querySelectorAll(selector).forEach(button => button.remove());
  root.querySelectorAll(".jn-directory-actions").forEach(row => { if (!row.querySelector(`.${SHORTCUT_BUTTON_CLASS}`)) row.remove(); });
}

/** The shared row: the one already rendered, or a new one at the end of the header actions. */
export function shortcutRow(root) {
  const host = root.querySelector(".header-actions") || root.querySelector(".directory-footer") || root;
  let row = host.querySelector(".jn-directory-actions");
  if (!row) {
    const name = globalThis.game?.i18n?.localize?.(`${I18N}.directory.row`) ?? "JDR Ninja";
    row = document.createElement("div");
    row.className = "jn-directory-actions";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", name);
    row.setAttribute("data-label", name);
    host.append(row);
  }
  return row;
}

/**
 * A shortcut: an icon button whose hint and accessible name are the window's full title. `count`, when it is a number
 * above zero, is shown beside the icon (what waits in « À traiter »). The visible `label` of the older row is gone: the
 * row's own words say whose buttons these are, and the icon is the one of the feature's line in Connections.
 */
export function shortcutButton({ className, icon, title, onClick, count = 0 }) {
  const button = document.createElement("button"), glyph = document.createElement("i");
  const waiting = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  button.type = "button";
  button.className = `${className} ${SHORTCUT_BUTTON_CLASS}`;
  button.setAttribute("data-tooltip", title);
  button.setAttribute("aria-label", waiting ? `${title} (${waiting})` : title);
  glyph.className = icon;
  glyph.setAttribute("aria-hidden", "true");
  button.append(glyph);
  if (waiting) {
    const badge = document.createElement("b");
    badge.className = "jn-directory-count";
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = String(waiting);
    button.append(badge);
  }
  button.addEventListener("click", onClick);
  return button;
}
