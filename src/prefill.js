/** @typedef {import("./types.js").ExerciseKind} ExerciseKind */
/** @typedef {import("./types.js").GymSet} GymSet */
/** @typedef {{ weight_kg: number | null, reps: number | null, duration_sec: number | null }} Prefill */

/**
 * Values to pre-fill the next set's inputs with.
 *
 * Source: the set with the same number last time (`lastSets[todaySets.length]`); else the last
 * set done today; else the last set from last time; else nothing. Both lists are in position
 * order. Fields that do not apply to `kind` are always null.
 *
 * @param {ExerciseKind} kind
 * @param {GymSet[]} todaySets
 * @param {GymSet[]} lastSets
 * @returns {Prefill}
 */
export function prefillSet(kind, todaySets, lastSets) {
  const src = prefillSource(todaySets, lastSets);
  if (!src) return { weight_kg: null, reps: null, duration_sec: null };
  if (kind === "time") return { weight_kg: null, reps: null, duration_sec: src.duration_sec };
  if (kind === "reps") return { weight_kg: null, reps: src.reps, duration_sec: null };
  return { weight_kg: src.weight_kg, reps: src.reps, duration_sec: null };
}

/**
 * The set the next set's inputs are copied from (see prefillSet), or null.
 * @param {GymSet[]} todaySets
 * @param {GymSet[]} lastSets
 * @returns {GymSet | null}
 */
export function prefillSource(todaySets, lastSets) {
  return lastSets[todaySets.length] ?? todaySets.at(-1) ?? lastSets.at(-1) ?? null;
}

/**
 * A bare-bar set: no weight, comment "гриф" (shown as "гр/10").
 * @param {GymSet | null | undefined} s
 */
export function isBarSet(s) {
  return !!s && s.weight_kg === null && s.comment === "гриф";
}

/**
 * The comment to save with a set: the bare-bar marker "гриф" is dropped once the set has a
 * weight, so it never labels a weighted set. (Not named setComment: views use that name for a
 * useState setter, which would shadow it.)
 * @param {string | null} comment
 * @param {number | null} weight_kg
 * @returns {string | null}
 */
export function commentFor(comment, weight_kg) {
  return weight_kg !== null && comment === "гриф" ? null : comment;
}

/**
 * The set the set editor saves: the parsed numbers and the typed comment (trimmed, "" -> null,
 * a stale "гриф" dropped once there is a weight).
 * @param {GymSet} set the set being edited
 * @param {{ weight_kg: number | null, reps: number | null, duration_sec: number | null }} fields
 * @param {string} commentText the comment input as typed
 * @returns {GymSet}
 */
export function editedSet(set, fields, commentText) {
  const text = commentText.trim() || null;
  return {
    ...set,
    weight_kg: fields.weight_kg,
    reps: fields.reps,
    duration_sec: fields.duration_sec,
    comment: commentFor(text, fields.weight_kg),
  };
}

/**
 * New prefill values, except the fields the user has typed into since the last save.
 * @template {Record<string, string>} V
 * @param {V} current
 * @param {V} fresh
 * @param {Set<string>} touched
 * @returns {V}
 */
export function mergePrefill(current, fresh, touched) {
  /** @type {Record<string, string>} */
  const out = { ...fresh };
  for (const k of touched) if (k in current) out[k] = current[k];
  return /** @type {V} */ (out);
}
