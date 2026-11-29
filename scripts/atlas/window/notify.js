// The notification at the end of a bulk import, shown while the sync window is closed: Foundry's own notification,
// permanent until dismissed, with one « Ouvrir » button that reopens the window. Foundry's notifications take no buttons
// of their own, so the button is added to the notification's element once Foundry has drawn it.

import { trf, tr } from "./text.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The element Foundry draws for a notification, or null while it is still queued. */
const elementOf = (doc, notification) => doc?.querySelector?.(`li.notification[data-id="${notification.id}"]`) ?? null;

/**
 * `summary` is the engine's `{ state: "done" | "stopped", worldName, count, done, total }`. A finished import is an
 * information, a stopped one an error that says what was received. `open` reopens the window.
 * Resolves true once the button is in place (tests wait for it; Foundry's own code never needs to).
 */
export async function showJobEnded(summary, { open, notifications = globalThis.ui?.notifications, doc = globalThis.document, tries = 30, wait = sleep } = {}) {
  const done = summary.state === "done";
  const message = trf(done ? "sync.job.done" : "sync.job.stopped",
    { name: summary.worldName, count: summary.count, done: summary.done, total: summary.total });
  const notification = notifications[done ? "info" : "error"](message, { permanent: true });
  if (!notification || !doc) return false;
  for (let attempt = 0; attempt < tries; attempt++) {
    const item = elementOf(doc, notification);
    if (item) {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "jn-notification-open";
      button.textContent = tr("sync.job.open");
      button.addEventListener("click", () => { open?.(); notification.remove?.(); });
      item.append(button);
      return true;
    }
    await wait(100);
  }
  return false;
}
