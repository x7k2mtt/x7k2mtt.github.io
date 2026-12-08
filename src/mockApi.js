// In-memory stand-in for gym-api, used with ?mock=1 outside Telegram. Same interface as
// createApi; data is shaped like the Notion import. The database lives in `storage` (the app
// passes sessionStorage) so a reload in the same tab keeps the queue, cache and data consistent.
// While the browser is offline every call rejects like a failed fetch.
//
// Test knobs (browser checks only), set on globalThis:
// - gymMockFailOps: POST /ops fails like a network error, so ops stay queued;
// - gymMockFailBootstrap: GET /bootstrap answers 503 while the browser is online.

import { ApiError } from "./api.js";

/** @typedef {import("./types.js").Bootstrap} Bootstrap */
/** @typedef {import("./types.js").Exercise} Exercise */
/** @typedef {import("./types.js").GymSet} GymSet */
/** @typedef {import("./types.js").MuscleGroup} MuscleGroup */
/** @typedef {import("./types.js").Op} Op */
/** @typedef {import("./types.js").OpResult} OpResult */
/** @typedef {import("./types.js").Workout} Workout */
/** @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} StorageLike */
/**
 * @typedef {{
 *   groups: MuscleGroup[],
 *   exercises: Exercise[],
 *   workouts: Array<Workout & { created_at: number }>,
 * }} Db
 */

const KEY = "gym.mock.db.v1";
const LATENCY_MS = 120;

const GROUPS = ["Грудь", "Спина", "Плечи", "Руки", "Ноги", "Ягодицы", "Кор"];

/** Catalog from supabase/migrations/0013_gym_seed.sql: [name, kind, groups]. */
const CATALOG = /** @type {Array<[string, import("./types.js").ExerciseKind, string[]]>} */ ([
  ["Подтягивания", "reps", ["Спина", "Руки"]],
  ["Тяга верхнего блока", "weight_reps", ["Спина", "Руки"]],
  ["Тяга к лицу", "weight_reps", ["Плечи", "Спина"]],
  ["Шраги", "weight_reps", ["Спина", "Плечи"]],
  ["Разводка плеч гантелями", "weight_reps", ["Плечи"]],
  ["Разводка плеч в тренажёре", "weight_reps", ["Плечи"]],
  ["Отведение плеча (блок)", "weight_reps", ["Плечи"]],
  ["Жим гантелей на наклонной", "weight_reps", ["Грудь", "Плечи", "Руки"]],
  ["Жим плеч в тренажёре", "weight_reps", ["Плечи", "Руки"]],
  ["Тяга на трицепс (канат)", "weight_reps", ["Руки"]],
  ["Подъём гантелей на бицепс", "weight_reps", ["Руки"]],
  ["Сгибание ног", "weight_reps", ["Ноги"]],
  ["Разгибание ног", "weight_reps", ["Ноги"]],
  ["Присед", "weight_reps", ["Ноги", "Ягодицы"]],
  ["Ягодичный мост", "weight_reps", ["Ягодицы", "Ноги"]],
  ["Пресс в тренажёре", "weight_reps", ["Кор"]],
  ["Пресс без веса", "reps", ["Кор"]],
  ["Планка", "time", ["Кор"]],
]);

/**
 * Day templates: exercise name and its sets as [weight, reps] / reps / seconds, written like the
 * Notion notes. `null` weight with comment "гриф" is the bare bar.
 */
const PULL = [
  ["Подтягивания", [8, 7, 7]],
  ["Тяга верхнего блока", [[41, 12], [45, 10], [45, 10]]],
  ["Тяга к лицу", [[23, 12], [36, 11], [36, 11]]],
  ["Шраги", [[null, 15], [20, 12], [20, 12]]],
  ["Подъём гантелей на бицепс", [[10, 12], [12, 10], [12, 9]]],
];
const PUSH = [
  ["Жим гантелей на наклонной", [[14, 10], [16, 10], [16, 8]]],
  ["Жим плеч в тренажёре", [[30, 12], [35, 10], [35, 9]]],
  ["Разводка плеч гантелями", [[6, 12], [8, 11], [8, 10]]],
  ["Тяга на трицепс (канат)", [[18, 12], [16, 12], [16, 11]]],
  ["Пресс в тренажёре", [[23, 16], [23, 15]]],
  ["Планка", [45, 40]],
];
const NOTES = ["пульс 150 в конце", null, "спал 6 ч, тяжело", null, null, "плечо слегка ноет"];

/** @param {string} date YYYY-MM-DD @param {number} days @returns {string} */
function addDays(date, days) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Device-local YYYY-MM-DD. */
function today() {
  const d = new Date();
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** @returns {Db} 14 past workouts, alternating Pull and Push every 2-3 days. */
function seed() {
  const id = () => crypto.randomUUID();
  const groups = GROUPS.map((name, position) => ({ id: id(), name, position }));
  const groupId = new Map(groups.map((g) => [g.name, g.id]));
  const exercises = CATALOG.map(([name, kind, gs]) => ({
    id: id(),
    name,
    kind,
    archived: false,
    group_ids: gs.map((g) => /** @type {string} */ (groupId.get(g))),
  }));
  const byName = new Map(exercises.map((e) => [e.name, e]));

  /** @type {Db["workouts"]} */
  const workouts = [];
  let date = addDays(today(), -2);
  for (let i = 0; i < 14; i++) {
    const template = i % 2 === 0 ? PULL : PUSH;
    // Older workouts were a little lighter: one kg less per two sessions back.
    const minus = Math.floor(i / 2);
    const exs = template.map(([name, sets], position) => {
      const ex = /** @type {Exercise} */ (byName.get(/** @type {string} */ (name)));
      return {
        id: id(),
        exercise_id: ex.id,
        position,
        last_time: null,
        sets: /** @type {any[]} */ (sets).map((s, n) => {
          /** @type {GymSet} */
          const set = {
            id: id(),
            position: n,
            weight_kg: null,
            reps: null,
            duration_sec: null,
            comment: null,
          };
          if (ex.kind === "time") set.duration_sec = s;
          else if (ex.kind === "reps") set.reps = Math.max(1, s - (i > 6 ? 1 : 0));
          else {
            set.weight_kg = s[0] === null ? null : Math.max(1, s[0] - minus);
            set.comment = s[0] === null ? "гриф" : null;
            set.reps = s[1];
          }
          if (i === 0 && position === 2 && n === 2) set.comment = "последний через силу";
          return set;
        }),
      };
    });
    workouts.push({
      id: id(),
      date,
      note: NOTES[i % NOTES.length],
      finished_at: `${date}T19:30:00.000Z`,
      created_at: Date.parse(`${date}T18:00:00Z`),
      exercises: exs,
    });
    date = addDays(date, i % 3 === 2 ? -3 : -2);
  }
  return { groups, exercises, workouts };
}

/**
 * @param {{ storage?: StorageLike | null }} [opts]
 */
export function createMockApi({ storage } = {}) {
  /** @type {Db} */
  const db = load();

  /** @returns {Db} */
  function load() {
    try {
      const raw = storage?.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch {
      // fall through to a fresh seed
    }
    const fresh = seed();
    save(fresh);
    return fresh;
  }

  /** @param {Db} value */
  function save(value) {
    try {
      storage?.setItem(KEY, JSON.stringify(value));
    } catch {
      // in-memory only
    }
  }

  /**
   * Resolves like a network call: after a short delay, a deep copy, or a rejection when offline.
   * @template T
   * @param {() => T} fn
   * @returns {Promise<T>}
   */
  function call(fn) {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          reject(new TypeError("Failed to fetch"));
          return;
        }
        try {
          resolve(structuredClone(fn()));
        } catch (e) {
          reject(e);
        }
      }, LATENCY_MS);
    });
  }

  /** Newest first, ties by creation. */
  const newestFirst = () =>
    [...db.workouts].sort((a, b) =>
      a.date === b.date ? b.created_at - a.created_at : a.date < b.date ? 1 : -1
    );

  /**
   * Like the server: every exercise carries its catalog name and kind (archived ones too).
   * @param {Workout & { created_at?: number }} w
   * @returns {Workout}
   */
  function dto(w) {
    const { created_at: _c, ...rest } = w;
    return {
      ...rest,
      exercises: [...rest.exercises].sort((a, b) => a.position - b.position).map((x) => {
        const ex = db.exercises.find((e) => e.id === x.exercise_id);
        return {
          ...x,
          sets: [...x.sets].sort((a, b) => a.position - b.position),
          last_time: null,
          exercise_name: ex?.name ?? "",
          exercise_kind: ex?.kind ?? "weight_reps",
        };
      }),
    };
  }

  /** @param {string} exerciseId @param {string | null} before @param {number} limit */
  function sessions(exerciseId, before, limit) {
    return newestFirst()
      .filter((w) => (before === null || w.date < before))
      .filter((w) => w.exercises.some((x) => x.exercise_id === exerciseId))
      .slice(0, limit)
      .map((w) => ({
        workout_id: w.id,
        date: w.date,
        sets: dto(w).exercises.filter((x) => x.exercise_id === exerciseId).flatMap((x) => x.sets),
      }));
  }

  /** @param {Workout} w @returns {Workout} */
  function withLastTime(w) {
    const out = dto(w);
    for (const x of out.exercises) {
      const [prev] = sessions(x.exercise_id, w.date, 1);
      x.last_time = prev ? { date: prev.date, sets: prev.sets } : null;
    }
    return out;
  }

  /** @param {number | null | undefined} limit */
  const clampLimit = (limit) => Math.min(30, Math.max(1, Math.trunc(limit ?? 10)));

  /** @param {string} id */
  const findWex = (id) => {
    for (const w of db.workouts) {
      const x = w.exercises.find((e) => e.id === id);
      if (x) return { w, x };
    }
    return null;
  };

  /** @param {string} error @returns {OpResult} */
  const permanent = (error) => ({ ok: false, permanent: true, error });

  /** @param {Op} op @returns {OpResult} */
  function apply(op) {
    switch (op.op) {
      case "workout.upsert": {
        const w = db.workouts.find((x) => x.id === op.id);
        if (w) {
          w.date = op.date;
          if (op.note !== undefined) w.note = op.note;
        } else {
          db.workouts.push({
            id: op.id,
            date: op.date,
            note: op.note ?? null,
            finished_at: null,
            created_at: Date.now(),
            exercises: [],
          });
        }
        return { ok: true };
      }
      case "workout.delete": {
        // Exercises and sets go with it; deleting a missing workout is still ok.
        db.workouts = db.workouts.filter((x) => x.id !== op.id);
        return { ok: true };
      }
      case "workout.finish": {
        const w = db.workouts.find((x) => x.id === op.id);
        if (!w) return permanent("not_found");
        w.finished_at ??= new Date().toISOString();
        return { ok: true };
      }
      case "wex.upsert": {
        const w = db.workouts.find((x) => x.id === op.workout_id);
        if (!w) return permanent("not_found");
        const old = w.exercises.find((x) => x.id === op.id);
        if (old) Object.assign(old, { exercise_id: op.exercise_id, position: op.position });
        else {
          w.exercises.push({
            id: op.id,
            exercise_id: op.exercise_id,
            position: op.position,
            sets: [],
            last_time: null,
            exercise_name: "",
            exercise_kind: "weight_reps",
          });
        }
        return { ok: true };
      }
      case "wex.delete": {
        const found = findWex(op.id);
        if (found) found.w.exercises = found.w.exercises.filter((x) => x.id !== op.id);
        return { ok: true };
      }
      case "set.upsert": {
        const hasComment = typeof op.comment === "string" && op.comment.trim() !== "";
        if (op.weight_kg == null && op.reps == null && op.duration_sec == null && !hasComment) {
          return permanent("empty_set");
        }
        const found = findWex(op.workout_exercise_id);
        if (!found) return permanent("not_found");
        const { id, position, weight_kg, reps, duration_sec, comment } = op;
        const set = { id, position, weight_kg, reps, duration_sec, comment };
        const i = found.x.sets.findIndex((s) => s.id === op.id);
        if (i < 0) found.x.sets.push(set);
        else found.x.sets[i] = set;
        return { ok: true };
      }
      case "set.delete": {
        for (const w of db.workouts) {
          for (const x of w.exercises) x.sets = x.sets.filter((s) => s.id !== op.id);
        }
        return { ok: true };
      }
      case "exercise.upsert": {
        const name = op.name.trim();
        if (!name) return permanent("empty_name");
        if (db.exercises.some((e) => e.id !== op.id && e.name === name)) {
          return permanent("duplicate_name");
        }
        const ex = { ...op, name, group_ids: [...op.group_ids] };
        delete (/** @type {any} */ (ex)).op;
        const i = db.exercises.findIndex((e) => e.id === op.id);
        if (i < 0) db.exercises.push(/** @type {Exercise} */ (ex));
        else db.exercises[i] = /** @type {Exercise} */ (ex);
        return { ok: true };
      }
      case "group.upsert": {
        const name = op.name.trim();
        if (!name) return permanent("empty_name");
        if (db.groups.some((g) => g.id !== op.id && g.name === name)) {
          return permanent("duplicate_name");
        }
        const g = { id: op.id, name, position: op.position };
        const i = db.groups.findIndex((x) => x.id === op.id);
        if (i < 0) db.groups.push(g);
        else db.groups[i] = g;
        return { ok: true };
      }
      default:
        return permanent("bad_op");
    }
  }

  return {
    /** @param {string} date @param {string} [today] @returns {Promise<Bootstrap>} */
    bootstrap: (date, today) =>
      call(() => {
        if (/** @type {any} */ (globalThis).gymMockFailBootstrap) {
          throw new ApiError(503, "mock: bootstrap unavailable");
        }
        const staleBefore = today && today < date ? today : date;
        for (const w of db.workouts) {
          if (w.date < staleBefore && w.finished_at === null) {
            w.finished_at = new Date().toISOString();
          }
        }
        save(db);
        const ordered = newestFirst();
        const current = ordered.find((w) => w.date === date);
        const archived = new Set(db.exercises.filter((e) => e.archived).map((e) => e.id));
        const seen = new Set();
        /** @type {import("./types.js").WorkoutCard[]} */
        const suggestions = [];
        for (const w of ordered.filter((x) => x.date < date)) {
          if (suggestions.length >= 2) break;
          const ids = [
            ...new Set(
              [...w.exercises].sort((a, b) => a.position - b.position).map((x) => x.exercise_id)
                .filter((id) => !archived.has(id)),
            ),
          ];
          const key = [...ids].sort().join(",");
          if (!ids.length || seen.has(key)) continue;
          seen.add(key);
          suggestions.push({ id: w.id, date: w.date, exercise_ids: ids });
        }
        return {
          groups: [...db.groups].sort((a, b) => a.position - b.position),
          exercises: db.exercises,
          today: current ? withLastTime(current) : null,
          suggestions,
        };
      }),

    /** @param {string} id @returns {Promise<Workout>} */
    workout: (id) =>
      call(() => {
        const w = db.workouts.find((x) => x.id === id);
        if (!w) throw new ApiError(404, "not found");
        return withLastTime(w);
      }),

    /**
     * @param {string | null} [before]
     * @param {number | null} [limit]
     * @returns {Promise<{ items: Workout[] }>}
     */
    history: (before, limit) =>
      call(() => ({
        items: newestFirst()
          .filter((w) => !before || w.date < before)
          .slice(0, clampLimit(limit))
          .map(dto),
      })),

    /**
     * @param {string} id
     * @param {string | null} [before]
     * @param {number | null} [limit]
     */
    exerciseHistory: (id, before, limit) =>
      call(() => ({ items: sessions(id, before ?? null, clampLimit(limit)) })),

    /** @param {Op[]} ops @returns {Promise<{ results: OpResult[] }>} */
    sendOps: (ops) =>
      call(() => {
        // Test knob: keeps ops queued while other calls still answer (browser checks only).
        if (/** @type {any} */ (globalThis).gymMockFailOps) throw new TypeError("Failed to fetch");
        const results = ops.map(apply);
        save(db);
        return { results };
      }),
  };
}
