// The all-in-one Atlas sync window (mocks S1 to S11): the account paired in place, Atlas switched on in place, the world,
// the first import, « À traiter », « Personnages », « Articles », « File d'attente » and « Options ». The window renders
// what the sync engine answers (`window/engine.js` gives it; tests replace it) and writes nothing on its own except the
// world's settings it owns. The bulk import goes on with the window closed: the engine follows the job, the window shows it.

import { MODULE_ID, SETTINGS as ROOT_SETTINGS, DEFAULT_ORIGIN, NEW_ARTICLE_ACCESS } from "../constants.js";
import { SETTINGS, STATUS, SYNC_STATUS, LOOKUP_BATCH, LEGACY_MODULE_ID, localizeStatus, isSyncableActor } from "./constants.js";
import { defaultFilters, FOLDER, SCOPE, rowVisible, targetFromLookup } from "./row-filter.js";
import { AtlasApi, atlasWorldId } from "./api.js";
import { atlasEnabled, connectionStamp, canContinue } from "./availability.js";
import { getLink, setLink, clearLink } from "./flags.js";
import { pushActor, createActor, resultMessage, portraitMessage } from "./sync.js";
import { systemGuard, guardMessage } from "./system-guard.js";
import { createTransport } from "./sync/transport.js";
import { characterPushOptions, routineCharacterPlan, isManagedOnSite } from "./sync/characters.js";
import { ACTION, ACCESS, JOB_STATE, RESULT } from "./sync/constants.js";
import { cursorExpiredKey } from "./sync/keys.js";
import { sheetWatch } from "./sheet-watch.js";
import { waitFor } from "../auth/http.js";
import { Connections } from "../auth/connections.js";
import { PairingFlow, PAIRING_TEMPLATE } from "../ui/pairing.js";
import { MENU_TEMPLATE, bindMenus } from "../ui/menu.js";
import { PROGRESS_ICON, subscriptionsUrl } from "../ui/states.js";
import { releaseSingleton } from "../ui/window.js";
import { atlasEngine } from "./window/engine.js";
import { SECTIONS, ARTICLE_PAGE, effectiveRows, planOf, todoModel, articlesModel, importModel, duplicateChoices, jobModel,
  jobIsActive, jobIsStopped, queueModel, optionsModel } from "./window/model.js";
import { rosterModels, charactersModel, rosterTargets, sheetRows } from "./window/characters.js";
import { pillOf, tr, trf, escapeHtml, momentText, searchKey } from "./window/text.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TEMPLATE_DIR = `modules/${MODULE_ID}/templates/atlas-sync`;
const PARTS = ["stages", "todo", "todo-row", "characters", "articles", "queue", "options"].map(name => `${TEMPLATE_DIR}/${name}.hbs`);

/** An hour: what the site makes a GM wait between two « Tout revérifier ». */
const RECHECK_WAIT_MS = 60 * 60 * 1000;
const RECONNECT_STATUSES = new Set([STATUS.INVALID_TOKEN, STATUS.WRONG_DEVICE_KIND]);
const emptySummary = () => ({ received: 0, sent: 0, refused: 0, unchanged: 0, conflicts: 0, total: 0 });

/**
 * A confirmation in Foundry's own dialog, never the browser's. `yes` and `no` are labels; Foundry's own words when omitted.
 * `name` is what the confirmation is about (the journal or the character), said in bold above the sentence.
 */
async function ask({ title, text, name = "", yes, no, icon = "fa-solid fa-triangle-exclamation" }) {
  const answer = await foundry.applications.api.DialogV2.confirm({ modal: true, classes: ["jdr-ninja"], rejectClose: false,
    window: { title, icon }, content: `${name ? `<p><strong>${escapeHtml(name)}</strong></p>` : ""}<p>${escapeHtml(text)}</p>`,
    ...(yes ? { yes: { label: yes } } : {}), ...(no ? { no: { label: no } } : {}) });
  return answer === true;
}

export class AtlasSyncApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static instance = null;
  static DEFAULT_OPTIONS = {
    id: "jdr-ninja-atlas-sync", classes: ["jdr-ninja", "jdr-ninja-atlas"], tag: "div",
    window: { title: "JDRNINJA.sync.title", icon: "fa-solid fa-globe", resizable: true },
    position: { width: 1040, height: 700 },
    actions: {
      pair: AtlasSyncApp.prototype._pair, cancelPairing: AtlasSyncApp.prototype._cancelPairing,
      enable: AtlasSyncApp.prototype._enable, retryLoad: AtlasSyncApp.prototype.load, refresh: AtlasSyncApp.prototype._refresh,
      section: AtlasSyncApp.prototype._section,
      importWorld: AtlasSyncApp.prototype._importWorld, importOptions: AtlasSyncApp.prototype._importOptions,
      cancelJob: AtlasSyncApp.prototype._cancelJob, retryJob: AtlasSyncApp.prototype._retryJob,
      syncTodo: AtlasSyncApp.prototype._syncTodo, cancelSync: AtlasSyncApp.prototype._cancelSync,
      openJournal: AtlasSyncApp.prototype._openJournal, openArticle: AtlasSyncApp.prototype._openArticle,
      excludeRow: AtlasSyncApp.prototype._excludeRow, includeRow: AtlasSyncApp.prototype._includeRow, unlinkRow: AtlasSyncApp.prototype._unlinkRow,
      moreArticles: AtlasSyncApp.prototype._moreArticles, moreTodo: AtlasSyncApp.prototype._moreTodo, queueDetail: AtlasSyncApp.prototype._queueDetail,
      recheckAll: AtlasSyncApp.prototype._recheckAll, copyReport: AtlasSyncApp.prototype._copyReport,
      sync: AtlasSyncApp.prototype._sendCharacter, unlink: AtlasSyncApp.prototype._unlinkCharacter,
      create: AtlasSyncApp.prototype._createCharacter, link: AtlasSyncApp.prototype._linkCharacter,
      openCharacter: AtlasSyncApp.prototype._openCharacter, syncAll: AtlasSyncApp.prototype._syncAll,
      playSheetRemarks: AtlasSyncApp.prototype._playSheetRemarks,
    },
  };
  static PARTS = { body: { template: `modules/${MODULE_ID}/templates/atlas-sync.hbs`, templates: [PAIRING_TEMPLATE, MENU_TEMPLATE, ...PARTS],
    scrollable: [".jn-scroll"] } };

  /** What the window knows about the connection: which screen it is on and what the site last said. */
  _s = { stage: "loading", ctx: null, blocked: null, connectReason: "first", accountName: "", section: "todo", summary: null,
    importOptions: false, campaigns: [], campaignError: "", notice: null, articlesLoaded: false, jobWasActive: false,
    /** What stands in front of « À traiter » and « Articles » only: "import" (the first import is not done), "job" (a bulk job runs or stopped), or null. */
    gate: null };
  _flow = new PairingFlow({ onChange: () => this._redraw() });
  _loadToken = 0;
  _loadController = null;
  _busy = false;
  /** A load is reading: what the engine says meanwhile is its own doing (the plan it is reading), not a reason to read again. */
  _loading = false;
  _closed = false;
  _enabling = false;
  _place = null;
  /** The characters' view filters (today's window), the filters of the two article lists, and the paging of « Articles ». */
  _filters = defaultFilters();
  _todoFilters = { query: "", state: "" };
  _articleFilters = { query: "", state: "", type: "" };
  _articleLimit = ARTICLE_PAGE;
  _todoLimit = ARTICLE_PAGE;
  /** « À traiter »: the GM's edits per row (tick, action), the shared state of the new articles, the results of the last send. */
  _edits = new Map();
  _batchAccess = "";
  _results = new Map();
  _run = null;
  _runNote = null;
  _dupChoices = new Map();
  /** Characters: the lookup of the linked ones, the messages under a row, a send in progress and the footer's line. */
  _lookup = { targets: new Map(), lookupReady: false };
  _syncErrors = new Map();
  _syncLevels = new Map();
  /** The characters whose play sheet remarks are open under their row. */
  _openRemarks = new Set();
  _roster = null;
  _rosterNote = null;
  _transport = null;
  _selected = { kind: "", id: "" };
  _pendingFocus = null;
  _focusMemo = null;
  _openDetail = "";
  _cooldownUntil = 0;
  _copied = false;
  _copiedTimer = null;
  _unsubscribe = null;
  _unwatch = null;
  _unbindMenus = null;
  _scheduled = false;
  _listening = null;
  /** A job ended while a character send was running: the window reloads when the send is over, not before. */
  _reloadPending = false;

  // ── opening ────────────────────────────────────────────────────────────────

  /**
   * The one window. `place` goes somewhere in it: `{ section, journalId?, actorId?, entryId? }`. With a journal or an
   * article it shows that row of « À traiter » (or « Articles »); with an actor, that character's row. Only a GM opens it;
   * the window itself says what blocks it (no account, Atlas off, no plan), so it opens in those states too.
   */
  static open(place = {}) {
    if (game.user?.isGM !== true) { ui.notifications.warn(localizeStatus(STATUS.GM_REQUIRED)); return null; }
    const app = this.instance ??= new this();
    app._place = place && Object.keys(place).length ? { ...place } : null;
    if (app.rendered && !app._closed) {
      if (app.minimized) void app.maximize();
      app.bringToFront();
      if (app._place) void app._applyPlace();
      return app;
    }
    app._closed = false;
    Promise.resolve(app.render({ force: true })).then(() => app.load())
      .catch(() => ui.notifications.warn(localizeStatus("UNKNOWN")));
    return app;
  }

  /** True while the window is open: the engine says nothing in a notification then. */
  static isOpen() { return Boolean(this.instance?.rendered) && !this.instance._closed; }

  get selectedCampaignId() { return game.settings.get(MODULE_ID, SETTINGS.campaignId) ?? ""; }
  get _engine() { return atlasEngine(); }

  /** The quick lane's pace for the characters' requests: one transport per window, so the pace carries from one send to the next. */
  _settle(signal) {
    this._transport ??= createTransport({ sleep: waitFor, api: AtlasApi });
    return send => this._transport.call(send, { signal });
  }

  // ── loading ────────────────────────────────────────────────────────────────

  /**
   * Reads where the connection stands and picks the screen: no account (S1), Atlas off (S2), the world (S3), the first
   * import or a running job (S3, S4), what the site refuses (S11), or the lists. `soft` keeps the screen while it reads.
   */
  async load(_event, _target, { soft = false } = {}) {
    if (this._closed) return;
    this._loadController?.abort();
    const controller = this._loadController = new AbortController();
    const token = ++this._loadToken;
    const current = () => token === this._loadToken && !this._closed;
    // This load reads the fresh state: a reload asked before it is answered by it.
    this._reloadPending = false;
    if (!soft || this._s.stage === "loading") this._s.stage = "loading";
    this._busy = true;
    this._loading = true;
    await this._redraw();
    try {
      const patch = await this._resolve(controller.signal);
      if (!current() || !patch) return;
      Object.assign(this._s, { notice: null, ...patch });
      this._subscribe();
    } catch (error) {
      if (!current()) return;
      if (error?.name !== "AbortError") Object.assign(this._s, { stage: "blocked", blocked: { kind: "error", status: STATUS.VALIDATION_FAILED, message: localizeStatus(STATUS.VALIDATION_FAILED) } });
    } finally {
      if (current()) { this._busy = false; this._loading = false; await this._redraw(); }
    }
    if (current() && this._s.stage === "main") {
      await this._applyPlace();
      // A reload that lands on « Articles » (the job it was waiting behind has ended) reads the whole list now.
      if (current() && !this._s.gate && this._s.section === "articles" && !this._s.articlesLoaded) await this._loadArticles();
    }
    // A job that ended while this load was reading asked for another one (it reads the end, so it cannot ask again).
    if (current()) this._flushReload();
  }

  async _resolve(signal) {
    const guard = systemGuard();
    if (!guard.ok) return { stage: "blocked", blocked: { kind: "unavailable", message: guardMessage(guard) } };
    if (game.modules?.get(LEGACY_MODULE_ID)?.active) {
      return { stage: "blocked", blocked: { kind: "unavailable", message: localizeStatus(STATUS.LEGACY_MODULE_ACTIVE) } };
    }
    if (!AtlasApi.hasAccount()) return { stage: "connect", connectReason: this._s.connectReason === "reconnect" ? "reconnect" : "first" };
    if (!atlasEnabled()) return { stage: "enable", accountName: await this._accountName(signal) };

    const engine = this._engine;
    const context = await engine.context({ signal });
    if (signal.aborted) return null;
    if (!context.ok) {
      if (RECONNECT_STATUSES.has(context.status)) return { stage: "connect", connectReason: "reconnect" };
      if (context.status === STATUS.INTEGRATION_DISABLED) return { stage: "enable" };
      return { stage: "blocked", ctx: null, blocked: { kind: "error", status: context.status, message: localizeStatus(context.status) } };
    }
    let world = context.world;
    const patch = { ctx: context };
    if (context.status === "noWorld") return { ...patch, stage: "world", summary: null };
    if (context.status === "notOwner") return { ...patch, stage: "blocked", blocked: { kind: "notOwner" } };
    if (context.status === "subscription") return { ...patch, stage: "blocked", blocked: { kind: "subscription" } };
    if (!atlasWorldId()) {
      // One world: it is preselected. Several: the GM picks (the header's picker, with no import before).
      if (context.worlds.length !== 1) return { ...patch, stage: "world", summary: null };
      const chosen = await engine.chooseWorld(context.worlds[0].id);
      // A job still pending (saved with the world, not followed yet) keeps the world it was asked for: said, never reported as chosen.
      if (!chosen?.ok) return { ...patch, stage: "blocked", blocked: { kind: "error", status: chosen?.status, message: localizeStatus(chosen?.status) } };
      world = context.worlds[0];
      patch.ctx = { ...context, world };
    }
    return { ...patch, ...(await this._resolveWorld(signal)) };
  }

  /** The chosen world: the window is on its lists; a job in progress or the first import stands in front of two of them only (the gate). */
  async _resolveWorld(signal) {
    const engine = this._engine;
    if (String(game.settings.get(MODULE_ID, SETTINGS.liveJobId) ?? "").trim() && !engine.jobView()) engine.follow?.();
    const job = engine.jobView();
    if (jobIsActive(job) || jobIsStopped(job)) { this._s.jobWasActive = jobIsActive(job); return this._enterMain({ gate: "job", summary: null, articlesLoaded: false }, signal); }
    const plan = await engine.refresh({ signal });
    if (signal.aborted) return null;
    if (!plan.ok && !plan.needsBulk) {
      if (RECONNECT_STATUSES.has(plan.status)) return { stage: "connect", connectReason: "reconnect" };
      return { stage: "blocked", blocked: { kind: "error", status: plan.status, message: localizeStatus(plan.status) } };
    }
    if (plan.mode === "firstImport") return this._enterMain({ gate: "import", summary: plan.firstImport, importOptions: false, articlesLoaded: false }, signal);
    return this._enterMain({ gate: null, summary: null, articlesLoaded: false, notice: plan.needsBulk ? { level: "warning", text: game.i18n.localize(cursorExpiredKey()) } : null }, signal);
  }

  /** The lists' state, whatever the gate: the campaigns and the linked characters are read, as the characters do not wait for the articles. */
  async _enterMain(patch, signal) {
    await this._loadCampaigns(signal);
    // The sheets of the linked characters are read once per load (then one at a time, when a document of the actor changes).
    sheetWatch().recompute();
    return { stage: "main", ...patch, campaigns: this._s.campaigns, campaignError: this._s.campaignError };
  }

  /** The account's name for the header while Atlas is off (the one request the account answers without Atlas). */
  async _accountName(signal) {
    try {
      const check = await new Connections().check("account", { signal });
      return check.ok ? String(check.label ?? "") : "";
    } catch { return ""; }
  }

  /** The campaigns of the world and the Atlas characters the actors are linked to (LOOKUP_BATCH ids per request). */
  async _loadCampaigns(signal) {
    const campaigns = await AtlasApi.campaigns({ signal });
    this._s.campaigns = campaigns.ok && Array.isArray(campaigns.body.items) ? campaigns.body.items : [];
    this._s.campaignError = campaigns.ok ? "" : campaigns.status;
    if (signal?.aborted) return;
    await this._loadTargets(signal);
  }

  async _loadTargets(signal) {
    const ids = [...new Set(game.actors.filter(actor => isSyncableActor(actor))
      .map(actor => getLink(actor)?.atlasCharacterId).filter(id => typeof id === "string" && id.trim()))];
    const targets = new Map();
    for (let start = 0; start < ids.length; start += LOOKUP_BATCH) {
      const result = await AtlasApi.lookup(ids.slice(start, start + LOOKUP_BATCH));
      if (signal?.aborted || this._closed) return;
      if (!result.ok || !Array.isArray(result.body?.items)) { this._lookup = { targets: new Map(), lookupReady: false }; return; }
      for (const item of result.body.items) {
        const target = targetFromLookup(item);
        if (target) targets.set(target.id, target);
      }
    }
    this._lookup = { targets, lookupReady: true };
    // A character managed on the site is never listed as « Fiche modifiée ».
    sheetWatch().setManaged([...targets.values()].filter(target => isManagedOnSite(target)).map(target => target.id));
  }

  /** The engine changed (a job moved, a plan was read): the screen follows. */
  _onEngine() {
    if (this._closed) return;
    const job = this._engine.jobView();
    const wasJob = this._s.stage === "main" && this._s.gate === "job";
    if (wasJob && (!job || job.state === JOB_STATE.done)) {
      // The characters never wait for a job: a send (or a load) in progress keeps its window and its result, the reload comes after it.
      if (this._sending() || this._loading) this._reloadPending = true; else void this.load(null, null, { soft: true });
      return;
    }
    if (this._s.stage === "main" && (jobIsActive(job) || jobIsStopped(job))) this._s.gate = "job";
    this._schedule();
  }

  /** A character send or a « À traiter » run is in progress. */
  _sending() { return this._busy || this._run !== null || this._roster !== null; }

  /** After a send: the reload a job's end asked for, now that nothing is in progress. */
  _flushReload() {
    if (!this._reloadPending || this._closed || this._sending() || this._loading) return;
    this._reloadPending = false;
    void this.load(null, null, { soft: true });
  }

  _subscribe() {
    this._unsubscribe ??= this._engine.subscribe(() => this._onEngine());
    this._unwatch ??= sheetWatch().subscribe(() => this._schedule());
  }

  // ── rendering ──────────────────────────────────────────────────────────────

  _schedule() {
    if (this._scheduled || this._closed) return;
    this._scheduled = true;
    queueMicrotask(() => { this._scheduled = false; void this._redraw(); });
  }

  async _redraw() {
    if (this._closed || !this.rendered) return;
    await this.render();
  }

  _getHeaderControls() {
    if (this._s.stage !== "main") return [];
    // « Tout revérifier » is not offered before the first import (its duplicates check) nor while a job runs.
    return [...(this._s.gate ? [] : [{ icon: "fa-solid fa-rotate", label: tr("sync.options.recheck"), action: "recheckAll", visible: true }]),
      { icon: "fa-solid fa-clipboard", label: tr("sync.options.copyReport"), action: "copyReport", visible: true }];
  }

  _atlasUrl(row) {
    const slug = row.site?.slug, world = this._s.ctx?.world?.slug;
    if (!slug || !world) return null;
    try { return `${new URL(game.settings.get(MODULE_ID, ROOT_SETTINGS.accountOrigin) || DEFAULT_ORIGIN).origin}/atlas/monde/${encodeURIComponent(world)}/${encodeURIComponent(slug)}`; }
    catch { return null; }
  }

  /** The state of the header: its pill, then what the stage adds (the account, the world, the campaign, the last sync). */
  _barModel() {
    const s = this._s, ctx = s.ctx, engine = this._engine, stage = s.stage;
    if (stage === "connect") return null;
    const account = ctx?.account?.displayName || s.accountName;
    const worlds = (ctx?.worlds ?? []).map(world => ({ id: world.id, label: trf("sync.header.world", { name: world.title }), selected: world.id === atlasWorldId() }));
    const bar = { pill: null, account: account ? trf("sync.header.account", { name: account }) : "", worlds: null, campaign: null, lastSync: "", refresh: false, worldName: "" };
    const worldName = ctx?.world?.title ?? "";
    if (stage === "loading") bar.pill = pillOf("info", tr("panel.state.checking"), PROGRESS_ICON);
    else if (stage === "enable") bar.pill = pillOf("neutral", tr("panel.state.disabled"));
    else if (stage === "blocked") {
      const kind = s.blocked?.kind;
      bar.pill = kind === "subscription" ? pillOf("warning", tr("panel.state.subscriptionRequired"))
        : kind === "notOwner" ? pillOf("warning", tr("panel.state.attention"))
        : kind === "unavailable" ? pillOf("neutral", tr("panel.state.unavailable")) : pillOf("error", tr("panel.state.error"));
      if (kind === "unavailable") bar.account = "";
      if (ctx && ["subscription", "notOwner"].includes(kind) && worlds.length) bar.worlds = { options: worlds, placeholder: "" };
    } else {
      bar.pill = stage === "main" && s.gate === "job"
        ? (jobIsStopped(engine.jobView()) ? pillOf("error", tr("panel.state.error")) : pillOf("info", tr("sync.job.pill")))
        : pillOf("success", tr("panel.state.active"));
      bar.worlds = { options: worlds, placeholder: atlasWorldId() ? "" : tr("sync.header.pickWorld") };
      // A job belongs to its world: the picker gives way to the world's name while it runs or is stopped.
      if (stage === "main" && engine.jobPending()) { bar.worlds = null; bar.worldName = worldName ? trf("sync.header.world", { name: worldName }) : ""; }
      if (stage === "main") {
        bar.refresh = true;
        const date = momentText(engine.header().lastSyncAtUtc);
        bar.lastSync = date ? trf("sync.header.lastSync", { date }) : "";
        if (["todo", "characters"].includes(s.section)) {
          bar.campaign = { options: s.campaigns.map(c => ({ id: c.id, label: trf("sync.header.campaign", { name: c.name }), selected: c.id === this.selectedCampaignId })),
            placeholder: tr("atlas.app.pickCampaign"), none: !this.selectedCampaignId };
        }
      }
    }
    return bar;
  }

  async _prepareContext() {
    const s = this._s, engine = this._engine, stage = s.stage;
    this._captureFocus();
    const ctx = { stage, busy: this._busy || this._run !== null || this._roster !== null, is: Object.fromEntries(["loading", "connect", "enable", "blocked", "world", "main"].map(name => [name, stage === name])),
      section: s.section, bar: this._barModel(), notice: s.notice, footer: null, gate: null };
    ctx.is.import = false; ctx.is.job = false;
    if (stage === "connect") {
      const flow = this._flow;
      ctx.connect = { heading: tr(s.connectReason === "reconnect" ? "sync.connect.reconnect" : "sync.connect.heading"), pairing: flow.context({ instruction: "sync.connect.instruction", grants: true }),
        grants: tr("sync.connect.grants"), idle: !flow.active && !flow.challenge, showPairing: Boolean(flow.challenge || flow.error), button: tr("account.connect"), cancel: tr("button.cancel") };
    } else if (stage === "enable") {
      ctx.enable = { heading: tr("sync.enable.heading"), text: tr("sync.enable.text"), button: tr("sync.enable.button") };
    } else if (stage === "blocked") {
      ctx.blocked = this._blockedModel();
    } else if (stage === "world") {
      const worlds = s.ctx?.worlds ?? [];
      ctx.world = { empty: worlds.length === 0, text: worlds.length === 0 ? tr("sync.noWorld") : tr("sync.header.pickWorld"), link: tr("sync.noWorldLink"), href: this._siteUrl("/atlas/atelier") };
    } else if (stage === "main") {
      Object.assign(ctx, this._mainContext());
      ctx.is.import = ctx.panel === "import"; ctx.is.job = ctx.panel === "job";
    }
    return ctx;
  }

  _siteUrl(path) {
    try { return `${new URL(game.settings.get(MODULE_ID, ROOT_SETTINGS.accountOrigin) || DEFAULT_ORIGIN).origin}${path}`; } catch { return DEFAULT_ORIGIN; }
  }

  /** S11: one sentence per cause, the same layout. */
  _blockedModel() {
    const { blocked } = this._s;
    if (blocked?.kind === "subscription") return { heading: tr("sync.blocked.subscription"), text: tr("sync.blocked.kept"), link: { href: subscriptionsUrl("atlas"), label: tr("creatures.subscription") } };
    if (blocked?.kind === "notOwner") return { heading: tr("sync.blocked.notOwner"), text: "" };
    if (blocked?.kind === "unavailable") return { heading: blocked.message, text: "" };
    return { heading: blocked?.message ?? localizeStatus("UNKNOWN"), text: "", retry: tr("button.retry") };
  }

  _importContext() {
    const summary = this._s.summary;
    if (this._s.importOptions) return { options: true, preImport: true, back: trf("sync.first.heading", { name: summary.worldTitle }), ...this._optionsContext() };
    return { options: false, ...importModel(summary, { choices: this._dupChoices }) };
  }

  _importFooter() {
    return { note: tr("sync.first.nothingSent"), primary: { action: "importWorld", label: tr("sync.first.button"), disabled: this._busy } };
  }

  _optionsContext() {
    const engine = this._engine;
    const exclusions = { types: [], ...(game.settings.get(MODULE_ID, SETTINGS.exclusions) ?? {}) };
    const opt = optionsModel({ exclusions, newAccess: game.settings.get(MODULE_ID, SETTINGS.newArticleAccess) || ACCESS.draft,
      includeSecrets: game.settings.get(MODULE_ID, SETTINGS.includeSecrets) === true,
      claimable: game.settings.get(MODULE_ID, SETTINGS.markCreatedAsClaimable) === true,
      recheckMinutes: this._recheckMinutes(engine), copied: this._copied });
    // The secrets box is locked while a job runs or is stopped: the package it applies was asked with the saved value.
    return { opt: { ...opt, locked: this._engine.jobPending() } };
  }

  /** How long « Tout revérifier » must still wait, from the site's last answer and the last import this world remembers. */
  _recheckMinutes(engine) {
    const last = (engine.queueView?.().history ?? []).find(entry => entry.kind === "import" || entry.kind === "recheck");
    const until = Math.max(this._cooldownUntil, last ? Date.parse(last.atUtc) + RECHECK_WAIT_MS : 0);
    const left = until - Date.now();
    return Number.isFinite(left) && left > 0 ? Math.ceil(left / 60000) : 0;
  }

  /** The characters whose sheet changed, as rows of « À traiter »: read from the watch's answer, never from the sheets themselves. */
  _sheetRows() {
    const ids = new Set(sheetWatch().ids());
    if (!ids.size) return [];
    return sheetRows({ models: rosterModels({ actors: game.actors, lookup: this._lookup, selectedCampaignId: this.selectedCampaignId }),
      changedIds: ids, lookupReady: this._lookup.lookupReady });
  }

  /** The engine's plan with the character rows of « Fiche modifiée » after its article rows (and counted in « À traiter »). */
  _todoView() {
    const view = this._engine.view(), sheets = this._sheetRows();
    if (!sheets.length) return view;
    return { ...view, rows: [...view.rows, ...sheets], counts: { ...view.counts, todo: view.counts.todo + sheets.length } };
  }

  /** The first import's screen or the job's, in place of the list, in « À traiter » and « Articles » (never in the other sections). */
  _gateContext(out) {
    const s = this._s, engine = this._engine;
    if (s.gate === "import") {
      out.panel = "import";
      out.import = this._importContext();
      out.footer = this._importFooter();
    } else {
      out.panel = "job";
      out.job = jobModel(engine.jobView() ?? { state: JOB_STATE.queued }, { worldName: s.ctx?.world?.title ?? "" });
      out.footer = { note: "", primary: null, cancel: out.job.failed ? null : { action: "cancelJob", label: out.job.cancel }, retry: out.job.failed ? { action: "retryJob", label: out.job.retry } : null };
    }
    out.gate = s.gate;
  }

  _mainContext() {
    const s = this._s, engine = this._engine, view = this._todoView();
    const gated = Boolean(s.gate) && ["todo", "articles"].includes(s.section);
    const rail = SECTIONS.map(section => ({ section, current: section === s.section, label: tr(`sync.rail.${section}`),
      count: (section === "todo" || section === "articles") && s.gate ? "" : section === "todo" ? view.counts.todo : section === "characters" ? this._rosterCount() : section === "articles" ? view.counts.articles
        : section === "queue" ? (engine.queueView().live ? 1 : "") : "" }));
    const out = { rail, nothing: tr("sync.footer.actionsHint"), preImport: Boolean(s.gate) };
    const selectedId = this._selected.kind === "article" ? this._selected.id : "";
    if (gated) {
      this._gateContext(out);
    } else if (s.section === "todo") {
      const todo = todoModel({ view, edits: this._edits, batchAccess: this._batchAccess, results: this._results, selectedId,
        includeSecrets: game.settings.get(MODULE_ID, SETTINGS.includeSecrets) === true, atlasUrl: row => this._atlasUrl(row), running: Boolean(this._run),
        filters: this._todoFilters, limit: this._todoLimit });
      out.todo = { ...todo, query: this._todoFilters.query, run: this._run, note: this._runNote };
      out.footer = this._run
        ? { progress: trf("atlas.notify.batchProgress", { name: this._run.name || "", current: Math.min(this._run.done + 1, this._run.total), total: this._run.total }), cancel: { action: "cancelSync", label: tr("button.cancel") } }
        : { note: this._runNote?.text ?? todo.summaryText, primary: { action: "syncTodo", label: tr("sync.footer.button"), disabled: !todo.canSync } };
    } else if (s.section === "characters") {
      const models = rosterModels({ actors: game.actors, lookup: this._lookup, selectedCampaignId: this.selectedCampaignId });
      out.characters = charactersModel({ models, filters: this._filters, messages: this._syncErrors, levels: this._syncLevels,
        hasCampaign: s.campaigns.some(c => c.id === this.selectedCampaignId), canWrite: !this._busy && !this._roster && !this._run,
        selectedId: this._selected.kind === "actor" ? this._selected.id : "", lookupReady: this._lookup.lookupReady, changedIds: new Set(sheetWatch().ids()), openRemarks: this._openRemarks });
      out.characters.claimable = game.settings.get(MODULE_ID, SETTINGS.markCreatedAsClaimable) === true;
      out.characters.claimableLabel = tr("sync.characters.claimable");
      out.characters.colName = tr("sync.rail.characters"); out.characters.colState = tr("sync.list.colState"); out.characters.colSent = tr("sync.characters.lastSent");
      out.footer = this._roster
        ? { progress: trf("atlas.notify.batchProgress", { name: this._roster.name, current: this._roster.current, total: this._roster.total }), cancel: { action: "cancelSync", label: tr("button.cancel") } }
        : { note: this._rosterNote?.text ?? out.characters.shownText, primary: { action: "syncAll", label: out.characters.primaryLabel, disabled: out.characters.sendable === 0 || this._busy || Boolean(this._run) } };
    } else if (s.section === "articles") {
      out.articles = articlesModel({ view, filters: this._articleFilters, limit: this._articleLimit, selectedId, atlasUrl: row => this._atlasUrl(row) });
      out.articles.query = this._articleFilters.query;
      out.footer = { note: out.nothing, primary: null };
    } else if (s.section === "queue") {
      out.queue = queueModel({ queue: engine.queueView(), openDetail: this._openDetail });
    } else {
      Object.assign(out, this._optionsContext());
    }
    return out;
  }

  _rosterCount() {
    return game.actors.filter(actor => isSyncableActor(actor)).length;
  }

  // ── DOM ────────────────────────────────────────────────────────────────────

  /** What has the focus before a redraw, so a redraw (a job's progress, a tick) never takes it from a field being used. */
  _captureFocus() {
    const active = this.element?.querySelector?.(":focus") ?? null;
    const control = active?.dataset?.control;
    this._focusMemo = control ? { control, id: active.dataset.id ?? "", start: active.selectionStart ?? null, end: active.selectionEnd ?? null } : null;
  }

  _restoreFocus() {
    const memo = this._focusMemo;
    this._focusMemo = null;
    if (!memo) return;
    const field = this.element?.querySelector?.(`[data-control="${memo.control}"]${memo.id ? `[data-id="${memo.id}"]` : ""}`);
    if (!field || field.disabled) return;
    field.focus?.();
    if (memo.start !== null && typeof field.setSelectionRange === "function") { try { field.setSelectionRange(memo.start, memo.end); } catch { /* not a text field */ } }
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const root = this.element;
    if (!root) return;
    this._unbindMenus?.();
    this._unbindMenus = bindMenus(root);
    if (this._listening !== root) {
      this._listening = root;
      root.addEventListener("change", event => void this._onChange(event));
      root.addEventListener("input", event => this._onInput(event));
    }
    this._restoreFocus();
    if (this._pendingFocus) {
      const { kind, id } = this._pendingFocus;
      const row = root.querySelector(kind === "actor" ? `[data-actor-id="${id}"]` : `[data-row-id="${id}"]`);
      if (row) { this._pendingFocus = null; row.scrollIntoView?.({ block: "nearest" }); row.focus?.(); }
    }
  }

  /** Typing in a search narrows the rows already drawn, without redrawing the window. */
  _onInput(event) {
    const { control } = event.target?.dataset ?? {};
    if (control === "search") { this._filters = { ...this._filters, query: event.target.value }; this._applyCharacterFilters(); }
    else if (control === "todoSearch") { this._todoFilters = { ...this._todoFilters, query: event.target.value }; this._todoLimit = ARTICLE_PAGE; this._schedule(); }
    else if (control === "articleSearch") { this._articleFilters = { ...this._articleFilters, query: event.target.value }; this._articleLimit = ARTICLE_PAGE; this._schedule(); }
  }

  _applyCharacterFilters() {
    const root = this.element;
    if (!root) return;
    const rows = [...root.querySelectorAll(".jn-char-row[data-actor-id]")];
    let sendable = 0, shown = 0;
    for (const row of rows) {
      const { search = "", scope = "", folder = "" } = row.dataset;
      row.hidden = !rowVisible({ search, scope, folder }, this._filters);
      if (!row.hidden) { shown++; if (row.dataset.sendable === "true") sendable++; }
    }
    for (const label of root.querySelectorAll("[data-sync-label]")) {
      label.hidden = (label.dataset.syncLabel === "shown") !== (searchKey(this._filters.query) !== "" || this._filters.scope !== SCOPE.ALL || this._filters.folder !== FOLDER.ALL);
    }
    const count = root.querySelector("[data-sync-count]");
    if (count) count.textContent = trf("sync.characters.shown", { count: sendable });
    const empty = root.querySelector("[data-filter-empty]");
    if (empty) empty.hidden = !(rows.length > 0 && shown === 0);
  }

  async _onChange(event) {
    const field = event.target, { control, id = "", type = "" } = field?.dataset ?? {};
    const value = field?.type === "checkbox" ? field.checked : field?.value;
    switch (control) {
      case "world": return this._chooseWorld(String(value));
      case "campaign":
        if (this._busy) return;
        await game.settings.set(MODULE_ID, SETTINGS.campaignId, String(value));
        return this._redraw();
      case "scope": case "folder":
        this._filters = { ...this._filters, [control]: String(value) }; return this._applyCharacterFilters();
      case "todoState": this._todoFilters = { ...this._todoFilters, state: String(value) }; this._todoLimit = ARTICLE_PAGE; return this._redraw();
      case "articleState": case "articleType":
        this._articleFilters = { ...this._articleFilters, [control === "articleState" ? "state" : "type"]: String(value) };
        this._articleLimit = ARTICLE_PAGE; return this._redraw();
      case "tick": return this._edit(id, { ticked: value === true });
      case "rowAction": return this._pickAction(id, String(value));
      case "freshAccess": this._batchAccess = String(value); return this._redraw();
      case "duplicate": this._dupChoices.set(id, String(value)); return undefined;
      case "claimable": return game.settings.set(MODULE_ID, SETTINGS.markCreatedAsClaimable, value === true).then(() => this._redraw());
      case "excludeType": return this._engine.setTypeExcluded(type, value === true).then(() => this._redraw());
      case "newAccess":
        if (!NEW_ARTICLE_ACCESS.includes(String(value))) return undefined;
        await game.settings.set(MODULE_ID, SETTINGS.newArticleAccess, String(value)); return this._redraw();
      case "includeSecrets": return this._changeSecrets(value === true);
      default: return undefined;
    }
  }

  // ── pairing, Atlas, world ──────────────────────────────────────────────────

  /** « Connecter mon compte »: the shared pairing, in place. Closing the window cancels it. */
  async _pair() {
    if (this._flow.active) return;
    const origin = game.settings.get(MODULE_ID, ROOT_SETTINGS.accountOrigin) || DEFAULT_ORIGIN;
    const result = await this._flow.start({ origin });
    if (this._closed) return;
    if (result.ok) { this._s.connectReason = "first"; await this.load(); }
  }

  _cancelPairing() { this._flow.cancel(); }

  /** « Activer Atlas »: the same world setting Connections writes. Its change hook closes the window; this one stays open. */
  async _enable() {
    if (this._enabling) return;
    this._enabling = true;
    try { await game.settings.set(MODULE_ID, ROOT_SETTINGS.atlasEnabled, true); }
    catch { ui.notifications.error(tr("error.saveFailed")); }
    finally { this._enabling = false; }
    if (!this._closed) await this.load();
  }

  /** A job is running or stopped: it belongs to its world and to its secrets setting, which stay as they are. */
  _jobHolds() { return this._engine.jobPending(); }

  async _chooseWorld(worldId) {
    if (this._busy || !worldId || worldId === atlasWorldId()) return;
    if (this._jobHolds()) return this._redraw();
    const engine = this._engine;
    const impact = engine.worldChangeImpact(worldId);
    if (impact > 0 && !(await ask({ title: tr("sync.header.changeWorldTitle"), text: tr("sync.header.changeWorldText") }))) return this._redraw();
    const chosen = await engine.chooseWorld(worldId);
    if (!chosen?.ok) { this._s.notice = { level: "error", text: localizeStatus(chosen?.status) }; return this._redraw(); }
    await game.settings.set(MODULE_ID, SETTINGS.campaignId, "");
    this._edits.clear(); this._results = new Map(); this._runNote = null;
    return this.load(null, null, { soft: false });
  }

  _refresh() { return this._run || this._roster ? undefined : this.load(null, null, { soft: true }); }

  _section(_event, target) {
    const section = target?.dataset?.section;
    if (!SECTIONS.includes(section) || section === this._s.section) return undefined;
    this._s.section = section;
    this._selected = { kind: "", id: "" };
    if (section === "articles" && !this._s.articlesLoaded && !this._s.gate) return this._loadArticles();
    return this._redraw();
  }

  async _loadArticles() {
    if (this._s.gate) return this._redraw();
    this._busy = true;
    await this._redraw();
    const result = await this._engine.loadFullManifest({ signal: this._loadController?.signal });
    this._busy = false;
    if (this._closed) return;
    if (result.ok) this._s.articlesLoaded = true;
    else this._s.notice = { level: "warning", text: localizeStatus(result.status) };
    await this._redraw();
  }

  // ── the first import and the job ───────────────────────────────────────────

  /** The link of the secrets line opens the options in place of the summary, and back; the summary is read again on the way back. */
  async _importOptions() {
    this._s.importOptions = !this._s.importOptions;
    if (!this._s.importOptions) {
      const plan = await this._engine.refresh();
      if (plan.ok && plan.firstImport) this._s.summary = plan.firstImport;
    }
    return this._redraw();
  }

  /** « Importer le monde »: asks the site for the bulk read with the GM's answers to the duplicates check. */
  async _importWorld() {
    if (this._busy || this._s.gate !== "import") return;
    const summary = this._s.summary;
    this._busy = true;
    await this._redraw();
    const result = await this._engine.startImport({ duplicateChoices: duplicateChoices(summary, this._dupChoices) });
    this._busy = false;
    if (this._closed) return;
    if (result.ok) { this._s.gate = "job"; this._s.jobWasActive = true; this._s.importOptions = false; }
    else if (result.status === SYNC_STATUS.BULK_COOLDOWN) this._holdRecheck(result);
    else this._s.notice = { level: "error", text: localizeStatus(result.status) };
    await this._redraw();
    this._flushReload();
  }

  _holdRecheck(result) {
    const wait = Number(result.retryAfterMs) || RECHECK_WAIT_MS;
    this._cooldownUntil = Date.now() + wait;
    this._s.notice = { level: "warning", text: trf("sync.options.recheckWait", { minutes: Math.max(1, Math.ceil(wait / 60000)) }) };
  }

  async _cancelJob() {
    const result = await this._engine.cancelJob();
    if (this._closed) return;
    if (!result.ok) this._s.notice = { level: "error", text: localizeStatus(result.status) };
    // A character send in progress keeps its window: the reload comes after it.
    if (this._sending()) { this._reloadPending = true; return this._redraw(); }
    return this.load(null, null, { soft: true });
  }

  /** « Réessayer » after a stopped job: the package is read again while its id is saved, else the import starts again. */
  async _retryJob() {
    const engine = this._engine, job = engine.jobView();
    if (job?.resumable) { engine.resume(); return this._redraw(); }
    const summary = this._s.summary ?? engine.firstImportSummary?.();
    const result = await engine.startImport({ duplicateChoices: summary ? duplicateChoices(summary, this._dupChoices) : {} });
    if (!result.ok) this._s.notice = { level: "error", text: localizeStatus(result.status) };
    return this._redraw();
  }

  // ── « À traiter » ──────────────────────────────────────────────────────────

  _edit(rowId, patch) {
    this._runNote = null;
    this._edits.set(rowId, { ...(this._edits.get(rowId) ?? {}), ...patch });
    return this._redraw();
  }

  /** A row's action: choosing something other than « Ignorer » ticks the row, « Ignorer » unticks it; a deletion is confirmed. */
  async _pickAction(rowId, action) {
    const row = this._todoView().rows.find(candidate => candidate.id === rowId);
    if (!row) return undefined;
    if (action === ACTION.deleteJournal && !(await ask({ title: tr("sync.action.deleteJournal"), name: row.title, text: tr("sync.confirm.deleteJournal"),
      yes: tr("sync.action.deleteJournal"), no: tr("button.cancel") }))) {
      return this._redraw();
    }
    return this._edit(rowId, { action, ticked: action !== ACTION.ignore && action !== ACTION.choose ? true : action === ACTION.ignore ? false : undefined });
  }

  /** « Synchroniser »: the ticked rows, the footer showing the progress, each row its result as it comes. */
  async _syncTodo() {
    if (this._run || this._busy || this._roster || this._s.gate) return;
    const engine = this._engine;
    const rows = effectiveRows(this._todoView().rows, this._edits, this._batchAccess);
    if (!planOf(rows).canSync) return;
    // The article rows go through the engine; the character rows (« Fiche modifiée ») go one at a time through the quick lane's pace.
    const doable = row => row.ticked && row.action && row.action !== ACTION.ignore;
    const articleRows = rows.filter(row => row.kind !== "character");
    const characterRows = rows.filter(row => row.kind === "character" && doable(row));
    const articleCount = articleRows.filter(doable).length;
    const stamp = connectionStamp();
    const controller = new AbortController();
    this._results = new Map(); this._runNote = null;
    this._run = { controller, total: articleCount + characterRows.length, done: 0, name: "" };
    await this._redraw();
    let result = { ok: true, status: STATUS.OK, results: [], summary: emptySummary() };
    try {
      if (articleCount) {
        result = await engine.sync({ rows: articleRows, newArticleAccess: this._batchAccess || undefined, signal: controller.signal,
          onProgress: ({ done, total, row, result: one }) => {
            this._results.set(row.id, one);
            this._run = { ...this._run, done, total: articleCount + characterRows.length, name: row.title };
            this._schedule();
          } });
      }
      if (result.ok && characterRows.length && !this._closed) result = await this._sendSheets(characterRows, result, { controller, stamp, offset: articleCount });
    } catch { result = { ok: false, status: STATUS.VALIDATION_FAILED, results: [], summary: emptySummary() }; }
    this._run = null;
    if (this._closed) return;
    if (RECONNECT_STATUSES.has(result.status)) { this._s.connectReason = "reconnect"; return this.load(); }
    this._edits.clear();
    // The rows that came out refused keep their reason under them; the others are back in their new state.
    this._results = new Map([...this._results].filter(([, one]) => one.result === "refused"));
    this._runNote = result.ok ? this._summaryNote(result.summary) : { level: "warning", text: localizeStatus(result.status) };
    // A character that was sent has left this list: its remarks are under its row of « Personnages ».
    if (result.playSheets?.length) this._runNote.text += ` ${trf("sync.playSheet.batchElsewhere", { names: result.playSheets.join(", ") })}`;
    await this._redraw();
    this._flushReload();
  }

  /**
   * The ticked « Fiche modifiée » rows, sent like the roster sends: one character at a time through the quick lane's pace (the
   * transport waits out a ticket and a `retryAfterMs`), each row getting its result as it comes. `previous` is the engine's answer
   * for the article rows (an empty one when there were none); the answer returned adds the characters to its results and summary,
   * and in `playSheets` the names of those whose play sheet has something to read.
   */
  async _sendSheets(rows, previous, { controller, stamp, offset }) {
    const settle = this._settle(controller.signal);
    const results = [...previous.results], summary = { ...previous.summary }, playSheets = [];
    let stopped = null;
    for (const [index, row] of rows.entries()) {
      if (controller.signal.aborted || this._closed || !canContinue(stamp).ok) { stopped = STATUS.OPERATION_CANCELLED; break; }
      this._run = { ...this._run, done: offset + index, name: row.title };
      this._schedule();
      const actor = game.actors.get(row.actorId);
      let one;
      if (!isSyncableActor(actor)) one = { rowId: row.id, result: RESULT.refused, refusal: { code: STATUS.CHARACTER_NOT_FOUND, kind: "site", status: STATUS.CHARACTER_NOT_FOUND } };
      else {
        let sent;
        try { sent = await pushActor(actor, { ...characterPushOptions(this._targetOf(actor)), settle }); }
        catch { stopped = STATUS.OPERATION_CANCELLED; break; }
        if (this._closed) break;
        this._recordRowResult(actor, sent);
        sheetWatch().refresh(actor);
        if (sent.playSheet) playSheets.push(actor.name);
        one = sent.ok ? { rowId: row.id, result: RESULT.sent }
          : { rowId: row.id, result: RESULT.refused, refusal: { code: sent.status, kind: "site", status: sent.status }, message: resultMessage(sent) };
        if (RECONNECT_STATUSES.has(sent.status)) { results.push(one); this._results.set(row.id, one); summary.refused++; summary.total++; stopped = sent.status; break; }
      }
      results.push(one);
      this._results.set(row.id, one);
      if (one.result === RESULT.sent) summary.sent++; else summary.refused++;
      summary.total++;
    }
    return { ...previous, ok: stopped === null, status: stopped ?? previous.status, results, summary, playSheets };
  }

  _summaryNote(summary) {
    return { level: summary.refused ? "warning" : "info",
      text: summary.refused ? trf("sync.queue.refused", { refused: summary.refused, total: summary.total }) : trf("sync.queue.summary", { received: summary.received, sent: summary.sent }) };
  }

  _cancelSync() {
    this._run?.controller?.abort();
    this._roster?.controller?.abort();
  }

  _rowOf(target) {
    const id = target?.dataset?.id ?? target?.closest?.("[data-row-id]")?.dataset?.rowId;
    const engine = this._engine, view = engine.view();
    return view.all.find(row => row.id === id) ?? null;
  }

  _openJournal(_event, target) {
    const row = this._rowOf(target);
    const journal = row?.journalId ? game.journal?.get?.(row.journalId) : null;
    journal?.sheet?.render?.({ force: true });
  }

  _openArticle(_event, target) {
    const url = this._rowOf(target) ? this._atlasUrl(this._rowOf(target)) : null;
    if (url) globalThis.open?.(url, "_blank", "noopener,noreferrer");
  }

  async _excludeRow(_event, target) {
    const row = this._rowOf(target);
    if (row?.entryId) { await this._engine.excludeArticle(row.entryId); this._edits.delete(row.id); await this._redraw(); }
  }

  async _includeRow(_event, target) {
    const row = this._rowOf(target);
    if (row?.entryId) { await this._engine.includeArticle(row.entryId); await this._redraw(); }
  }

  /** « Retirer le lien » on an article: the journal stays, only the link goes; confirmed. */
  async _unlinkRow(_event, target) {
    const row = this._rowOf(target);
    if (!row?.journalId) return;
    if (!(await ask({ title: tr("sync.action.unlink"), name: row.title, text: tr("sync.confirm.unlinkJournal"), yes: tr("sync.action.unlink"), no: tr("button.cancel") }))) return;
    await this._engine.unlink(row.journalId);
    this._edits.delete(row.id);
    await this._redraw();
  }

  _moreArticles() { this._articleLimit += ARTICLE_PAGE; return this._redraw(); }
  _moreTodo() { this._todoLimit += ARTICLE_PAGE; return this._redraw(); }
  _queueDetail(_event, target) { const id = target?.dataset?.id ?? ""; this._openDetail = this._openDetail === id ? "" : id; return this._redraw(); }

  // ── « File d'attente » and « Options » ─────────────────────────────────────

  /** « Tout revérifier »: a bulk read of the whole world; the site makes the GM wait an hour between two. */
  async _recheckAll() {
    const engine = this._engine;
    // Never around the first import's duplicates check, nor over a job that runs.
    if (this._s.stage !== "main" || this._s.gate || this._recheckMinutes(engine) > 0) return;
    const result = await engine.startImport({});
    if (this._closed) return;
    if (result.ok) { this._s.gate = "job"; this._s.jobWasActive = true; }
    else if (result.status === SYNC_STATUS.BULK_COOLDOWN) this._holdRecheck(result);
    else this._s.notice = { level: "error", text: localizeStatus(result.status) };
    await this._redraw();
  }

  /** « Inclure les secrets »: confirmed, saved, then the articles concerned are read again (the job shows as S4). */
  async _changeSecrets(on) {
    if (this._jobHolds()) return this._redraw();
    const confirmed = await ask({ title: tr("sync.options.secretsConfirmTitle"), text: tr("sync.options.secretsConfirmText") });
    if (!confirmed) return this._redraw();
    const result = await this._engine.setIncludeSecrets(on);
    if (this._closed) return;
    // The site lets the world be read in bulk once an hour: a read refused for that says how long to wait, as « Tout revérifier » does.
    if (!result.ok && result.status === SYNC_STATUS.BULK_COOLDOWN) this._holdRecheck(result);
    else if (!result.ok) this._s.notice = { level: "error", text: localizeStatus(result.status) };
    else if (result.started === false) {
      // Nothing was received yet: the first import reads with the new setting, the summary is asked again.
      const plan = await this._engine.refresh();
      if (plan.ok && plan.firstImport) this._s.summary = plan.firstImport;
    } else { this._s.gate = "job"; this._s.jobWasActive = true; }
    await this._redraw();
  }

  async _copyReport() {
    const result = await this._engine.copyReport();
    if (this._closed) return;
    clearTimeout(this._copiedTimer);
    this._copied = result.ok === true;
    this._copiedTimer = setTimeout(() => { this._copied = false; if (!this._closed) this._schedule(); }, 2500);
    this._copiedTimer?.unref?.();
    await this._redraw();
  }

  // ── going to a place ───────────────────────────────────────────────────────

  /** Shows the row an entry point asked for: a journal or an article in « À traiter » (else « Articles »), or a character. */
  async _applyPlace() {
    const place = this._place;
    if (!place || this._s.stage !== "main") return;
    const gated = Boolean(this._s.gate);
    this._place = null;
    const engine = this._engine;
    const { section, journalId, entryId, actorId } = place;
    this._selected = { kind: "", id: "" };
    if (actorId) {
      this._filters = defaultFilters();
      this._s.section = "characters";
      this._selected = { kind: "actor", id: actorId };
      this._pendingFocus = { kind: "actor", id: actorId };
    } else if ((journalId || entryId) && gated) {
      // The articles are not read before the first import (nor under a job): the screen in front of the list says why.
      this._s.section = section === "articles" ? "articles" : "todo";
    } else if (journalId || entryId) {
      const match = row => (journalId && row.journalId === journalId) || (entryId && row.entryId === entryId);
      const todoRows = engine.view().rows;
      let found = section === "articles" ? null : todoRows.find(match);
      this._s.section = found ? "todo" : "articles";
      if (found) this._todoLimit = Math.max(this._todoLimit, todoRows.indexOf(found) + 1);
      if (!found) {
        if (!this._s.articlesLoaded) { const loaded = await engine.loadFullManifest(); this._s.articlesLoaded = loaded.ok; }
        const all = engine.view().all, at = all.findIndex(match);
        found = all[at] ?? null;
        this._articleFilters = { query: "", state: "", type: "" };
        if (at >= this._articleLimit) this._articleLimit = at + 1;
      } else this._todoFilters = { query: "", state: "" };
      if (found) { this._selected = { kind: "article", id: found.id }; this._pendingFocus = { kind: "article", id: found.id }; }
    } else if (SECTIONS.includes(section)) {
      this._s.section = section;
      if (section === "articles" && !this._s.articlesLoaded && !gated) { const loaded = await engine.loadFullManifest(); this._s.articlesLoaded = loaded.ok; }
    }
    await this._redraw();
  }

  // ── characters ─────────────────────────────────────────────────────────────

  _actorFromTarget(target) {
    // A row of « À traiter » (« Fiche modifiée ») names its character in the row's id: `character:<actorId>`.
    const rowId = String(target?.dataset?.id ?? "");
    const id = target?.closest?.("[data-actor-id]")?.dataset?.actorId ?? target?.dataset?.actorId ?? (rowId.startsWith("character:") ? rowId.slice(10) : undefined);
    const actor = id ? game.actors.get(id) : null;
    return isSyncableActor(actor) ? actor : null;
  }

  /** Runs `work` for one character: the busy state, the stamp that cancels it when the connection changes, and a redraw after. */
  async _perform(work) {
    if (this._busy || this._roster || this._run || this._closed) return;
    const stamp = connectionStamp();
    this._busy = true;
    this._rosterNote = null;
    try {
      await this._redraw();
      if (this._closed || !canContinue(stamp).ok) return;
      await work(stamp);
    } catch { this._rosterNote = { level: "warning", text: localizeStatus(STATUS.VALIDATION_FAILED) }; }
    finally { this._busy = false; if (!this._closed) await this._redraw(); this._flushReload(); }
  }

  /** Records the row warning for a sync result: its error, a portrait left out, or nothing. */
  _recordRowResult(actor, result) {
    sheetWatch().refresh(actor);
    const message = result.ok ? portraitMessage(result) : resultMessage(result);
    if (message) { this._syncErrors.set(actor.id, message); this._syncLevels.set(actor.id, result.ok ? "warning" : "error"); }
    else { this._syncErrors.delete(actor.id); this._syncLevels.delete(actor.id); }
  }

  _targetOf(actor) {
    const id = getLink(actor)?.atlasCharacterId;
    return id ? this._lookup.targets.get(String(id).trim().toLowerCase()) ?? null : null;
  }

  _sendCharacter(_event, target) {
    return this._perform(async () => {
      const actor = this._actorFromTarget(target);
      if (!actor) return;
      const result = await pushActor(actor, { ...characterPushOptions(this._targetOf(actor)), settle: this._settle() });
      this._recordRowResult(actor, result);
      this._rosterNote = { level: result.ok ? "info" : "warning", text: result.ok ? tr("atlas.notify.synced") : resultMessage(result) };
    });
  }

  _createCharacter(_event, target) {
    return this._perform(async () => {
      const actor = this._actorFromTarget(target), campaign = this.selectedCampaignId;
      if (!actor) return;
      if (!this._s.campaigns.some(c => c.id === campaign)) { this._rosterNote = { level: "warning", text: tr("atlas.notify.pickCampaign") }; return; }
      const result = await createActor(actor, campaign, game.settings.get(MODULE_ID, SETTINGS.markCreatedAsClaimable), { settle: this._settle() });
      this._recordRowResult(actor, result);
      this._rosterNote = { level: result.ok ? "info" : "warning", text: result.ok ? tr("atlas.notify.created") : resultMessage(result) };
      if (result.ok && this._lookup.lookupReady) await this._loadTargets();
    });
  }

  /** « Retirer le lien » on a character: the actor keeps its sheet, only the link goes; confirmed. */
  _unlinkCharacter(_event, target) {
    return this._perform(async () => {
      const actor = this._actorFromTarget(target);
      if (!actor) return;
      if (!(await ask({ title: tr("atlas.row.unlink"), name: actor.name, text: tr("sync.confirm.unlinkCharacter"), yes: tr("atlas.row.unlink"), no: tr("button.cancel") }))) return;
      await clearLink(actor);
      sheetWatch().refresh(actor);
      this._syncErrors.delete(actor.id); this._syncLevels.delete(actor.id);
      this._rosterNote = { level: "info", text: tr("atlas.notify.unlinked") };
    });
  }

  /**
   * « Lier à un personnage existant »: the GM picks one of the campaign's characters. A character managed on the site is
   * linked only after the GM agrees to manage it from Foundry, and that confirmed push alone carries the take-over.
   */
  _linkCharacter(_event, target) {
    return this._perform(async stamp => {
      const actor = this._actorFromTarget(target), campaign = this.selectedCampaignId;
      if (!actor) return;
      if (!this._s.campaigns.some(c => c.id === campaign)) { this._rosterNote = { level: "warning", text: tr("atlas.notify.pickCampaign") }; return; }
      const items = [];
      for (let page = 1; ; page++) {
        const list = await AtlasApi.characters(campaign, { page, pageSize: 200 });
        if (!list.ok) { this._rosterNote = { level: "warning", text: resultMessage(list) }; return; }
        if (!canContinue(stamp).ok || this._closed) return;
        if (!Array.isArray(list.body.items) || !Number.isFinite(list.body.total)) throw new Error("Invalid character page");
        items.push(...list.body.items);
        if (items.length >= list.body.total || list.body.items.length === 0) break;
      }
      if (!items.length) { this._rosterNote = { level: "info", text: tr("atlas.notify.noCharacters") }; return; }
      const options = items.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("");
      const chosen = await foundry.applications.api.DialogV2.prompt({
        window: { title: tr("atlas.dialog.linkTitle") },
        content: `<div class="form-group"><label>${escapeHtml(tr("atlas.dialog.linkLabel"))}</label><select name="pc">${options}</select></div>`,
        ok: { label: tr("atlas.dialog.linkConfirm"), callback: (_event, button) => button.form.elements.pc.value },
        rejectClose: false,
      });
      if (!chosen || this._closed || !canContinue(stamp).ok || this.selectedCampaignId !== campaign) return;
      const item = items.find(candidate => candidate.id === chosen);
      if (!item) return;
      const takeOver = isManagedOnSite(item);
      if (takeOver && !(await ask({ title: tr("sync.characters.takeOverTitle"), text: tr("sync.characters.takeOverText"),
        yes: tr("sync.characters.takeOverButton"), no: tr("button.cancel"), icon: "fa-solid fa-link" }))) return;
      await setLink(actor, chosen);
      this._rosterNote = { level: "info", text: tr("atlas.notify.linked") };
      if (takeOver) {
        const result = await pushActor(actor, { ...characterPushOptions(item, { confirmedLink: true }), settle: this._settle() });
        this._recordRowResult(actor, result);
        if (!result.ok) this._rosterNote = { level: "warning", text: resultMessage(result) };
      }
      if (this._lookup.lookupReady) await this._loadTargets();
    });
  }

  _openCharacter(_event, target) {
    const actor = target?.dataset?.url ? null : this._actorFromTarget(target);
    const known = actor ? this._targetOf(actor) : null;
    const url = target?.dataset?.url ?? known?.workshopUrl ?? known?.publicUrl;
    if (url) globalThis.open?.(url, "_blank", "noopener,noreferrer");
  }

  /** « Détail » of a row: the remarks about the character's play sheet, shown or hidden. */
  _playSheetRemarks(_event, target) {
    const actor = this._actorFromTarget(target);
    if (!actor) return undefined;
    if (!this._openRemarks.delete(actor.id)) this._openRemarks.add(actor.id);
    return this._redraw();
  }

  /**
   * « Tout synchroniser »: the linked characters the filters show, one at a time through the quick lane's pace. A character
   * managed on the site is left out (its row says why). Closing the window or changing the connection stops the run.
   */
  async _syncAll() {
    if (this._busy || this._roster || this._run || this._closed) return;
    const stamp = connectionStamp();
    const entries = rosterTargets(rosterModels({ actors: game.actors, lookup: this._lookup, selectedCampaignId: this.selectedCampaignId }), this._filters);
    const { push } = routineCharacterPlan(entries);
    if (!push.length) { this._rosterNote = { level: "info", text: tr("atlas.notify.nothingLinked") }; return this._redraw(); }
    const controller = new AbortController();
    const settle = this._settle(controller.signal);
    this._rosterNote = null; this._syncErrors.clear(); this._syncLevels.clear();
    let ok = 0;
    const failures = [], playSheets = [];
    try {
      for (let i = 0; i < push.length; i++) {
        const { actor, target } = push[i];
        this._roster = { controller, current: i + 1, total: push.length, name: actor.name };
        await this._redraw();
        if (this._closed || controller.signal.aborted || !canContinue(stamp).ok) { this._rosterNote = { level: "warning", text: localizeStatus(STATUS.OPERATION_CANCELLED) }; return; }
        let result;
        try { result = await pushActor(actor, { ...characterPushOptions(target), settle }); }
        catch { this._rosterNote = { level: "warning", text: localizeStatus(STATUS.OPERATION_CANCELLED) }; return; }
        if (this._closed || !canContinue(stamp).ok) { this._rosterNote = { level: "warning", text: localizeStatus(STATUS.OPERATION_CANCELLED) }; return; }
        this._recordRowResult(actor, result);
        if (result.ok) ok++; else failures.push(actor.name);
        if (result.playSheet) playSheets.push(actor.name);
      }
      this._rosterNote = { level: failures.length ? "warning" : "info",
        text: trf(failures.length ? "atlas.notify.batchDoneErrors" : "atlas.notify.batchDone", { ok, failed: failures.length, names: failures.join(", ") }) };
      if (playSheets.length) this._rosterNote.text += ` ${trf("sync.playSheet.batch", { names: playSheets.join(", ") })}`;
    } finally {
      this._roster = null;
      if (!this._closed) await this._redraw();
      this._flushReload();
    }
  }

  // ── closing ────────────────────────────────────────────────────────────────

  async close(options) {
    // Switching Atlas on from the window changes the world switch, whose hook closes this window: it stays for that one change.
    if (this._enabling) return this;
    this._closed = true;
    this._loadController?.abort();
    this._run?.controller?.abort();
    this._roster?.controller?.abort();
    this._flow.cancel();
    this._unsubscribe?.(); this._unsubscribe = null;
    this._unwatch?.(); this._unwatch = null;
    this._unbindMenus?.(); this._unbindMenus = null;
    clearTimeout(this._copiedTimer);
    releaseSingleton(this);
    // Not `cancelAtlasRequests()`: it aborts every Atlas request in flight, the engine's follow of a bulk import included,
    // and the import goes on with the window closed. What the window started stops by its own signals and its closed flag.
    return super.close(options);
  }
}
