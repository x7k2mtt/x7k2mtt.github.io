import { html } from "../ui.js";
import { dayLabel } from "../format.js";
import { startGate } from "../sync.js";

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
 *   online: boolean,
 *   onDate: (date: string) => void,
 *   onStart: (card: WorkoutCard | null) => void,
 *   onRetry: () => void,
 * }} props `check`: whether the server was asked if `date` already has a workout. Starting
 *   waits for the answer; after a failed check only while offline (`online` is
 *   navigator.onLine), so a date never gets a second workout.
 */
export function Start(
  { date, today, bootstrap, exercisesById, check, online, onDate, onStart, onRetry },
) {
  const cards = bootstrap?.suggestions ?? [];
  const { blocked, notice } = startGate(check, online);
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
      ${notice === "checking" && html`<p class="hint">Проверяю дату…</p>`}
      ${notice === "offline" && html`<p class="hint">Нет связи — проверим дату позже</p>`}
      ${notice === "error" &&
        html`
          <div class="load-error" role="alert">
            <p>Не удалось загрузить данные</p>
            <button class="btn" onClick=${onRetry}>Повторить</button>
          </div>
        `}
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
      <button class="btn wide empty-start" disabled=${blocked} onClick=${() => onStart(null)}>
        Пустая тренировка
      </button>
    </section>
  `;
}
