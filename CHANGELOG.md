# Changelog

All notable changes to the JDR Ninja module for Foundry VTT are listed here.

## [0.6.0] - Unreleased

### Added

- **Atlas:** filter the sync window by actor name, by Atlas link (all characters,
  linked to this campaign, linked to another campaign or missing, unlinked), and
  by folder. While a filter is active, the sync button syncs only the characters shown.
- **Atlas:** each linked actor shows its Atlas character and campaign, with links
  to the character's public page and to its Atlas workshop page.
- **Atlas:** warnings when the linked character can no longer be found (deleted, or
  in another Atlas world), when it belongs to another campaign, and when several
  actors are linked to the same Atlas character (for example, a duplicated actor).
- **Atlas:** when a character's portrait is chosen on the site, the module stops
  sending Foundry's image with each sync.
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

[0.6.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/JDR-Ninja/fvtt-jdr-ninja/releases/tag/v0.2.0
