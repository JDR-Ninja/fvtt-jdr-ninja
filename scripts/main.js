import { MODULE_ID } from "./constants.js";
import { ConnectionPanel } from "./connection-panel.js";
import { registerSettings } from "./settings.js";
import { refreshAtlasIntegration, refreshAtlasDirectories } from "./atlas/integration.js";
import { registerAtlasEntryPoints } from "./atlas/entry-points.js";
import { AtlasSyncApp } from "./atlas/sync-app.js";
import { configureAtlasSync, resumeAtlasSync, atlasTodoCount } from "./atlas/window/wiring.js";
import { overlayRelay } from "./overlay/relay.js";
import { OverlayPanel } from "./overlay/panel.js";
import { streamDeckBridge } from "./stream-deck/bridge.js";
import { StreamDeckPanel } from "./stream-deck/panel.js";
import { VariablePanel, variableError } from "./variables/panel.js";
import { MacroArgumentsPanel } from "./variables/macro-panel.js";
import { variableService } from "./variables/service.js";
import { VariableActions } from "./variables/dispatcher.js";
import { uuid7 } from "./variables/schema.js";
import { registerCreatureIntegration, refreshCreatures } from "./creatures/integration.js";
import { MonsterGeneratorPanel, NpcGeneratorPanel } from "./creatures/panel.js";
import { registerMapIntegration } from "./maps/integration.js";
import { MapImportPanel } from "./maps/panel.js";
import { checkAccountNotice } from "./atlas/account-notice.js";
import { loadPairingTemplate } from "./ui/pairing.js";
import { loadMenuTemplate } from "./ui/menu.js";

Hooks.once("init", () => {
  registerSettings({
    menus: { connections: ConnectionPanel },
    onAtlasChange: () => {
      refreshAtlasIntegration();
      ConnectionPanel.refreshAll();
    },
    // Choosing the Atlas world changes what the Atlas row says; the connection stamp already cancels work in flight.
    onAtlasWorldChange: () => ConnectionPanel.refreshAll(),
    // A new account credential invalidates everything bound to the old one, generated creatures included.
    onAccountChange: () => {
      refreshCreatures();
      overlayRelay.refresh();
      OverlayPanel.refreshAll();
      ConnectionPanel.refreshAll();
      streamDeckBridge.refreshCapabilities();
    },
    // The relay and table-command switches restart roll and poll work. The account, its creature session and the
    // overlay diagnostics stay valid; the Stream Deck snapshot carries the relay state and the test action.
    onOverlaySwitch: () => {
      overlayRelay.restart();
      OverlayPanel.renderAll();
      ConnectionPanel.refreshAll();
      streamDeckBridge.changed();
    },
    // The filter and the hold are read as each roll arrives: only the overlay window shows them.
    onOverlayPreference: () => OverlayPanel.renderAll(),
    onStreamDeckChange: () => {
      streamDeckBridge.refresh();
      ConnectionPanel.refreshAll();
    },
    onCreaturesChange: () => { refreshCreatures(); ConnectionPanel.refreshAll(); },
  });
  // The shared pairing component and the « ⋮ » menu are partials: Foundry resolves them by their path once loaded.
  void loadPairingTemplate();
  void loadMenuTemplate();
  // The Atlas sync engine, made once with what only the window can tell it (is it open, what to say when an import ends); the
  // Atlas line of Connections shows how many elements wait in « À traiter ».
  ConnectionPanel.atlasTodoCount = atlasTodoCount;
  configureAtlasSync({ onTodoChange: () => { ConnectionPanel.refreshAll(); refreshAtlasDirectories(); } });
  // The sidebar rows, the context entries, the sheets' header entries and the editor's « Atlas » menu.
  registerAtlasEntryPoints();
  registerCreatureIntegration();
  registerMapIntegration();
  overlayRelay.registerHooks();
  streamDeckBridge.registerHooks();
});
Hooks.once("ready", () => {
  const module = game.modules.get(MODULE_ID);
  overlayRelay.schedulePoll();
  streamDeckBridge.refresh();
  void variableService.initialize().catch(error => ui.notifications.warn(variableError(error)));
  // A bulk import saved with the world is followed again, wherever it had got to.
  void resumeAtlasSync();
  void checkAccountNotice().catch(error => console.error(`${MODULE_ID} | Atlas account notice failed`, error));
  const actions = new VariableActions();
  module.api = Object.freeze({
    openConnections() { return ConnectionPanel.open(); },
    openAtlasSync(place) { return AtlasSyncApp.open(place); },
    openMonsterGenerator() { return MonsterGeneratorPanel.open(); },
    openNpcGenerator() { return NpcGeneratorPanel.open(); },
    openMapImport() { return MapImportPanel.open(); },
    openOverlay() { return OverlayPanel.open(); },
    openStreamDeck() { return StreamDeckPanel.open(); },
    openVariables() { return VariablePanel.open(); },
    openMacroArguments() { return MacroArgumentsPanel.open(); },
    variables: Object.freeze({ read: ref => variableService.read(ref), mutate: request => variableService.mutate(request) }),
    execute: (action, parameters) => actions.execute({ id: uuid7(), action, parameters, selectionRevision: streamDeckBridge.selectionRevision },
      { selectionRevision: () => streamDeckBridge.selectionRevision }),
    streamDeck: Object.freeze({ status: () => streamDeckBridge.status(), reconnect: () => streamDeckBridge.refresh() }),
  });
});
