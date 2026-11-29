import { MODULE_ID, I18N, SETTINGS } from "../constants.js";
import { streamDeckBridge } from "./bridge.js";
import { normalizeBridgeUrl, normalizeBridgeKey, randomNonce } from "./protocol.js";
import { VariablePanel } from "../variables/panel.js";
import { MacroArgumentsPanel } from "../variables/macro-panel.js";
import { streamDeckPill, paintStreamDeckPill } from "../ui/states.js";
import { menuContext, bindMenus } from "../ui/menu.js";
import { openSingleton, releaseSingleton } from "../ui/window.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const translate = key => game.i18n.localize(`${I18N}.streamDeck.${key}`);

export { STREAM_DECK_LEVELS, streamDeckPill, paintStreamDeckPill } from "../ui/states.js";

/** With no key saved the window is a first setup, whatever the bridge says: « Connexion requise ». */
export const displayedState = status => status.configured ? status.state : "unconfigured";

/** A plain address has no secure context: the signature of the pairing cannot be computed, which the window says plainly. */
const insecureContext = () => !Reflect.has(streamDeckBridge.crypto ?? {}, "subtle");
/** The sentence of a bridge or save error code; the missing secure context has its own plain sentence. */
const errorSentence = code => code === "secureContext" ? translate("insecure") : translate(`error.${code}`);
const statusError = status => status.error ? errorSentence(status.error) : insecureContext() ? translate("insecure") : "";

export class StreamDeckPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  static instance = null;
  static open() { return openSingleton(this); }
  static DEFAULT_OPTIONS = {
    id: "jdr-ninja-stream-deck", classes: ["jdr-ninja", "jdr-ninja-stream-deck"], tag: "div",
    window: { title: `${I18N}.streamDeck.title`, icon: "fa-solid fa-table-cells", resizable: true },
    position: { width: 600, height: "auto" },
    actions: { save: StreamDeckPanel.prototype._save, reconnect: StreamDeckPanel.prototype._reconnect,
      generate: StreamDeckPanel.prototype._generate, disconnect: StreamDeckPanel.prototype._disconnect,
      openVariables: StreamDeckPanel.prototype._openVariables, openMacroArguments: StreamDeckPanel.prototype._openMacroArguments },
  };
  static PARTS = { body: { template: `modules/${MODULE_ID}/templates/stream-deck.hbs`, scrollable: [".jn-scroll"] } };
  _busy = false;
  _error = "";
  /** The code of the last failure of this window, to open the address when it is the address that was refused. */
  _errorCode = "";
  _generated = "";
  async _prepareContext() {
    const status = streamDeckBridge.status(), enabled = streamDeckBridge.enabled(), configured = status.configured;
    // Running with a saved key and nothing changed: the one action is to reconnect. Anything else saves, and saving switches on.
    const working = enabled && configured && !this._generated;
    return { busy: this._busy, enabled, configured, active: enabled && configured,
      url: game.settings.get(MODULE_ID, SETTINGS.streamDeckUrl), generated: this._generated,
      pill: streamDeckPill(displayedState(status)), needKey: !configured,
      primary: working ? { action: "reconnect", icon: "fa-rotate", label: translate("reconnect") }
        : { action: "save", icon: "fa-floppy-disk", label: translate("save") },
      // The address folds; it opens by itself when it is the part that was refused.
      addressOpen: this._errorCode === "invalidEndpoint",
      menu: configured ? menuContext([{ action: "disconnect", icon: "fa-link-slash", label: translate("disconnect"),
        destructive: true, disabled: this._busy }]) : null,
      session: status.sessionId, revision: status.revision,
      error: this._error || statusError(status) };
  }
  _onRender(context, options) {
    super._onRender?.(context, options);
    this._disposeMenus?.();
    this._disposeMenus = this.element?.addEventListener ? bindMenus(this.element) : null;
    // The button says what clicking does: typing a key or an address turns « Reconnecter » into « Enregistrer et activer ».
    for (const name of ["streamDeckUrl", "streamDeckKey"]) {
      this.element.querySelector?.(`[name="${name}"]`)?.addEventListener?.("input", () => this._paintPrimary());
    }
    this._unsubscribe ??= streamDeckBridge.subscribe(status => {
      if (!this.rendered || this._busy) return;
      // Live game updates must not erase a pairing key or endpoint being edited.
      paintStreamDeckPill(this.element.querySelector("[data-stream-deck-status]"), displayedState(status));
      const error = this.element.querySelector("[data-stream-deck-error]");
      if (error) {
        error.textContent = this._error || statusError(status);
        error.hidden = !error.textContent;
      }
    });
  }
  /** Swaps the primary button between « Reconnecter » and « Enregistrer et activer » while a field is edited, without a render. */
  _paintPrimary() {
    const button = this.element.querySelector("[data-primary]");
    if (!button) return;
    const value = name => this.element.querySelector(`[name="${name}"]`)?.value?.trim() ?? "";
    const edited = Boolean(value("streamDeckKey")) || value("streamDeckUrl") !== game.settings.get(MODULE_ID, SETTINGS.streamDeckUrl);
    const save = edited || !streamDeckBridge.enabled() || !streamDeckBridge.status().configured || Boolean(this._generated);
    button.dataset.action = save ? "save" : "reconnect";
    const icon = button.querySelector("i"), label = button.querySelector("[data-primary-label]");
    if (icon) icon.className = `fa-solid ${save ? "fa-floppy-disk" : "fa-rotate"}`;
    if (label) label.textContent = translate(save ? "save" : "reconnect");
  }
  async _run(action) {
    if (this._busy) return;
    this._busy = true; this._error = ""; this._errorCode = "";
    try { await action(); }
    catch (error) { this._errorCode = error.code ?? "saveFailed"; this._error = errorSentence(this._errorCode); }
    finally { this._busy = false; if (this.rendered) await this.render(); }
  }
  _save() {
    const url = this.element.querySelector('[name="streamDeckUrl"]')?.value;
    const entered = this.element.querySelector('[name="streamDeckKey"]')?.value?.trim();
    const token = entered || this._generated || game.settings.get(MODULE_ID, SETTINGS.streamDeckKey);
    return this._run(async () => {
      const endpoint = normalizeBridgeUrl(url), key = normalizeBridgeKey(token);
      // Avoid connecting between endpoint/key writes; changing either always invalidates the old session.
      await game.settings.set(MODULE_ID, SETTINGS.streamDeckEnabled, false);
      await game.settings.set(MODULE_ID, SETTINGS.streamDeckKey, "");
      await game.settings.set(MODULE_ID, SETTINGS.streamDeckUrl, endpoint);
      await game.settings.set(MODULE_ID, SETTINGS.streamDeckKey, key);
      // Saving is the explicit consent a new key needs: the same button also switches back on a Stream Deck turned off from Connections.
      await game.settings.set(MODULE_ID, SETTINGS.streamDeckEnabled, true);
      this._generated = "";
    });
  }
  _generate() { this._generated = randomNonce(); return this.render(); }
  _reconnect() { streamDeckBridge.refresh(); }
  _openVariables() { return VariablePanel.open(); }
  _openMacroArguments() { return MacroArgumentsPanel.open(); }
  /** Disconnecting forgets the key the plugin shares: it asks first, in Foundry's own dialog. */
  async _disconnect() {
    if (this._busy) return;
    const escape = foundry.utils?.escapeHTML ?? (value => value);
    const answer = await foundry.applications.api.DialogV2.confirm({ modal: true, classes: ["jdr-ninja"],
      window: { title: translate("disconnectTitle"), icon: "fa-solid fa-link-slash" },
      content: `<p>${escape(translate("disconnectText"))}</p>`,
      yes: { label: translate("disconnect"), icon: "fa-solid fa-link-slash", class: "jn-danger" },
      no: { label: game.i18n.localize(`${I18N}.button.cancel`), icon: "fa-solid fa-ban" } });
    if (answer !== true) return;
    return this._run(async () => {
      await game.settings.set(MODULE_ID, SETTINGS.streamDeckEnabled, false);
      await game.settings.set(MODULE_ID, SETTINGS.streamDeckKey, ""); this._generated = "";
    });
  }
  async close(options) {
    this._unsubscribe?.(); this._unsubscribe = null; this._generated = "";
    this._disposeMenus?.(); this._disposeMenus = null;
    releaseSingleton(this);
    return super.close(options);
  }
}
