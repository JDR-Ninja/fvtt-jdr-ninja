import { MODULE_ID, SETTINGS, DEFAULT_ORIGIN, ENDPOINTS } from "../constants.js";
import { normalizeOrigin, normalizeToken } from "./origin.js";
import { requestJson } from "./http.js";
import { pairDevice } from "./device-flow.js";

/**
 * The one credential of the module: the account's device token, saved with the site address in this browser. Atlas has
 * no credential of its own any more; its connection is this one, plus the Atlas world chosen in the Atlas window.
 */
export class Connections {
  constructor({ settings = game.settings, isGM = () => game.user?.isGM === true,
    request = requestJson, pair = pairDevice } = {}) {
    this.settings = settings;
    this.isGM = isGM;
    this.request = request;
    this.pair = pair;
  }

  /** The saved site address and whether a credential is saved. Atlas is a GM's: a player has no Atlas connection. */
  configuration(kind = "account") {
    if (kind === "atlas" && !this.isGM()) return { origin: DEFAULT_ORIGIN, configured: false };
    return { origin: this.settings.get(MODULE_ID, SETTINGS.accountOrigin) || DEFAULT_ORIGIN,
      configured: Boolean(this.settings.get(MODULE_ID, SETTINGS.accountToken)) };
  }

  /**
   * Asks the site about the saved credential. `account` reads the overlay diagnostics (who the token belongs to, and
   * whether its plan allows the overlay); `atlas` reads the worlds the account owns (`worlds`, each with its own
   * `canSync`), which is also how the account is told apart from one that may not sync.
   */
  async check(kind = "account", { origin, token, signal } = {}) {
    if (kind === "atlas" && !this.isGM()) return { ok: false, reason: "notGM" };
    const config = this.configuration(kind);
    origin ??= config.origin;
    token ??= this.settings.get(MODULE_ID, SETTINGS.accountToken);
    if (!token) return { ok: false, reason: "unconfigured" };
    const result = await this.request({ origin, path: kind === "atlas" ? ENDPOINTS.worlds : ENDPOINTS.account, token, signal });
    if (!result.ok) return result;
    const data = result.data;
    if (kind === "account") {
      if (data.ok !== true || data.tokenKind !== "foundry" || typeof data.account !== "string"
        || typeof data.entitled !== "boolean") return { ok: false, reason: "invalidResponse" };
      return { ok: true, label: data.account, allowed: data.entitled };
    }
    if (data.contractVersion !== 2) return { ok: false, reason: "moduleOutdated" };
    if (data.status !== "OK" || !Array.isArray(data.items)) return { ok: false, reason: "invalidResponse" };
    return { ok: true, worlds: data.items.filter(world => typeof world?.id === "string" && typeof world.title === "string") };
  }

  /** Checks a token and, only when the site accepts it, saves it with its address. */
  async connect({ origin, token, signal } = {}) {
    try { origin = normalizeOrigin(origin); }
    catch { return { ok: false, reason: "invalidOrigin" }; }
    // An edited origin must never receive the old credential without an explicit new paste.
    if (!String(token ?? "").trim()) {
      if (origin !== this.configuration().origin) return { ok: false, reason: "originChanged" };
      token = this.settings.get(MODULE_ID, SETTINGS.accountToken);
    }
    try { token = normalizeToken(token); }
    catch { return { ok: false, reason: "invalidToken" }; }
    const result = await this.check("account", { origin, token, signal });
    if (!result.ok || signal?.aborted) return signal?.aborted ? { ok: false, reason: "cancelled" } : result;
    await this.save(origin, token);
    return result;
  }

  async pairAccount({ origin, deviceName, signal, onChallenge } = {}) {
    const result = await this.pair({ origin, deviceName, signal, onChallenge, request: this.request });
    if (!result.ok || signal?.aborted) return signal?.aborted ? { ok: false, reason: "cancelled" } : result;
    return this.connect({ origin, token: result.token, signal });
  }

  async save(origin, token) {
    // Clear first so a settings update cannot briefly send the old token to a new origin.
    await this.settings.set(MODULE_ID, SETTINGS.accountToken, "");
    await this.settings.set(MODULE_ID, SETTINGS.accountOrigin, origin);
    await this.settings.set(MODULE_ID, SETTINGS.accountToken, token);
  }

  async disconnect() {
    await this.settings.set(MODULE_ID, SETTINGS.accountToken, "");
    return { ok: false, reason: "unconfigured" };
  }
}
