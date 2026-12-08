// Rules for letting server responses into the local state, and for what the cache must keep.
// Pure, so they are unit-tested.

/** @typedef {import("./types.js").Bootstrap} Bootstrap */
/** @typedef {import("./types.js").Workout} Workout */
/** @typedef {import("./store.js").State} State */
/**
 * @typedef {{
 *   bootstrap: Bootstrap | null,
 *   bootstrapDate: string | null,
 *   workout: Workout | null,
 *   local: Workout[],
 * }} Cache
 */

/**
 * A response may replace local data only if the queue was empty when its request started,
 * nothing was dispatched while it was in flight (`startRev === rev`), and the queue is still
 * empty. Otherwise the server may not have seen every local change yet.
 * @param {number} startRev mutation counter when the request started
 * @param {number} rev mutation counter now
 * @param {number} queuedAtStart queue size when the request started
 * @param {number} queuedNow queue size now
 */
export function isFresh(startRev, rev, queuedAtStart, queuedNow) {
  return queuedAtStart === 0 && startRev === rev && queuedNow === 0;
}

/**
 * The local workout for a date: `preferId` first (bootstrap.today when it is for that date),
 * else any known workout on that date.
 * @param {Map<string, Workout>} known
 * @param {string} date
 * @param {string | null} [preferId]
 * @returns {Workout | null}
 */
export function localFor(known, date, preferId = null) {
  const preferred = preferId ? known.get(preferId) : undefined;
  if (preferred && preferred.date === date) return preferred;
  for (const w of known.values()) if (w.date === date) return w;
  return null;
}

/**
 * Keeps bootstrap.today equal to the open workout, but only when that workout is for the
 * bootstrap's own date (`bootDate`). A workout started on another date never lands there.
 * @param {State} state
 * @param {{ past: boolean, bootDate: string | null }} opts `past`: a History day is open
 * @returns {State}
 */
export function settleState(state, { past, bootDate }) {
  const b = state.bootstrap;
  const w = state.workout;
  if (!b || !w || b.today === w || w.date !== bootDate) return state;
  if (past && w.id !== b.today?.id) return state;
  return { ...state, bootstrap: { ...b, today: w } };
}

/**
 * Merges a bootstrap response for `date` (the Today-tab date). Afterwards the bootstrap
 * belongs to `date`, so its `today` is the workout for `date`.
 *
 * - fresh: taken whole; the open workout becomes `b.today` unless a past day is open.
 * - not fresh: the local catalog stays (it may hold unsent edits). `today` is the local workout
 *   for `date` if there is one (`local`), else the server's `b.today`, so the user opens the
 *   existing workout instead of starting a second one on that date.
 *
 * @param {State} state
 * @param {Bootstrap} b
 * @param {{ date: string, past: boolean, fresh: boolean, local: Workout | null }} opts
 * @returns {State}
 */
export function mergeBootstrap(state, b, { date, past, fresh, local }) {
  if (fresh) return { bootstrap: b, workout: past ? state.workout : b.today };
  const today = local && local.date === date ? local : b.today;
  const base = state.bootstrap ?? b;
  return {
    bootstrap: { ...base, today, suggestions: b.suggestions },
    workout: past ? state.workout : today,
  };
}

/**
 * What goes to `gym.cache.v1`. Besides the bootstrap and the open workout, every workout with
 * unsent ops (`dirty`) is kept, so after a reload none of them is hidden behind a start screen.
 * @param {State} state
 * @param {string | null} bootDate
 * @param {Map<string, Workout>} known
 * @param {Set<string>} dirty
 * @returns {Cache}
 */
export function cacheSnapshot(state, bootDate, known, dirty) {
  const local = [];
  for (const id of dirty) {
    const w = known.get(id);
    if (w) local.push(w);
  }
  return { bootstrap: state.bootstrap, bootstrapDate: bootDate, workout: state.workout, local };
}

/**
 * Rebuilds the session from the cache for the Today-tab `date`.
 * @param {Partial<Cache> | null} cache
 * @param {string} date
 * @param {number} queued queue size at boot: the cached local workouts are dirty while > 0
 * @returns {{ state: State, known: Map<string, Workout>, dirty: Set<string>,
 *   bootDate: string | null }}
 */
export function restoreCache(cache, date, queued) {
  const bootstrap = cache?.bootstrap ?? null;
  // Caches written before bootstrapDate existed: today's own date is the best guess.
  const bootDate = cache?.bootstrapDate ?? bootstrap?.today?.date ?? null;
  /** @type {Map<string, Workout>} */
  const known = new Map();
  /** @type {Set<string>} */
  const dirty = new Set();
  for (const w of cache?.local ?? []) {
    known.set(w.id, w);
    if (queued > 0) dirty.add(w.id);
  }
  for (const w of [bootstrap?.today, cache?.workout]) {
    if (w && !known.has(w.id)) known.set(w.id, w);
  }
  const preferId = bootDate === date ? bootstrap?.today?.id ?? null : null;
  return { state: { bootstrap, workout: localFor(known, date, preferId) }, known, dirty, bootDate };
}

/**
 * Known workouts worth keeping when the queue is empty: only the live ones (open workout and
 * bootstrap.today). Drops leftovers such as an optimistic change whose op was rejected.
 * @param {Map<string, Workout>} known
 * @param {State} state
 * @returns {Map<string, Workout>}
 */
export function pruneKnown(known, state) {
  const keep = new Set([state.workout?.id, state.bootstrap?.today?.id]);
  return new Map([...known].filter(([id]) => keep.has(id)));
}
