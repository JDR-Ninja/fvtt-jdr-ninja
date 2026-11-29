import { MODULE_ID, I18N, SETTINGS } from "./constants.js";
import { Connections } from "./auth/connections.js";
import { normalizeOrigin } from "./auth/origin.js";
import { AtlasSyncApp } from "./atlas/sync-app.js";
import { atlasEnabled, atlasAccess } from "./atlas/availability.js";
import { atlasWorldId } from "./atlas/api.js";
import { STATUS, localizeStatus } from "./atlas/constants.js";
import { OverlayPanel } from "./overlay/panel.js";
import { overlayRelay, LEGACY_OVERLAY_ID } from "./overlay/relay.js";
import { streamDeckBridge } from "./stream-deck/bridge.js";
import { StreamDeckPanel } from "./stream-deck/panel.js";
import { creatureClient } from "./creatures/api.js";
import { compatibilityContext } from "./creatures/compatibility.js";
import { accountState, streamDeckState, overlayState, creatureState, atlasState, paintStreamDeckPill, pill, step } from "./ui/states.js";
import { openSingleton, releaseSingleton } from "./ui/window.js";
import { PairingFlow, defaultDeviceName } from "./ui/pairing.js";
import { bindMenus, menuContext } from "./ui/menu.js";
import { MonsterGeneratorPanel, NpcGeneratorPanel } from "./creatures/panel.js";
import { VariablePanel } from "./variables/panel.js";
import { MacroArgumentsPanel } from "./variables/macro-panel.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const text = (key) => game.i18n.localize(`${I18N}.${key}`);

export { accountStatus, accountState, streamDeckState, overlayState, creatureState, atlasState } from "./ui/states.js";

/** The one icon of the last control of every line: it opens that feature's window. */
const OPEN_ICON = "fa-arrow-up-right-from-square";
/** The page that lists and revokes the paired browsers, linked from the advanced options and from the disconnect confirmation. */
const MANAGE_PATH = "/streamer/foundry";
/** An aborted check, or one whose credential changed underneath it, answers nothing. */
const checkCreatureAccess = signal => creatureClient.check(signal).then(() => ({ ok: true }),
  error => ["cancelled", "staleState"].includes(error?.code) ? null : { ok: false, reason: error?.code ?? "verificationUnavailable" });

export class ConnectionPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  static _instances = new Set();
  static instance = null;
  /**
   * How many elements wait in « À traiter » of the Atlas sync window. The sync engine sets it; until it does there is
   * nothing to count and the Atlas line says nothing of it.
   */
  static atlasTodoCount = () => 0;
  static refreshAll() {
    for (const panel of this._instances) if (panel.rendered) panel.render();
  }
  /** The one entry point: the settings menu, the other windows and the module API all reuse the open window. */
  static open() { return openSingleton(this); }
  static DEFAULT_OPTIONS = {
    id: "jdr-ninja-connections", classes: ["jdr-ninja"], tag: "div",
    window: { title: `${I18N}.menu.name`, icon: "fa-solid fa-link", resizable: true },
    position: { width: 600, height: "auto" },
    actions: {
      pair: ConnectionPanel.prototype._pair,
      cancel: ConnectionPanel.prototype._cancel,
      checkAccount: ConnectionPanel.prototype._checkAccount,
      saveAccount: ConnectionPanel.prototype._saveAccount,
      disconnectAccount: ConnectionPanel.prototype._disconnectAccount,
      checkAtlas: ConnectionPanel.prototype._checkAtlas,
      openAtlas: ConnectionPanel.prototype._openAtlas,
      openOverlay: ConnectionPanel.prototype._openOverlay,
      openStreamDeck: ConnectionPanel.prototype._openStreamDeck,
      openVariables: ConnectionPanel.prototype._openVariables,
      openMacroArguments: ConnectionPanel.prototype._openMacroArguments,
      openMonster: ConnectionPanel.prototype._openMonster,
      openNpc: ConnectionPanel.prototype._openNpc,
      checkCreatures: ConnectionPanel.prototype._checkCreatures,
    },
  };

  static PARTS = {
    // The content scrolls inside the window: its position survives the render that follows every action.
    body: { template: `modules/${MODULE_ID}/templates/connections.hbs`, scrollable: [".jn-scroll"] },
  };

  _connections = new Connections();
  /** The last answer about each connection, stamped with the credential it describes. */
  _results = { account: null, atlas: null, creatures: null };
  /** The message of the last failed pairing or pasted token, which leaves the saved credential as it was. */
  _errors = { account: "" };
  /** The pairing component: the code and link shown while the site waits for the approval, shared with the Atlas window. */
  _flow = new PairingFlow({ connections: this._connections, onChange: () => this.rendered ? this.render() : undefined });
  /** Automatic checks in flight. They never use `_operation`: the window stays usable while they run. */
  _checks = { account: null, atlas: null, creatures: null };
  _operation = null;
  _operationKind = null;
  _pairing = null;
  _opened = false;
  /** An automatic check ended before the first render completed: `_onRender` draws its answer once. */
  _drawOnRender = false;
  _unsubscribe = null;
  _unbindMenus = null;

  /** The account's own line: what it offers besides the primary « Connecter mon compte », and what goes into its « ⋮ » menu. */
  _accountContext(state, configured, origin) {
    const [disconnect] = state.actions.filter(action => action.name === "disconnectAccount");
    const rest = state.actions.filter(action => action !== disconnect);
    // Changing account and disconnecting are not the line's main action: they go into the menu, the disconnection quiet and confirmed.
    const change = state.state === "verified" ? rest.find(action => action.name === "pair") : null;
    const connect = state.state === "none" ? rest.find(action => action.name === "pair") : null;
    const items = [change && { action: change.name, label: change.label, icon: change.icon },
      disconnect && { action: disconnect.name, label: disconnect.label, icon: disconnect.icon, destructive: true }];
    return { ...state, origin, link: null, pairing: state.state === "pairing", connect, buttons: rest.filter(action => action !== change && action !== connect),
      intro: configured ? "" : text("connections.oneAccount"), menu: items.some(Boolean) ? menuContext(items) : null };
  }

  async _prepareContext(options) {
    // The first render starts the automatic checks before reading the state: the window opens on « Checking ».
    if (options?.isFirstRender) this._checkOnOpen();
    const busy = this._operation !== null, isGM = game.user?.isGM === true;
    const checking = kind => Boolean(this._checks[kind]) || this._operationKind === kind && !this._pairing;
    // « Ouvrir {name} »: the hint of the last control of a line, which names the window it opens.
    const hint = name => game.i18n.format(`${I18N}.connections.open`, { name });
    const open = (name, title, unavailable = false) => ({ name, label: hint(title), icon: OPEN_ICON, disabled: busy || unavailable });
    const accountConfig = this._connections.configuration("account");
    const account = this._accountContext(accountState({ configured: accountConfig.configured, result: this._result("account"),
      checking: checking("account"), pairing: this._pairing !== null, error: this._errors.account }), accountConfig.configured, accountConfig.origin);
    const features = [
      { id: "stream-deck", icon: "fa-table-cells", name: text("streamDeck.title"), summary: text("panel.summary.streamDeck"),
        input: "streamDeckEnabled", enabled: streamDeckBridge.enabled(), live: true,
        // Variables and compatible macros have no line of their own in Configure Settings: this menu is their way in, for a
        // player as for a GM, whether or not the local connection is switched on.
        openMenu: { label: hint(text("streamDeck.title")), icon: OPEN_ICON, disabled: busy,
          items: [{ action: "openStreamDeck", label: text("streamDeck.title"), icon: "fa-table-cells" },
            { action: "openVariables", label: text("streamDeck.openVariables"), icon: "fa-sliders" },
            { action: "openMacroArguments", label: text("streamDeck.openMacros"), icon: "fa-code" }] },
        ...streamDeckState(streamDeckBridge.status().state) },
      { id: "overlay", icon: "fa-tower-broadcast", name: text("overlay.title"), summary: text("panel.summary.overlay"),
        input: "overlayEnabled", enabled: overlayRelay.enabled(), open: open("openOverlay", text("overlay.title")),
        ...overlayState({ enabled: overlayRelay.enabled(), legacy: game.modules?.get(LEGACY_OVERLAY_ID)?.active === true,
          account: account.status, allowed: this._result("account")?.allowed === true }) },
    ];
    if (isGM) {
      const compatibility = compatibilityContext();
      const generators = creatureState({ compatibility, restriction: creatureClient.local(), access: creatureClient.access,
        result: this._result("creatures"), checking: checking("creatures") });
      // The generators open a two-entry menu, monsters and NPCs; it has nothing to open while the feature is off or has no account.
      features.push({ id: "creatures", icon: "fa-dragon", name: text("creatures.heading"), summary: text("panel.summary.creatures"),
        input: "creaturesEnabled", enabled: creatureClient.enabled(), compatibility: compatibility.code,
        openMenu: { label: hint(text("creatures.heading")), icon: OPEN_ICON, disabled: busy || ["disabled", "accountRequired"].includes(generators.state),
          items: [{ action: "openMonster", label: text("creatures.monsterShortcut"), icon: "fa-dragon" },
            { action: "openNpc", label: text("creatures.npcShortcut"), icon: "fa-masks-theater" }] },
        ...generators });
      const access = atlasAccess();
      // A world switched off is the « Disabled » state, not a blocked integration.
      const notice = access.ok || [STATUS.GM_REQUIRED, STATUS.INTEGRATION_DISABLED].includes(access.status) ? "" : localizeStatus(access.status);
      // Atlas follows the account: the row reads what the site says of the worlds the account owns and of the one chosen.
      let row = atlasState({ enabled: atlasEnabled(), notice, account: account.status, worldId: atlasWorldId(),
        result: this._result("atlas"), checking: checking("atlas") });
      // What waits in the sync window is information on the line: the state asks for action, the open button is the action.
      const todo = row.state === "active" ? Number(ConnectionPanel.atlasTodoCount()) || 0 : 0;
      if (todo > 0) {
        row = { ...row, state: "actionRequired", pill: pill("warning", text("panel.state.attention")),
          step: step("warning", todo === 1 ? game.i18n.localize(`${I18N}.connections.todoOne`) : game.i18n.format(`${I18N}.connections.todoCount`, { count: todo })) };
      }
      features.push({ id: "atlas", icon: "fa-globe", name: game.i18n.localize("JDRNINJA.atlas.app.title"),
        summary: row.label ? game.i18n.format(`${I18N}.panel.summary.atlasWorld`, { name: row.label }) : text("connections.atlasSummary"),
        input: "atlasEnabled", enabled: atlasEnabled(), open: open("openAtlas", game.i18n.localize("JDRNINJA.atlas.app.title")), ...row });
    }
    return { busy, isGM, pairing: this._flow.context(), deviceName: this._deviceName(), manageUrl: this._manageUrl(), account, features };
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    ConnectionPanel._instances.add(this);
    // The « ⋮ » and opening menus: the window's root keeps its listeners across renders, so they are undone before they are set again.
    this._unbindMenus?.();
    this._unbindMenus = this.element ? bindMenus(this.element) : null;
    this.element.querySelector('[name="atlasEnabled"]')?.addEventListener("change", event => this._toggleAtlas(event));
    this.element.querySelector('[name="overlayEnabled"]')?.addEventListener("change", event => this._toggleOverlay(event));
    this.element.querySelector('[name="streamDeckEnabled"]')?.addEventListener("change", event => this._toggleStreamDeck(event));
    this.element.querySelector('[name="creaturesEnabled"]')?.addEventListener("change", event => this._toggleCreatures(event));
    // The Stream Deck bridge connects after its switch is set: the pill follows it without a new render.
    this._unsubscribe ??= streamDeckBridge.subscribe(status => {
      if (this.rendered) paintStreamDeckPill(this.element?.querySelector("[data-stream-deck-status]"), status.state);
    });
    // An answer that came in before this first render finished (an immediate failure offline) is drawn now, once.
    if (this._drawOnRender) {
      this._drawOnRender = false;
      queueMicrotask(() => { if (this.rendered) void this.render(); });
    }
  }

  /** A redraw keeps what is being typed; an explicit operation, which has read its fields, starts from the saved state. */
  _replaceHTML(result, content, options) {
    const typed = options?.resetFields ? [] : [...content.querySelectorAll('input[name]:not([type="checkbox"])')]
      .filter(input => input.value !== input.defaultValue).map(input => [input.name, input.value]);
    super._replaceHTML?.(result, content, options);
    for (const [name, value] of typed) {
      const input = content.querySelector(`input[name="${name}"]`);
      if (input) input.value = value;
    }
  }

  async _toggleAtlas(event) {
    if (game.user?.isGM !== true || this._operation) return;
    const checkbox = event.currentTarget, enabled = checkbox.checked;
    checkbox.disabled = true;
    try {
      await game.settings.set(MODULE_ID, SETTINGS.atlasEnabled, enabled);
      // The account's worlds are checked as the switch turns on, as they are when the window opens.
      if (enabled && this._connections.configuration("atlas").configured && !this._result("atlas")) this._autoCheck("atlas");
    } catch { ui.notifications.error(text("error.saveFailed")); }
    finally { if (this.rendered) await this.render(); }
  }

  _openAtlas() { return AtlasSyncApp.open(); }
  _openOverlay() { return OverlayPanel.open(); }
  _openStreamDeck() { return StreamDeckPanel.open(); }
  _openVariables() { return VariablePanel.open(); }
  _openMacroArguments() { return MacroArgumentsPanel.open(); }
  _openMonster() { return MonsterGeneratorPanel.open(); }
  _openNpc() { return NpcGeneratorPanel.open(); }
  async _toggleCreatures(event) {
    if (game.user?.isGM !== true || this._operation) return;
    const checkbox = event.currentTarget, enabled = checkbox.checked;
    checkbox.disabled = true;
    try {
      await game.settings.set(MODULE_ID, SETTINGS.creaturesEnabled, enabled);
      if (enabled) this._checkCreatureAccess();
    } catch { ui.notifications.error(text("error.saveFailed")); }
    finally { if (this.rendered) await this.render(); }
  }
  _checkCreatures() { return this._run("creatures", checkCreatureAccess); }
  async _toggleStreamDeck(event) {
    if (this._operation) return;
    event.currentTarget.disabled = true;
    try { await game.settings.set(MODULE_ID, SETTINGS.streamDeckEnabled, event.currentTarget.checked); }
    catch { ui.notifications.error(text("error.saveFailed")); }
    finally { if (this.rendered) await this.render(); }
  }
  async _toggleOverlay(event) {
    if (this._operation) return;
    const checkbox = event.currentTarget;
    checkbox.disabled = true;
    try { await game.settings.set(MODULE_ID, SETTINGS.overlayEnabled, checkbox.checked); }
    catch { ui.notifications.error(text("error.saveFailed")); }
    finally { if (this.rendered) await this.render(); }
  }

  _deviceName() { return defaultDeviceName(); }

  _field(name) { return String(this.element?.querySelector(`[name="${name}"]`)?.value ?? "").trim(); }

  /** What a result is valid for: the saved account address and token (Atlas has no other credential), or the creature client's credential revision. */
  _stamp(kind) {
    if (kind === "creatures") return creatureClient.revision;
    const settings = this._connections.settings;
    return JSON.stringify([settings.get(MODULE_ID, SETTINGS.accountOrigin), settings.get(MODULE_ID, SETTINGS.accountToken)]);
  }
  /** The last answer about a connection, only while it still describes the saved credential. */
  _result(kind) {
    const result = this._results[kind];
    return result && result.stamp === this._stamp(kind) ? result : null;
  }

  /** Once per opening: the saved connections and an unknown creature access are checked in the background. */
  _checkOnOpen() {
    if (this._opened) return;
    this._opened = true;
    if (this._connections.configuration("account").configured) this._autoCheck("account");
    if (game.user?.isGM === true && atlasEnabled() && this._connections.configuration("atlas").configured) this._autoCheck("atlas");
    this._checkCreatureAccess();
  }
  /** Creature access is checked when nothing restricts it locally and neither the Actors directory nor this window knows it. */
  _checkCreatureAccess() {
    if (!creatureClient.local() && !creatureClient.access && !this._result("creatures")) this._autoCheck("creatures");
  }
  /**
   * A background check: no busy footer, the controls stay usable and only its own pill shows « Checking ». A failure is
   * never retried automatically, and an answer for a credential that changed meanwhile is dropped.
   */
  _autoCheck(kind) {
    if (this._checks[kind] || this._operationKind === kind) return;
    const controller = new AbortController(), stamp = this._stamp(kind);
    this._checks[kind] = controller;
    const check = kind === "creatures" ? checkCreatureAccess(controller.signal) : this._connections.check(kind, { signal: controller.signal });
    void check.then(result => {
      if (result && !controller.signal.aborted && stamp === this._stamp(kind)) this._results[kind] = { ...result, stamp };
    }).catch(() => {}).finally(() => {
      if (this._checks[kind] !== controller) return;
      this._checks[kind] = null;
      if (this.rendered) void this.render(); else this._drawOnRender = true;
    });
  }
  _stopCheck(kind) {
    this._checks[kind]?.abort();
    this._checks[kind] = null;
  }

  /**
   * One explicit operation at a time, with the busy footer. It replaces the automatic check of the same connection.
   * A pairing or a pasted token (`attempt`) that fails leaves the saved credential and its state as they were.
   */
  async _run(kind, action, { attempt = false, pairing = null } = {}) {
    if (this._operation) return;
    const controller = new AbortController();
    this._stopCheck(kind);
    Object.assign(this, { _operation: controller, _operationKind: kind, _pairing: pairing });
    if (kind in this._errors) this._errors[kind] = "";
    try {
      await this.render({ resetFields: true });
      if (controller.signal.aborted) return;
      const result = await action(controller.signal);
      if (!controller.signal.aborted && result) this._settle(kind, result, attempt);
    } catch {
      if (!controller.signal.aborted) this._settle(kind, { ok: false, reason: "saveFailed" }, attempt);
    } finally {
      Object.assign(this, { _operation: null, _operationKind: null, _pairing: null });
      if (this.rendered) await this.render({ resetFields: true });
    }
  }
  _settle(kind, result, attempt) {
    if (attempt && !result.ok) {
      if (result.reason !== "cancelled") this._errors[kind] = text(`error.${result.reason}`);
      return;
    }
    this._results[kind] = { ...result, stamp: this._stamp(kind) };
    // A newly connected account has its creature access and its Atlas worlds checked at once; a check of the previous credential is obsolete.
    if (kind === "account" && result.ok) {
      if (attempt) { this._stopCheck("creatures"); this._stopCheck("atlas"); }
      this._checkCreatureAccess();
      if (game.user?.isGM === true && atlasEnabled()) this._autoCheck("atlas");
    }
  }

  /** One approval grants every feature: the pairing asks for no capability. The component shows the code and the link. */
  _pair() {
    const origin = this._field("accountOrigin");
    const deviceName = this._field("deviceName") || this._deviceName();
    return this._run("account", signal => this._flow.run({ origin, deviceName, signal }), { attempt: true, pairing: true });
  }

  _cancel() { this._operation?.abort(); }
  _checkAccount() { return this._run("account", (signal) => this._connections.check("account", { signal })); }
  _checkAtlas() { return this._run("atlas", (signal) => this._connections.check("atlas", { signal })); }

  /**
   * The token is saved with the site address of the window. The address is never saved alone: `Connections.connect`
   * saves it with the token being connected, and refuses an edited address without a newly pasted token (`originChanged`).
   */
  _saveAccount() {
    const origin = this._field("accountOrigin");
    const token = this._field("accountToken");
    return this._run("account", signal => this._connections.connect({ origin, token, signal }), { attempt: true });
  }

  async _disconnectAccount() {
    if (await this._confirmDisconnect()) return this._run("account", () => this._connections.disconnect());
  }
  /** Disconnecting only forgets the token here: the confirmation says so and links to the page that revokes it. */
  async _confirmDisconnect() {
    if (this._operation) return false;
    const escape = foundry.utils.escapeHTML, url = this._manageUrl();
    const link = url ? `<p><a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${escape(text("account.manage"))}</a></p>` : "";
    const answer = await foundry.applications.api.DialogV2.confirm({ modal: true, classes: ["jdr-ninja"],
      window: { title: text("account.disconnectTitle"), icon: "fa-solid fa-link-slash" },
      content: `<p>${escape(text("account.disconnectHint"))}</p>${link}`,
      yes: { label: text("button.disconnect"), icon: "fa-solid fa-link-slash", class: "jn-danger" },
      no: { label: text("button.cancel"), icon: "fa-solid fa-ban" } });
    return answer === true;
  }

  /** The management page on the saved site, or nothing when the saved address is not a valid origin. */
  _manageUrl() {
    try { return `${normalizeOrigin(this._connections.configuration().origin)}${MANAGE_PATH}`; }
    catch { return ""; }
  }

  async close(options) {
    this._operation?.abort();
    this._flow.cancel();
    for (const kind of Object.keys(this._checks)) this._stopCheck(kind);
    this._unsubscribe?.(); this._unsubscribe = null;
    this._unbindMenus?.(); this._unbindMenus = null;
    this._drawOnRender = false;
    ConnectionPanel._instances.delete(this);
    releaseSingleton(this);
    return super.close(options);
  }
}
