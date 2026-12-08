// setLabel / setsLabel mirror supabase/functions/_shared/gym/format.ts byte for byte, so the
// app shows the same strings as the bot summary and the /ask index.

/** @typedef {import("./types.js").ExerciseKind} ExerciseKind */
/** @typedef {import("./types.js").GymSet} GymSet */

const MONTHS = [
  "янв",
  "фев",
  "мар",
  "апр",
  "мая",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
];
// Indexed by Date#getUTCDay (0 = Sunday).
const WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const BAR = "гриф";
const SEP = " · ";

/** Number without trailing zeros: 17.5 -> "17.5", 20 -> "20". @param {number} v */
function num(v) {
  return String(Number(v));
}

/**
 * @param {GymSet} s
 * @param {ExerciseKind} kind
 * @returns {string} e.g. "14/10", "гр/10", "—/10", "30/—", "12", "45с"
 */
export function setLabel(s, kind) {
  if (kind === "reps") return s.reps === null ? "—" : num(s.reps);
  if (kind === "time") return s.duration_sec === null ? "—" : `${num(s.duration_sec)}с`;
  const w = s.weight_kg !== null ? num(s.weight_kg) : s.comment === BAR ? "гр" : "—";
  const reps = s.reps === null ? "—" : num(s.reps);
  return `${w}/${reps}`;
}

/**
 * @param {GymSet[]} sets
 * @param {ExerciseKind} kind
 * @returns {string} e.g. "14/10 · 14/11"
 */
export function setsLabel(sets, kind) {
  return sets.map((s) => setLabel(s, kind)).join(SEP);
}

/**
 * "2026-12-08" -> "Вт, 8 дек". Uses UTC components so the browser timezone cannot shift the day.
 * @param {string} date YYYY-MM-DD
 * @returns {string}
 */
export function dayLabel(date) {
  const [y, m, d] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${WEEKDAYS[weekday]}, ${d} ${MONTHS[m - 1]}`;
}

/**
 * The date to switch to: a day after `today` is clamped to `today` (no future workouts).
 * @param {string} date YYYY-MM-DD
 * @param {string} today YYYY-MM-DD
 * @returns {string}
 */
export function clampDate(date, today) {
  return date > today ? today : date;
}

const NUMBER_RE = /^\d+(\.\d+)?$/;

/**
 * Parses user input: trims, accepts a comma as the decimal separator.
 * @param {string} str
 * @returns {number | null} null for empty or invalid input
 */
export function parseNumber(str) {
  const s = String(str ?? "").trim().replace(",", ".");
  return NUMBER_RE.test(s) ? Number(s) : null;
}
