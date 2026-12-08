import { html } from "../ui.js";
import { dayLabel, setsLabel, wexKind, wexName } from "../format.js";
import { usePager } from "./parts.js";

/** @typedef {import("../types.js").Exercise} Exercise */
/** @typedef {import("../types.js").ExerciseKind} ExerciseKind */
/** @typedef {import("../types.js").Workout} Workout */
/** @typedef {import("../types.js").GymSet} GymSet */

const PAGE = 10;

/**
 * Set comments as small text: "2) через силу". The bare-bar marker is already in the label.
 * @param {GymSet[]} sets
 */
export function setComments(sets) {
  return sets
    .map((s, i) => (s.comment && s.comment !== "гриф" ? `${i + 1}) ${s.comment}` : null))
    .filter(Boolean)
    .join(" · ");
}

/**
 * All workouts by day, newest first, 10 per page, more on scroll. Online only.
 * @param {{
 *   api: { history: (before?: string | null, limit?: number | null) => Promise<{ items: Workout[] }> },
 *   exercisesById: Map<string, Exercise>,
 *   overrides: Map<string, Workout>,
 *   hidden: Set<string>,
 *   onOpenDay: (w: Workout) => void,
 *   onOpenExercise: (exerciseId: string, info?: { name: string, kind: ExerciseKind }) => void,
 * }} props `overrides`: local versions of workouts that may not have reached the server yet;
 *   `hidden`: ids of workouts deleted here (the server may still list them for a while)
 */
export function History({ api, exercisesById, overrides, hidden, onOpenDay, onOpenExercise }) {
  const pager = usePager(async (/** @type {string | null} */ before) => {
    const { items } = await api.history(before, PAGE);
    return { items, next: items.length < PAGE ? null : items[items.length - 1].date };
  });
  const seen = new Set();
  const days = pager.items.filter((w) => !hidden.has(w.id) && !seen.has(w.id) && seen.add(w.id))
    .map((w) => overrides.get(w.id) ?? w);

  return html`
    <section class="history">
      ${days.map((w) =>
        html`
          <article
            key=${w.id}
            class="day"
            role="button"
            tabindex="0"
            onClick=${() => onOpenDay(w)}
            onKeyDown=${(/** @type {KeyboardEvent} */ e) => e.key === "Enter" && onOpenDay(w)}
          >
            <h2>
              ${dayLabel(w.date)} ${!w.finished_at && html`<span class="hint tag">· идёт</span>`}
            </h2>
            <div class="day-card">
              ${w.exercises.map((x) => {
                const name = wexName(x, exercisesById);
                const kind = wexKind(x, exercisesById);
                const comments = setComments(x.sets);
                return html`
                  <div class="line" key=${x.id}>
                    <button
                      class="ex-link"
                      onClick=${(/** @type {Event} */ e) => {
                        e.stopPropagation();
                        onOpenExercise(x.exercise_id, { name, kind });
                      }}
                    >${name}</button>
                    <span class="sets">${setsLabel(x.sets, kind) || "—"}</span>
                    ${comments && html`<div class="small comments">${comments}</div>`}
                  </div>
                `;
              })}
              ${w.exercises.length === 0 && html`<div class="small">Без упражнений</div>`}
              ${w.note && html`<div class="small note-text">${w.note}</div>`}
            </div>
          </article>
        `
      )}
      ${pager.offline &&
        html`
          <div class="empty">
            <p>История доступна при подключении</p>
            <button class="btn" onClick=${pager.retry}>Повторить</button>
          </div>
        `}
      ${!pager.offline && pager.done && days.length === 0 &&
        html`<p class="hint empty">Тренировок пока нет</p>`}
      ${pager.loading && html`<p class="hint empty">Загрузка…</p>`}
      ${!pager.done && !pager.offline && html`<div class="sentinel" ref=${pager.sentinel}></div>`}
    </section>
  `;
}
