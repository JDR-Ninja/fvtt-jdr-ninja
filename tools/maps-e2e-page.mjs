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
