import { MODULE_ID, I18N } from "../constants.js";

/**
 * The « ⋮ » menu: where a window puts what is not the main action (a row's less frequent actions, a quiet destructive
 * one with its confirmation, the window's own entries). Markup is the partial `MENU_TEMPLATE` fed by `menuContext()`;
 * behaviour is `bindMenus(root)`, called from the window's `_onRender`, which returns the function that undoes it (call it
 * before the next render and on close). Items are ordinary `data-action` buttons, so the window's own `actions` handle
 * them like any other control; the menu only opens, closes and moves the focus.
 */
export const MENU_TEMPLATE = `modules/${MODULE_ID}/templates/menu.hbs`;

/** Registers the partial with Foundry's template loader, so {{> "modules/jdr-ninja/templates/menu.hbs"}} resolves. */
export function loadMenuTemplate() {
  return foundry.applications.handlebars?.loadTemplates?.([MENU_TEMPLATE]);
}

/**
 * What the partial renders under `menu`. `items` are `{ action, label, icon?, id?, destructive?, disabled? }`: `id` becomes
 * `data-id` (the row the action is for), `destructive` makes the entry quiet (never red at rest) and the window keeps its
 * confirmation. `label` is the name of the « ⋮ » button for assistive technology and as its hint.
 */
export function menuContext(items, { label = game.i18n.localize(`${I18N}.menu.otherActions`) } = {}) {
  return { label, items: items.filter(Boolean).map(item => ({ icon: "", id: "", destructive: false, disabled: false, ...item })) };
}

const OPEN = "[data-jn-menu] > .jn-menu:not([hidden])";

/** Closes every open menu under `root`, and returns the focus to the button that opened it when `focus` is true. */
export function closeMenus(root, { focus = false } = {}) {
  for (const menu of root.querySelectorAll(OPEN)) {
    menu.hidden = true;
    const toggle = menu.parentElement?.querySelector("[data-jn-menu-toggle]");
    toggle?.setAttribute("aria-expanded", "false");
    if (focus) toggle?.focus();
  }
}

/** Opens the menu of `wrap`, closes the others, and puts the focus on its first enabled entry. */
function open(root, wrap) {
  closeMenus(root);
  const menu = wrap.querySelector(".jn-menu");
  if (!menu) return;
  menu.hidden = false;
  wrap.querySelector("[data-jn-menu-toggle]")?.setAttribute("aria-expanded", "true");
  menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
}

/** Wires every `[data-jn-menu]` under `root`. Returns the function that removes what it added. */
export function bindMenus(root, { document: doc = globalThis.document } = {}) {
  const onClick = event => {
    const toggle = event.target?.closest?.("[data-jn-menu-toggle]");
    if (toggle) {
      const wrap = toggle.closest("[data-jn-menu]");
      const opened = !wrap.querySelector(".jn-menu")?.hidden;
      if (opened) closeMenus(root); else open(root, wrap);
      return;
    }
    // A choice closes the menu; the entry's own data-action still runs through the window's actions.
    if (event.target?.closest?.('[role="menuitem"]')) closeMenus(root);
  };
  const onKey = event => {
    const item = event.target?.closest?.('[role="menuitem"]');
    if (event.key === "Escape" && root.querySelector(OPEN)) { event.stopPropagation(); closeMenus(root, { focus: true }); return; }
    if (!item || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = [...item.closest(".jn-menu").querySelectorAll('[role="menuitem"]:not(:disabled)')];
    const at = items.indexOf(item);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : (at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    event.preventDefault();
    items[next]?.focus();
  };
  // A press anywhere else closes the menu, as a native one would.
  const onPress = event => { if (!event.target?.closest?.("[data-jn-menu]")) closeMenus(root); };
  root.addEventListener("click", onClick);
  root.addEventListener("keydown", onKey);
  doc?.addEventListener("pointerdown", onPress, true);
  return () => {
    root.removeEventListener("click", onClick);
    root.removeEventListener("keydown", onKey);
    doc?.removeEventListener("pointerdown", onPress, true);
  };
}
