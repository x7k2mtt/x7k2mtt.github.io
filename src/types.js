// JSDoc mirrors of the gym-api DTOs (supabase/functions/_shared/gym/types.ts).
// Type-only module: it exports nothing at runtime.

/** @typedef {"weight_reps" | "reps" | "time"} ExerciseKind */
/** @typedef {{ id: string, name: string, position: number }} MuscleGroup */
/**
 * @typedef {{
 *   id: string, name: string, kind: ExerciseKind, archived: boolean, group_ids: string[]
 * }} Exercise
 */
/**
 * @typedef {{
 *   id: string, position: number, weight_kg: number | null, reps: number | null,
 *   duration_sec: number | null, comment: string | null
 * }} GymSet
 */
/** @typedef {{ date: string, sets: GymSet[] }} LastTime */
/**
 * @typedef {{
 *   id: string, exercise_id: string, position: number, sets: GymSet[],
 *   last_time: LastTime | null, exercise_name: string, exercise_kind: ExerciseKind
 * }} WorkoutExercise
 */
// exercise_name / exercise_kind come from the server (archived exercises included), so a day can
// be shown without the catalog. Optimistic copies fill them from the catalog when it is loaded;
// older cached copies may lack them, so readers fall back (see format.js wexName / wexKind).
/**
 * @typedef {{
 *   id: string, date: string, note: string | null, finished_at: string | null,
 *   exercises: WorkoutExercise[]
 * }} Workout
 */
/** @typedef {{ id: string, date: string, exercise_ids: string[] }} WorkoutCard */
/**
 * @typedef {{
 *   groups: MuscleGroup[], exercises: Exercise[], today: Workout | null,
 *   suggestions: WorkoutCard[]
 * }} Bootstrap
 */
/**
 * @typedef {(
 *   | { op: "workout.upsert", id: string, date: string, note?: string | null }
 *   | { op: "workout.finish", id: string }
 *   | { op: "workout.delete", id: string }
 *   | { op: "wex.upsert", id: string, workout_id: string, exercise_id: string, position: number }
 *   | { op: "wex.delete", id: string }
 *   | {
 *     op: "set.upsert", id: string, workout_exercise_id: string, position: number,
 *     weight_kg: number | null, reps: number | null, duration_sec: number | null,
 *     comment: string | null
 *   }
 *   | { op: "set.delete", id: string }
 *   | {
 *     op: "exercise.upsert", id: string, name: string, kind: ExerciseKind,
 *     group_ids: string[], archived: boolean
 *   }
 *   | { op: "group.upsert", id: string, name: string, position: number }
 * )} Op
 */
/** @typedef {{ ok: true } | { ok: false, permanent: boolean, error: string }} OpResult */

export {};
