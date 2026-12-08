/** @typedef {import("./types.js").Bootstrap} Bootstrap */
/** @typedef {import("./types.js").Exercise} Exercise */
/** @typedef {import("./types.js").GymSet} GymSet */
/** @typedef {import("./types.js").Op} Op */
/** @typedef {import("./types.js").Workout} Workout */
/** @typedef {import("./types.js").WorkoutCard} WorkoutCard */
/** @typedef {import("./types.js").WorkoutExercise} WorkoutExercise */
/** @typedef {{ bootstrap: Bootstrap | null, workout: Workout | null }} State */

/** @returns {string} a random v4 UUID */
export function uuid() {
  return crypto.randomUUID();
}

/**
 * @template {{ position: number }} T
 * @param {T[]} items
 * @returns {T[]}
 */
function byPosition(items) {
  return [...items].sort((a, b) => a.position - b.position);
}

/**
 * Insert `item` or replace the element with the same id (keeping its slot).
 * @template {{ id: string }} T
 * @param {T[]} items
 * @param {T} item
 * @returns {T[]}
 */
function upsertById(items, item) {
  const i = items.findIndex((x) => x.id === item.id);
  if (i < 0) return [...items, item];
  return items.map((x, j) => (j === i ? item : x));
}

/**
 * @param {State} state
 * @param {(w: Workout) => Workout} fn returns the same object when nothing changes
 * @returns {State}
 */
function withWorkout(state, fn) {
  if (!state.workout) return state;
  const next = fn(state.workout);
  return next === state.workout ? state : { ...state, workout: next };
}

/**
 * @param {Workout} w
 * @param {(e: WorkoutExercise) => WorkoutExercise} fn
 * @returns {Workout}
 */
function mapExercises(w, fn) {
  let touched = false;
  const exercises = w.exercises.map((e) => {
    const n = fn(e);
    if (n !== e) touched = true;
    return n;
  });
  return touched ? { ...w, exercises } : w;
}

/**
 * Optimistically apply one op to the local state. Pure: returns new objects, never mutates.
 * Ops that refer to something not in the current workout leave it unchanged.
 *
 * @param {State} state
 * @param {Op} op
 * @returns {State}
 */
export function applyOp(state, op) {
  switch (op.op) {
    case "workout.upsert": {
      const w = state.workout;
      if (!w || w.id !== op.id) {
        return {
          ...state,
          workout: {
            id: op.id,
            date: op.date,
            note: op.note ?? null,
            finished_at: null,
            exercises: [],
          },
        };
      }
      const next = { ...w, date: op.date };
      if ("note" in op) next.note = op.note ?? null;
      return { ...state, workout: next };
    }

    case "workout.finish":
      return withWorkout(
        state,
        (w) =>
          w.id !== op.id || w.finished_at !== null
            ? w
            : { ...w, finished_at: new Date().toISOString() },
      );

    case "workout.delete": {
      const today = state.bootstrap?.today;
      const dropToday = !!state.bootstrap && today?.id === op.id;
      if (state.workout?.id !== op.id && !dropToday) return state;
      return {
        bootstrap: dropToday && state.bootstrap
          ? { ...state.bootstrap, today: null }
          : state.bootstrap,
        workout: state.workout?.id === op.id ? null : state.workout,
      };
    }

    case "wex.upsert":
      return withWorkout(state, (w) => {
        if (op.workout_id !== w.id) return w;
        const old = w.exercises.find((e) => e.id === op.id);
        // Name and kind for showing it without the catalog later: from the catalog when it is
        // loaded, else whatever the previous copy had.
        const ex = state.bootstrap?.exercises.find((e) => e.id === op.exercise_id);
        const same = old && old.exercise_id === op.exercise_id;
        /** @type {WorkoutExercise} */
        const wex = {
          id: op.id,
          exercise_id: op.exercise_id,
          position: op.position,
          sets: old ? old.sets : [],
          last_time: old ? old.last_time : null,
          exercise_name: ex?.name ?? (same ? old.exercise_name : "") ?? "",
          exercise_kind: ex?.kind ?? (same ? old.exercise_kind : "weight_reps") ??
            "weight_reps",
        };
        return { ...w, exercises: byPosition(upsertById(w.exercises, wex)) };
      });

    case "wex.delete":
      return withWorkout(state, (w) => {
        if (!w.exercises.some((e) => e.id === op.id)) return w;
        return { ...w, exercises: w.exercises.filter((e) => e.id !== op.id) };
      });

    case "set.upsert":
      return withWorkout(state, (w) =>
        mapExercises(w, (e) => {
          if (e.id !== op.workout_exercise_id) return e;
          /** @type {GymSet} */
          const set = {
            id: op.id,
            position: op.position,
            weight_kg: op.weight_kg,
            reps: op.reps,
            duration_sec: op.duration_sec,
            comment: op.comment,
          };
          return { ...e, sets: byPosition(upsertById(e.sets, set)) };
        }));

    case "set.delete":
      return withWorkout(
        state,
        (w) =>
          mapExercises(
            w,
            (e) =>
              e.sets.some((s) => s.id === op.id)
                ? { ...e, sets: e.sets.filter((s) => s.id !== op.id) }
                : e,
          ),
      );

    case "exercise.upsert": {
      if (!state.bootstrap) return state;
      /** @type {Exercise} */
      const ex = {
        id: op.id,
        name: op.name,
        kind: op.kind,
        archived: op.archived,
        group_ids: [...op.group_ids],
      };
      return {
        ...state,
        bootstrap: { ...state.bootstrap, exercises: upsertById(state.bootstrap.exercises, ex) },
      };
    }

    case "group.upsert": {
      if (!state.bootstrap) return state;
      const g = { id: op.id, name: op.name, position: op.position };
      return {
        ...state,
        bootstrap: { ...state.bootstrap, groups: upsertById(state.bootstrap.groups, g) },
      };
    }

    default:
      return state;
  }
}

/**
 * True once any exercise of the workout has a set: then it is deleted, not cancelled.
 * @param {Workout} w
 */
export function hasSets(w) {
  return w.exercises.some((e) => e.sets.length > 0);
}

/**
 * applyOp for edits (everything except starting a workout). A `workout.upsert` only touches a
 * workout already in the state, the open one or bootstrap.today, and never replaces the open
 * workout: a note saved late, after the user navigated elsewhere, must not wipe what is open.
 *
 * @param {State} state
 * @param {Op} op
 * @returns {State}
 */
export function applyEdit(state, op) {
  if (op.op !== "workout.upsert" || state.workout?.id === op.id) return applyOp(state, op);
  const today = state.bootstrap?.today;
  if (!state.bootstrap || !today || today.id !== op.id) return state;
  const next = applyOp({ bootstrap: null, workout: today }, op).workout;
  return { ...state, bootstrap: { ...state.bootstrap, today: next } };
}

/**
 * Ops that start a workout on `date`, optionally copying a previous workout's exercise list.
 * Archived and unknown exercises are skipped.
 *
 * @param {string} date YYYY-MM-DD
 * @param {WorkoutCard | null} card
 * @param {Map<string, Exercise>} exercisesById
 * @returns {Op[]}
 */
export function startFrom(date, card, exercisesById) {
  const id = uuid();
  /** @type {Op[]} */
  const ops = [{ op: "workout.upsert", id, date }];
  if (!card) return ops;
  let position = 0;
  for (const exercise_id of card.exercise_ids) {
    const ex = exercisesById.get(exercise_id);
    if (!ex || ex.archived) continue;
    ops.push({ op: "wex.upsert", id: uuid(), workout_id: id, exercise_id, position: position++ });
  }
  return ops;
}
