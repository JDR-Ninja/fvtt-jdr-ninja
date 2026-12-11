// Who manages a character's sheet (lot M3). Pure functions over what the site answered: no Foundry global.

/** `"foundry"` or `"site"`. A list item or a lookup item without the field (an older site) is managed by Foundry. */
export function managedByOf(item) {
  return item?.managedBy === "site" ? "site" : "foundry";
}

export const isManagedOnSite = item => managedByOf(item) === "site";

/**
 * The options of a character push. `target` is the list or lookup item of the linked character. `confirmedLink` is true
 * only for the push that follows a link the GM just confirmed (« Gérer ce personnage depuis Foundry ? »): that push
 * carries `takeOver`. A routine push never does. `campaignId` is the character's campaign, when the item says it.
 */
export function characterPushOptions(target, { confirmedLink = false } = {}) {
  return { managedBy: managedByOf(target), takeOver: confirmedLink === true && isManagedOnSite(target), campaignId: target?.campaignId };
}

/**
 * Splits linked characters for a routine « Synchroniser » : the ones to push, and the ones skipped because the sheet
 * is managed on the site (state « Géré sur le site », no send button, the reason under the row).
 * `entries` is `[{ actor, target }]`.
 */
export function routineCharacterPlan(entries) {
  const push = [], skipped = [];
  for (const entry of entries) (isManagedOnSite(entry.target) ? skipped : push).push(entry);
  return { push, skipped };
}
