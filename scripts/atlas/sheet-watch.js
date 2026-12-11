// « Fiche modifiée »: which linked characters have a sheet that changed since their last push.
//
// Each successful push or creation keeps the fingerprint of the sheet it sent on the actor's link (`sheetHash`, see
// `sheetFingerprint` in converter.js). A character is listed when its link has one and the sheet as it stands now gives another,
// or when the site answered that it waits for the full sheet (`fullSheetRequired`). Hit points, spent slots and the rest of the
// state of play are not compared for the full sheet. A link written by module 0.6.0 has no fingerprint: that character is not
// listed until its next push, so nobody gets a wall of rows after the update. A character managed on the site is never listed
// (its sheet is never sent from Foundry).
//
// Reading a sheet means running the system's converter, so the answer is kept: it is computed for every linked character once
// (`recompute`, when the window loads and at startup), then for one character only when a Foundry document of it changes
// (`touch`, from the actor and item hooks, after a short pause so a burst of edits is read once). Nothing here runs per render.

import { sheetFingerprint } from "./converter.js";
import { getLink } from "./flags.js";
import { isSyncableActor } from "./constants.js";
import { idKey } from "./row-filter.js";

/** True when the actor's sheet differs from the one its last push sent. `fingerprint` is a seam for tests. */
export function sheetHasChanged(actor, { link = getLink(actor), fingerprint = sheetFingerprint } = {}) {
  const baseline = link?.sheetHash;
  if (link?.atlasCharacterId && link.fullSheetRequired === true) return true;
  if (!link?.atlasCharacterId || typeof baseline !== "string" || baseline === "") return false;
  try { return fingerprint(actor) !== baseline; } catch { return false; }
}

/**
 * The cache of the characters whose sheet changed. `actors()` lists the Foundry actors; `setTimer` / `clearTimer` are the
 * pause's seams. Listeners are told when the set of changed characters (or the managed ones) is not the same any more.
 */
export function createSheetWatch({ actors = () => globalThis.game?.actors?.filter?.(actor => isSyncableActor(actor)) ?? [], changed = sheetHasChanged, delay = 300,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = id => clearTimeout(id) } = {}) {
  const found = new Set();
  const pending = new Set();
  const listeners = new Set();
  let managed = new Set();
  let timer = null;

  const keyOf = actor => idKey(getLink(actor)?.atlasCharacterId);
  const emit = () => { for (const listener of [...listeners]) { try { listener(); } catch { /* a listener must not stop the others */ } } };
  const eligible = actor => isSyncableActor(actor) && Boolean(getLink(actor)?.atlasCharacterId);

  /** Reads one actor again; true when the answer changed. */
  function read(actor) {
    const was = found.has(actor.id);
    const now = eligible(actor) && changed(actor);
    if (now) found.add(actor.id); else found.delete(actor.id);
    return was !== now;
  }

  const api = {
    /** Every linked character again (the window's load, startup, after a run). */
    recompute() {
      const list = [...actors()];
      let moved = false;
      const present = new Set(list.map(actor => actor.id));
      for (const id of [...found]) if (!present.has(id)) { found.delete(id); moved = true; }
      for (const actor of list) if (read(actor)) moved = true;
      if (moved) emit();
      return api.ids();
    },
    /** One actor again, now. */
    refresh(actor) {
      if (actor && read(actor)) emit();
      return api.has(actor?.id);
    },
    /** One actor again once things are quiet: what the document hooks call. */
    touch(actorId) {
      if (!actorId) return;
      pending.add(actorId);
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => { timer = null; api.flush(); }, delay);
      timer?.unref?.();
    },
    /** The actors touched since the last flush, read now. */
    flush() {
      if (timer !== null) { clearTimer(timer); timer = null; }
      const ids = [...pending];
      pending.clear();
      let moved = false;
      for (const id of ids) {
        const actor = globalThis.game?.actors?.get?.(id);
        if (!actor) { if (found.delete(id)) moved = true; continue; }
        if (read(actor)) moved = true;
      }
      if (moved) emit();
    },
    /** The Atlas characters (lookup ids) managed on the site: never listed. Called when the window has read the lookup. */
    setManaged(ids) {
      const next = new Set([...ids].map(idKey).filter(Boolean));
      const same = next.size === managed.size && [...next].every(id => managed.has(id));
      managed = next;
      if (!same) emit();
    },
    has(actorId) { return found.has(actorId) && !api.isManaged(actorId); },
    isManaged(actorId) {
      const actor = globalThis.game?.actors?.get?.(actorId);
      return Boolean(actor) && managed.has(keyOf(actor));
    },
    /** The ids of the characters to list, in the order the actors come. */
    ids() { return [...found].filter(id => !api.isManaged(id)); },
    count() { return api.ids().length; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    /** Forgets everything (tests, a change of world). */
    reset() { found.clear(); pending.clear(); managed = new Set(); if (timer !== null) { clearTimer(timer); timer = null; } }
  };
  return api;
}

let shared = null;
/** The one watch of this page. */
export function sheetWatch() { return shared ??= createSheetWatch(); }
/** Replaces the shared watch (tests); no argument forgets it. */
export function useSheetWatch(watch) { shared = watch ?? null; }

/**
 * The `init` hook's work: a changed actor or a changed, added or removed item of an actor is read again (GM only, since only
 * a GM syncs). Returns what it registered, for the tests.
 */
export function registerSheetHooks(watch = sheetWatch()) {
  const actorOf = document => {
    const owner = document?.documentName === "Actor" ? document : document?.parent;
    return owner?.documentName === "Item" ? owner.parent : owner;
  };
  const touch = document => {
    const actor = actorOf(document);
    if (globalThis.game?.user?.isGM === true && actor?.documentName === "Actor") watch.touch(actor.id);
  };
  const names = ["updateActor", "deleteActor", "createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"];
  for (const name of names) Hooks.on(name, touch);
  return names;
}
