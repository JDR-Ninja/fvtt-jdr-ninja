import { MODULE_ID, I18N } from "../constants.js";
import { Connections } from "../auth/connections.js";

/**
 * The pairing of this browser with the account, as one component for every window that offers it (Connections and the
 * Atlas sync window). A window owns one `PairingFlow`, renders `flow.context()` through the partial `PAIRING_TEMPLATE`
 * and wires its own « Connecter mon compte » (`data-action="pair"`) and « Annuler » (`cancel`) buttons to `start()` and
 * `cancel()`. The code, the approval link, the waiting line and the errors are the same wherever it appears: never
 * copy them into a window. One approval grants every feature; no capability is asked for.
 *
 * A window that already runs its operations through its own busy machinery calls `run()` inside it instead of `start()`;
 * `run()` only forwards the challenge (the code and link to show) and leaves the controller, the result and the error to
 * the window.
 */
export const PAIRING_TEMPLATE = `modules/${MODULE_ID}/templates/pairing.hbs`;

/** Registers the partial with Foundry's template loader, so {{> "modules/jdr-ninja/templates/pairing.hbs"}} resolves. */
export function loadPairingTemplate() {
  return foundry.applications.handlebars?.loadTemplates?.([PAIRING_TEMPLATE]);
}

/** The name the site lists for this browser: the Foundry world and the user, at most 100 characters. */
export function defaultDeviceName() {
  return [game.world?.title || "Foundry VTT", game.user?.name || ""].filter(Boolean).join(" / ").slice(0, 100);
}

const text = key => game.i18n.localize(`${I18N}.${key}`);
const errorText = reason => reason === "moduleOutdated" ? text("status.moduleOutdated") : text(`error.${reason}`);

export class PairingFlow {
  /** The code and approval link to show while the site waits for the GM: { userCode, verificationUrl }, or null. */
  challenge = null;
  /** The sentence of the last failed pairing started by start(), or an empty string. */
  error = "";
  /** True from start() until the pairing settles, the code not yet shown included. */
  active = false;
  #controller = null;

  /** `onChange` is called whenever what the template shows changes (the code appeared, the pairing ended). */
  constructor({ connections = new Connections(), onChange = () => {} } = {}) {
    this.connections = connections;
    this.onChange = onChange;
  }

  /** What the partial renders. `instruction` is the key of the window's own sentence; `grants` adds the sentence that lists what one approval allows. */
  context({ instruction = "pairing.instruction", grants = false } = {}) {
    return { active: this.active, challenge: this.challenge, error: this.error, instruction: text(instruction), grants };
  }

  /**
   * The pairing itself, inside the window's own operation: resolves to the connection's result (`ok`, or a failing
   * `reason`). The window supplies the `signal` it aborts to cancel. The challenge is cleared when it ends.
   */
  async run({ origin, deviceName = defaultDeviceName(), signal } = {}) {
    try {
      return await this.connections.pairAccount({ origin, deviceName, signal,
        onChallenge: async challenge => {
          if (signal?.aborted) return;
          this.challenge = challenge;
          await this.onChange();
        } });
    } finally { this.challenge = null; }
  }

  /**
   * A self-managed pairing: one at a time, cancellable with cancel(), its failure kept as `error` (a cancellation is
   * not an error). Resolves to the result, which a successful pairing has already saved.
   */
  async start({ origin, deviceName } = {}) {
    if (this.active) return { ok: false, reason: "busy" };
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    Object.assign(this, { active: true, error: "", challenge: null });
    await this.onChange();
    let result;
    try { result = await this.run({ origin, deviceName, signal }); }
    catch { result = { ok: false, reason: "saveFailed" }; }
    if (!result.ok && result.reason !== "cancelled") this.error = errorText(result.reason);
    Object.assign(this, { active: false, challenge: null });
    this.#controller = null;
    await this.onChange();
    return result;
  }

  /** Stops a pairing started by start(). A window that closes calls it too: closing cancels. */
  cancel() { this.#controller?.abort(); }
}
