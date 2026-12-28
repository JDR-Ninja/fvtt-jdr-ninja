# JDR Ninja for Foundry VTT

**Control your table. Sync your characters and articles. Bring your rolls to the stream.**

An extension of the [JDR Ninja website](https://www.jdr.ninja), this module brings
the site's features directly into **Foundry VTT V14**.

Stream Deck control, Atlas sync of characters and articles, live dice overlays,
procedural D&D creature generation, and multi-level map import in one module.

## Get started

1. Install the module using this manifest URL:

   ```text
   https://github.com/JDR-Ninja/fvtt-jdr-ninja/releases/latest/download/module.json
   ```

2. Enable **JDR Ninja** in your Foundry world.
3. Open **Configure Settings → JDR Ninja → Configure connections**. Each feature starts
   disabled: switch on the rows you want.

![JDR Ninja connections window with the account line and one row per feature](docs/images/connections.png)

**Languages:** English, French, Spanish, German, and Italian.

[Installation and connection guide →](https://www.jdr.ninja/en/integration-foundry/guide)
· [JDR Ninja](https://www.jdr.ninja/en)

### Connect your account

One account connection serves the overlay, the D&D generators and Atlas. Stream Deck
works without an account.

1. In the **JDR Ninja connections** window, click **Connect my account**. A code appears.
2. Click **Open JDR Ninja** and sign in to the website if needed. On the **Authorize a device**
   page, check the code and the device name. The page lists what the module will be able
   to do: show your dice rolls in your overlay, generate D&D monsters and NPCs, and sync
   your Atlas worlds with Foundry. One button, **Authorize**, grants all of it.
3. Back in Foundry, the account reads **Active**. Access to each feature then depends on
   your subscription.

You can also copy a token from the **Manage my browsers on JDR Ninja** page of the website
and enter it under **Advanced options** (**Connection token**, then **Verify and save**).

[Connect your account →](https://www.jdr.ninja/en/integration-foundry/guide/relier-votre-compte)

## Stream Deck: control Foundry with a button

**Control your character sheets from your Stream Deck.** Toggle inspiration,
spend a resource, or change any field you are allowed to edit, with one key.

Switch scenes, cue music, run macros, roll dice, and manage combat from your
**Elgato Stream Deck**. Open character sheets, target tokens, adjust resources,
and share journal pages without hunting through windows.

Buttons can follow your selected token or assigned character, with live game
state for feedback. Commands respect your Foundry permissions.

Requires the **JDR Ninja Stream Deck plugin**, installed separately. Local
Foundry control does not require a JDR Ninja account.

![Stream Deck window showing a ready connection to the Stream Deck plugin](docs/images/stream-deck.png)

[Set up Stream Deck →](https://www.jdr.ninja/en/guide-stream-deck-foundry)

## Atlas: your articles and characters, in sync

Your **Atlas articles** become Foundry journals, and changes travel both ways: you choose
what to receive or send, and nothing is deleted automatically. Your **characters** go from
Foundry to Atlas: link an actor to an Atlas character or create the character in Atlas,
then send its sheet and portrait. Each linked actor shows its Atlas character and campaign,
with links to its public page and to its Atlas workshop page.

Supports **D&D5e, Pathfinder 2e, Starfinder 2e, The One Ring 2e, WFRP4e, Daggerheart,
Mongoose Traveller 2e, and Fallout: The Roleplaying Game** (including robot characters).

With **D&D5e, Daggerheart, Pathfinder 2e, Starfinder 2e, and Mongoose Traveller 2e**, each sync also fills the character's
**play sheet** in Atlas: attacks, spells or domain cards, features with their descriptions,
inventory, hit points, and spent resources. Secret blocks in descriptions are never sent.
When the play sheet differs from Foundry (a text too long, a value it does not support), the
character's row in the **Characters** tab says so, and **Detail** lists what is concerned.
Changing hit points or spending resources does not mark a character as changed: sync it
again to update them in Atlas.

Sync is for the GM who owns the Atlas world, and your subscription must include it.
With Daggerheart, sync a Druid outside beastform: a sync during a transformation sends
the transformed traits and Evasion, and leaves the play sheet as it was.

![Atlas Sync window listing what needs an action, with its To do, Characters, Articles, Queue and Options tabs](docs/images/atlas-sync.png)

### Connect your Atlas world

1. In the **JDR Ninja connections** window, enable the **Atlas Sync** row. It applies to
   every GM of this Foundry world; after that, only the owner of the Atlas world can sync.
2. Open the **Atlas Sync** window with the **Atlas** button of the Actors and Journal tabs.
3. Open the **Choose a world…** list and select your world. If you have no Atlas world yet,
   **Create a world on JDR Ninja** takes you to the website.

[Connect your Atlas world →](https://www.jdr.ninja/en/integration-foundry/guide/connecter-atlas)

### First import

The first import receives the articles of your Atlas world as Foundry journals. Nothing is
sent to the site during a first import.

1. The **To do** and **Articles** tabs show **First import of the world**: the number of articles, the estimated
   duration, and the folder **Atlas: world name** that will be created in the journals,
   with one subfolder per type.
2. If journals already have the name of an article, choose **Link this journal to the article**
   (the default) or **Create a new journal** for each one.
3. Click **Import the world**. The import goes on with the window closed, and a notification
   tells you when it ends. The site handles requests one after another to protect its
   database, so the window can show **Waiting: position 2 in the queue**; a large world
   takes several minutes.

The **Characters** tab does not wait for the first import: you can sync characters before it.

**GM secrets** stay on the site by default: a player who opens the browser console can
read every journal of the world, even those hidden from them. **Include secrets**, in the
**Options** tab, is off by default.

[Make the first import →](https://www.jdr.ninja/en/integration-foundry/guide/premiere-importation)

### Sync

1. In the **Atlas Sync** window, click **Refresh**. The **To do** tab lists what needs an
   action, articles and characters together, with a state per row: **Site is newer**,
   **Foundry is newer**, **New in Foundry**, **Changed on both sides**…
2. Keep the action offered on each row (**Receive** or **Send**) or choose **Skip**.
3. Click **Sync**.

Nothing is deleted automatically: an item **Deleted on the site** or **Deleted in Foundry**
asks you to choose (**Remove the link**, **Delete the journal**, **Receive again** or
**Exclude**). A character is managed by Foundry or on the site, never both: when Foundry
manages it, its sheet and portrait can no longer be edited on the site. Linking an actor to
a character managed on the site asks **Manage this character from Foundry?** first. On the
site, the choice is the **Sheet and portrait** setting, in the **Player** tab of the
character's Atlas page.

You also find the sync in the menu of a character sheet or a journal (**Sync with Atlas**,
**Open in Atlas**, **Send to Atlas**, **Link to an existing article**), and the **Atlas** menu
of the text editor inserts a **Callout**, a **Box**, a **Fact box** or **Two columns**.

[Synchronize →](https://www.jdr.ninja/en/integration-foundry/guide/synchroniser-atlas)

### Settle a conflict

An article reads **Changed on both sides** when its text changed on the site and in Foundry
since the last sync. The module merges nothing: you choose.

1. In the **To do** tab, the row shows both dates, for information only.
2. Click **The site's version** to receive the site's text in the journal, or
   **Foundry's version** to send the journal's text to the site.
3. Click **Sync**.

The version you set aside is replaced: copy first what you want to keep from the journal.
A **Cannot be sent** row is not a conflict: the text under the row says what to fix in the
journal.

[Settle a conflict →](https://www.jdr.ninja/en/integration-foundry/guide/regler-un-conflit)

## VTT Overlay: put your rolls on stream

Show your **actual public Foundry rolls in OBS**, coordinated with **Dice So Nice**.
Filter to player rolls, adjust chat-card timing, and let Twitch commands draw
from approved RollTables.

Private rolls stay private. Live overlay rolls require a paid subscription.

![VTT Overlay window with its active status, roll forwarding, Twitch table draws and diagnostics](docs/images/overlay.png)

[Set up the overlay →](https://www.jdr.ninja/en/integration-foundry/guide/activer-les-fonctions)

## D&D generators: from idea to Foundry actor

Use **procedural generation** to create a **monster or NPC**, preview the result,
and import it as a native Foundry actor with its items and activities.

GM-only, with premium access. Requires **Foundry V14 and D&D5e, versions 5.3.3 to 6.x**.
The generator's labels follow your Foundry interface language (French, English for the
others). The same account connection covers the generators: there is nothing separate to
authorize.

![Actors directory with the Atlas Sync and D&D generator shortcuts, and the imported monster in a Bestiary folder](docs/images/actors-directory.png)

![D&D monster generator with its options and a generated creature preview](docs/images/monster-generator.png)

![The generated monster imported as a native D&D5e actor sheet](docs/images/monster-sheet.png)

[Enable the generators →](https://www.jdr.ninja/en/integration-foundry/guide/activer-les-fonctions)

## Maps: import a JDR Ninja map as a multi-level scene

Export a map from the **JDR Ninja map generator** as a Foundry ZIP, then import it
here. The file becomes **one scene with one level per floor**: the level images,
walls (the angled walls of a hull at their angle), doors and secret doors, windows (seen through from close by) and railings,
**stairs, ladders and lifts that offer the level change**, water, ice and tight
squeezes that slow movement, and drops that take a token down a floor.

A map in **version 2** of the format also sets:

- walls with their own sight, light, sound and movement rules, and doors that are
  closed, open or locked;
- the light sources, the darkness and daylight of the scene, and its starting view;
- level changes, passages, portals and drops between places of the same map.

On a map with global illumination, the map's lights are off by day and light up when
the scene's darkness reaches 0.25, and rooms are still seen without a light up to 0.75.
Above 0.75, players see only what a light or their own vision shows (a map exported
darker than that keeps global illumination at any darkness). You can change both
limits in the scene's settings and in the lights' settings. If you turn global
illumination off by hand without darkening the scene, the lights stay off: darken the
scene too, or lower the lights' darkness activation range.

A version 2 import is complete or it fails: if Foundry does not keep part of the
scene, the new scene is deleted and the window names what was affected. Importing
the same file again makes a separate scene.

1. In Foundry, open the **Scenes** tab and click **Import a JDR Ninja map**, or run
   `game.modules.get("jdr-ninja").api.openMapImport()`.
2. Choose the ZIP file. The window lists what it holds.
3. Check the destination folder, where the level images are uploaded in your
   Foundry data, and click **Import the map**.

GM-only, and your role needs the permissions to upload files and to use the file
browser. Importing a file **needs no JDR Ninja account connection**. Requires
**Foundry V14**. The images are never given the name of a file already in the
destination folder, so an earlier import is never overwritten. The scene is made of
native Foundry levels, walls and regions, so it keeps working if you disable the
module.

## Advanced controls: make your buttons go further

Reuse counters, toggles, text, document references, and lists. Feed values into
commands, define computed variables, and pass typed arguments to compatible macros.

The variable and macro editors also work locally without a Stream Deck connection.

Computed variables read document data with the same paths as Active Effects, such as
`@{Spotlight hero}.system.attributes.inspiration`. To find the path of a value, the
[Document Data Explorer](https://foundryvtt.com/packages/document-data-explorer) module
shows the data structure of any document from its sheet.

![Variables window with world variables and a computed value that reads the spotlight hero's inspiration](docs/images/variables.png)

![Compatible macros window declaring typed arguments for a damage macro](docs/images/macro-arguments.png)

[Explore advanced controls →](https://www.jdr.ninja/en/guide-stream-deck-foundry#options-avancees)

## Upgrading from an older release

Disable **Atlas Character Sync** and the old **VTT Overlay** module if they are still
installed: while one is active, the matching feature of this module stays unavailable.
The module no longer picks up the token or the campaign of Atlas Character Sync: connect
your account, then choose your Atlas world in the **Atlas Sync** window. Actors already
linked to an Atlas character stay linked, and characters already synced are managed by
Foundry. Nothing is carried over from the old VTT Overlay module: connect your account
again.

## Screenshots

Screenshots show invented demo content in Foundry VTT V14 with D&D5e.
Character portraits are Foundry VTT icons from [game-icons.net](https://game-icons.net),
created by [various authors](https://game-icons.net/about.html#authors) and licensed under
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## Notices

This product includes materials from the Daggerheart System Reference Document 2.0, © Critical Role, LLC. under the terms of the Darrington Press Community Gaming (DPCGL) License. More information can be found at https://www.daggerheart.com. There are no previous modifications by others.
