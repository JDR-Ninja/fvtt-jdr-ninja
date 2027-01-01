// Foundry's asynchronous work, driven from the map acceptance scripts without ever handing Playwright one of its
// promises: a promise Foundry leaves unsettled and drops fails the whole evaluate with « Resulting promise was garbage
// collected », which names nothing. Here the page keeps the operation and records how it ended, every evaluate returns
// at once, and the wait is on what can be read, bounded by the page's own default timeout. An error still fails.
import assert from "node:assert/strict";

/** Runs `operation(argument)` in the page to its end and returns its (serializable) value. */
export async function inPage(seat, operation, argument) {
  const index = await seat.evaluate(([source, argument]) => {
    const operations = globalThis.jdrOperations ??= [];
    const state = { done: false, value: undefined, error: null };
    const index = operations.push(state) - 1;
    Promise.resolve().then(() => (0, eval)(`(${source})`)(argument)).then(
      value => { state.value = value; state.done = true; },
      error => { state.error = String(error?.stack ?? error); state.done = true; });
    return index;
  }, [operation.toString(), argument]);
  try { await seat.waitForFunction(index => globalThis.jdrOperations[index].done, index); }
  catch (error) { throw new Error(`The page operation never ended (${error.message}): ${operation.toString().slice(0, 300)}`); }
  const { value, error } = await seat.evaluate(index => {
    const { value, error } = globalThis.jdrOperations[index];
    return { value, error };
  }, index);
  if (error) throw new Error(error);
  return value;
}

/**
 * Counts a seat's canvas draws from here on, those still queued included: Foundry starts some by itself (a crossing, a
 * new token), and between two queued draws nothing else says that one is left.
 */
export async function trackDraws(seat) {
  await seat.evaluate(() => {
    if (globalThis.jdrDraws !== undefined) return;
    globalThis.jdrDraws = 0;
    const draw = canvas.draw;
    canvas.draw = function(...args) {
      globalThis.jdrDraws++;
      return draw.apply(this, args).finally(() => { globalThis.jdrDraws--; });
    };
  });
}

/**
 * Waits until a seat's canvas is ready with no draw left. With `follows` ({ sceneId, tokenId }), also until the seat views
 * the floor of that token, or of every token it owns without `tokenId`: a crossing changes the token before the view that
 * follows it has started. A refused crossing leaves the token, and so the view, where they were.
 */
export async function calm(seat, follows) {
  await seat.waitForFunction(follows => {
    if (!canvas.ready || canvas.loading || globalThis.jdrDraws) return false;
    if (!follows || canvas.scene.id !== follows.sceneId) return true;
    return canvas.scene.tokens.filter(t => follows.tokenId ? t.id === follows.tokenId : t.isOwner)
      .every(t => t._source.level === canvas.level.id);
  }, follows ?? null);
}

/** Views a level of a Scene (canvas only), controlling the given tokens as it draws, and waits for the canvas to show it. */
export async function viewLevel(seat, sceneId, levelId, controlledTokens) {
  // Scene#view does nothing but warn while the canvas is loading.
  await seat.waitForFunction(() => !canvas.loading);
  await seat.evaluate(({ sceneId, levelId, controlledTokens }) => {
    const state = globalThis.jdrView = { error: null };
    game.scenes.get(sceneId).view({ level: levelId, ...(controlledTokens && { controlledTokens }) })
      .catch(error => { state.error = String(error?.stack ?? error); });
  }, { sceneId, levelId, controlledTokens });
  await seat.waitForFunction(({ sceneId, levelId }) => globalThis.jdrView.error
    || (canvas.ready && !canvas.loading && !globalThis.jdrDraws && canvas.scene?.id === sceneId && canvas.level?.id === levelId),
  { sceneId, levelId });
  assert.equal(await seat.evaluate(() => globalThis.jdrView.error), null, "the level is viewed");
}

/**
 * Starts a token's walk and returns at once: a prompt pauses it, so its end is read from the token. The promise stays in
 * the page with its error kept, for moveError.
 */
export async function startMove(seat, { sceneId, tokenId, target }) {
  await seat.evaluate(({ sceneId, tokenId, target }) => {
    const token = game.scenes.get(sceneId).tokens.get(tokenId);
    const state = globalThis.jdrMove = { error: null };
    state.promise = token.move({ x: target[0], y: target[1], action: "walk" }, { constrainOptions: { ignoreWalls: true, ignoreCost: true }, animate: false })
      .catch(error => { state.error = String(error?.stack ?? error); });
  }, { sceneId, tokenId, target });
}

/** The error of the last walk, or null. */
export const moveError = seat => seat.evaluate(() => globalThis.jdrMove?.error ?? null);

/**
 * Sight between a hall and its gallery from a player's seat: each sees the other, and the one at the railing does not
 * see through the floor under its feet, nor is seen through it. `spots` is hallSpots' answer.
 */
export async function hallSight({ page, player, sceneId, carte, actorId, spots }) {
  const saved = await inPage(page, async sceneId => {
    const scene = game.scenes.get(sceneId), { darknessLevel, globalLight } = scene.toObject().environment;
    await scene.activate();
    await scene.update({ "environment.darknessLevel": 0, "environment.globalLight.enabled": true });
    return { darknessLevel, enabled: globalLight.enabled };
  }, sceneId);
  const { upper, lower, hall, rail } = spots, pad = carte.grid.paddingCells;
  const rows = [];
  try {
    for (const [name, watcher, target, expected] of [
      ["the gallery sees the hall", [upper, rail], [lower, hall], true], ["the hall sees the gallery", [lower, hall], [upper, rail], true],
      ["the gallery does not see under its floor", [upper, rail], [lower, rail], false],
      ["under the floor, the gallery is not seen", [lower, rail], [upper, rail], false],
    ]) {
      const { tokenId, targetId, levelId } = await inPage(page, async ({ sceneId, actorId, pad, places }) => {
        const scene = game.scenes.get(sceneId), size = scene.grid.size, rect = scene.dimensions.sceneRect;
        await scene.deleteEmbeddedDocuments("Token", scene.tokens.map(t => t.id));
        const made = await scene.createEmbeddedDocuments("Token", places.map(([order, [x, y]], i) => {
          const level = scene.levels.contents.find(l => l.sort === order);
          return { name: i ? "Target" : "Watcher", ...(!i && { actorId }), sight: { enabled: !i }, width: 1, height: 1, level: level.id,
            x: rect.x + (x + pad) * size, y: rect.y + (y + pad) * size, elevation: level.elevation.base };
        }));
        // By name: the created documents do not always come back in the order asked.
        const [tokenId, targetId] = ["Watcher", "Target"].map(name => made.find(t => t.name === name).id);
        return { tokenId, targetId, levelId: scene.tokens.get(tokenId)._source.level };
      }, { sceneId, actorId, pad, places: [watcher, target].map(([index, cell]) => [carte.levels[index].order, cell]) });
      await player.waitForFunction(({ sceneId, tokenId }) => game.scenes.get(sceneId)?.tokens.get(tokenId), { sceneId, tokenId });
      await calm(player);
      if (await player.evaluate(() => canvas.level?.id) !== levelId) await viewLevel(player, sceneId, levelId, [tokenId]);
      // Read once the only vision source is the watcher's, refreshed: a token just made can keep its first visibility,
      // and a control taken while the floor is still settling can be lost, so it is taken again until it holds.
      await player.waitForFunction(id => {
        const token = canvas.tokens.get(id), active = [...canvas.effects.visionSources].filter(source => source.active);
        if (token && !token.controlled) token.control({ releaseOthers: true });
        return active.length === 1 && active[0].object === token && active[0].level === canvas.level;
      }, tokenId);
      await player.evaluate(() => canvas.perception.update({ initializeVision: true, refreshVision: true }, true));
      await player.waitForTimeout(1000);
      const seen = await player.evaluate(id => { const token = canvas.tokens.get(id); return Boolean(token?.visible && token.isVisible); }, targetId);
      rows.push({ name, expected, seen });
    }
  } finally {
    await inPage(page, async ({ sceneId, saved }) => {
      const scene = game.scenes.get(sceneId);
      await scene.deleteEmbeddedDocuments("Token", scene.tokens.map(t => t.id));
      await scene.update({ "environment.darknessLevel": saved.darknessLevel, "environment.globalLight.enabled": saved.enabled });
    }, { sceneId, saved });
  }
  return rows;
}
