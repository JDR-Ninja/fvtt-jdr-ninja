# Changelog

All notable changes to the JDR Ninja module for Foundry VTT are listed here.

## [Unreleased]

### Fixed

- **Map import:** in a hall open to the floor above, tokens in the hall and at the gallery railing now see each other, and no one sees through a floor.

## [0.8.1] - 2026-12-16

### Fixed

- **Atlas:** characters can be synced before the first import of the world, and while an import runs or has stopped. Only the article lists wait for the import.

## [0.8.0] - 2026-12-11

### Added

- **Atlas:** Mongoose Traveller 2e characters can be synced, with their complete play sheet:
  scores, skills, careers, weapons with their magazines, armour, equipment, wounds, radiation, and
  credits.
- **Atlas:** syncing a D&D5e, Daggerheart, Pathfinder 2e, or Starfinder 2e character also fills its
  play sheet in Atlas: attacks, spells or domain cards, features with their descriptions,
  inventory, hit points, and spent resources. Secret blocks are never sent. A Starfinder 2e
  character also brings its credits, its UPB, and the magazine size of each weapon.
  The Bulk limits raised by a feat or an item (Walking Armory, Hefty Hauler) come through too.
- **Atlas:** when the play sheet differs from Foundry, or could not be saved, the
  character's row says so and lists the items concerned.
- **Atlas:** when a character's portrait is chosen on the site, the module stops
  sending Foundry's image with each sync.

### Changed

- **Atlas:** a character of these five systems also shows as changed when its items,
  spells, or descriptions change. Characters synced with an earlier version show
  as changed once after the update: sync them to fill their play sheet.

### Fixed

- **Atlas:** a journal with an untitled fact box can be sent to Atlas.
- **Atlas:** when an import fails, the diagnostic report gives the cause.

## [0.7.0] - 2026-11-29

### Added

- **Atlas:** articles sync both ways with Foundry journals. A first import receives
  the whole Atlas world; after that, choose what to receive or send. Nothing is
  deleted automatically, and you settle an article changed on both sides.
- **Atlas:** GM secrets stay on the site unless you turn on **Include secrets**.
- **Atlas:** a character is managed by Foundry or on the site, never both. A character
  whose sheet changed since its last sync shows as changed.
- **Atlas:** sync from the menu of a character sheet or a journal, and insert Atlas
  blocks (callout, box, fact box, two columns) from the text editor.

### Changed

- One account connection serves the overlay, the D&D generators, and Atlas. The Atlas
  world token is gone: connect your account, then choose your world in the Atlas Sync
  window. Linked actors stay linked.
- **Connections** is the module's only line in Configure Settings. Variables and
  compatible macros open from its Stream Deck row.
- **D&D generators:** D&D5e 5.3.3 to 6.x is supported.

## [0.6.0] - 2026-11-10

### Added

- **Atlas:** filter the sync window by actor name, by Atlas link (all characters,
  linked to this campaign, linked to another campaign or missing, unlinked), and
  by folder. While a filter is active, the sync button syncs only the characters shown.
- **Atlas:** each linked actor shows its Atlas character and campaign, with links
  to the character's public page and to its Atlas workshop page.
- **Atlas:** warnings when the linked character can no longer be found (deleted, or
  in another Atlas world), when it belongs to another campaign, and when several
  actors are linked to the same Atlas character (for example, a duplicated actor).
- **VTT Overlay:** Twitch table draws accept tables whose formula uses a d100.
  The overlay shows it as a tens d10 and a units d10.

## [0.5.0] - 2026-10-30

### Added

- **VTT Overlay:** Twitch table draws use a real-time connection, with polling
  kept as a fallback.

## [0.4.0] - 2026-10-15

### Added

- **Maps:** create a Foundry scene from a JDR Ninja map ZIP.

## [0.3.1] - 2026-10-14

### Fixed

- Improved migration of existing settings.

## [0.3.0] - 2026-10-12

### Changed

- Simplified the connection window.

## [0.2.0] - 2026-10-08

First tagged release.

[0.8.1]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.8.0...HEAD
[0.8.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/releases/tag/v0.2.0
