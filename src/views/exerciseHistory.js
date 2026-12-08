import { html } from "../ui.js";
import { dayLabel, setsLabel } from "../format.js";
import { usePager } from "./parts.js";
import { setComments } from "./history.js";

/** @typedef {import("../types.js").Exercise} Exercise */
/** @typedef {import("../types.js").GymSet} GymSet */
/** @typedef {{ workout_id: string, date: string, sets: GymSet[] }} Session */

const PAGE = 10;

/**
 * One exercise by date, newest first. Online only.
 * @param {{
 *   api: { exerciseHistory: (id: string, before?: string | null, limit?: number | null) =>
 *     Promise<{ items: Session[] }> },
 *   exercise: Exercise,
 *   hidden: Set<string>,
 *   onBack: () => void,
 * }} props `hidden`: ids of workouts deleted here (the server may still list them for a while)
 */
export function ExerciseHistory({ api, exercise, hidden, onBack }) {
  const pager = usePager(async (/** @type {string | null} */ before) => {
    const { items } = await api.exerciseHistory(exercise.id, before, PAGE);
    return { items, next: items.length < PAGE ? null : items[items.length - 1].date };
  });
  const sessions = pager.items.filter((s) => !hidden.has(s.workout_id));

  return html`
    <section class="ex-history">
      <div class="bar">
        <button class="btn back" onClick=${onBack}>← Назад</button>
        <h1>${exercise.name}</h1>
      </div>
      ${sessions.length > 0 &&
        html`
          <div class="sessions">
            ${sessions.map((s) => {
              const comments = setComments(s.sets);
              return html`
                <div class="session" key=${s.workout_id}>
                  <span class="date">${dayLabel(s.date)}</span>
                  <span class="sets">${setsLabel(s.sets, exercise.kind)}</span>
                  ${comments && html`<div class="small">${comments}</div>`}
                </div>
              `;
            })}
          </div>
        `}
      ${pager.offline &&
        html`
          <div class="empty">
            <p>История доступна при подключении</p>
            <button class="btn" onClick=${pager.retry}>Повторить</button>
          </div>
        `}
      ${!pager.offline && pager.done && sessions.length === 0 &&
        html`<p class="hint empty">Ещё не делал</p>`}
      ${pager.loading && html`<p class="hint empty">Загрузка…</p>`}
      ${!pager.done && !pager.offline && html`<div class="sentinel" ref=${pager.sentinel}></div>`}
    </section>
  `;
}
