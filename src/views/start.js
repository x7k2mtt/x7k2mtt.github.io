import { html } from "../ui.js";
import { dayLabel } from "../format.js";

/** @typedef {import("../types.js").Bootstrap} Bootstrap */
/** @typedef {import("../types.js").Exercise} Exercise */
/** @typedef {import("../types.js").WorkoutCard} WorkoutCard */

/**
 * No workout on the chosen date yet: pick the date, start like a previous workout or empty.
 * @param {{
 *   date: string,
 *   today: string,
 *   bootstrap: Bootstrap | null,
 *   exercisesById: Map<string, Exercise>,
 *   check: "pending" | "ok" | "failed",
 *   onDate: (date: string) => void,
 *   onStart: (card: WorkoutCard | null) => void,
 * }} props `check`: whether the server was asked if `date` already has a workout. Starting
 *   waits for the answer, except offline («failed»), so a date never gets a second workout.
 */
export function Start({ date, today, bootstrap, exercisesById, check, onDate, onStart }) {
  const cards = bootstrap?.suggestions ?? [];
  const blocked = check === "pending";
  return html`
    <section class="start">
      <div class="date">
        <span>Дата</span>
        <input
          type="date"
          aria-label="Дата тренировки"
          value=${date}
          max=${today}
          onChange=${(/** @type {any} */ e) =>
            e.currentTarget.value && onDate(e.currentTarget.value)}
        />
        ${date !== today &&
          html`<button class="btn back" onClick=${() => onDate(today)}>К сегодня</button>`}
      </div>
      ${blocked && html`<p class="hint">Проверяю дату…</p>`}
      ${check === "failed" && html`<p class="hint">Нет связи — проверим дату позже</p>`}
      ${cards.length > 0 && html`<h2>Начать как прошлую</h2>`}
      ${cards.map((c) =>
        html`
          <button class="card" disabled=${blocked} onClick=${() => onStart(c)}>
            <div class="card-title">${dayLabel(c.date)}</div>
            <div class="card-body">
              ${c.exercise_ids.map((id) => exercisesById.get(id)?.name).filter(Boolean).join(" · ")}
            </div>
          </button>
        `
      )}
      <button class="btn wide" disabled=${blocked} onClick=${() => onStart(null)}>
        Пустая тренировка
      </button>
    </section>
  `;
}
