import { html, useState } from "../ui.js";
import { uuid } from "../store.js";
import { Chips, ExerciseForm } from "./parts.js";

/** @typedef {import("../types.js").Bootstrap} Bootstrap */
/** @typedef {import("../types.js").Exercise} Exercise */
/** @typedef {import("../types.js").Op} Op */

/** @param {string} s */
const norm = (s) => s.toLowerCase().replaceAll("ё", "е").trim();

/**
 * Choose an exercise to add: search, group chips, or create a new one (works offline once the
 * catalog has loaded).
 * @param {{
 *   bootstrap: Bootstrap,
 *   catalogReady: boolean,
 *   inWorkout: Set<string>,
 *   dispatch: (...ops: Op[]) => void,
 *   onPick: (exerciseId: string) => void,
 *   onClose: () => void,
 * }} props `catalogReady`: false while no catalog was ever loaded (first open offline); creating
 *   is disabled then, since the new exercise could not be checked against the real catalog.
 */
export function Picker({ bootstrap, catalogReady, inWorkout, dispatch, onPick, onClose }) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(/** @type {string | null} */ (null));
  const [creating, setCreating] = useState(false);

  const groups = [...bootstrap.groups].sort((a, b) => a.position - b.position);
  const q = norm(query);
  const list = bootstrap.exercises
    .filter((e) => !e.archived)
    .filter((e) => group === null || e.group_ids.includes(group))
    .filter((e) => !q || norm(e.name).includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));

  /** @param {{ name: string, group_ids: string[], kind: Exercise["kind"] }} v */
  function create(v) {
    const id = uuid();
    dispatch({ op: "exercise.upsert", id, ...v, archived: false });
    onPick(id);
  }

  return html`
    <section class="picker">
      <div class="bar">
        <button class="btn back" onClick=${onClose}>← Назад</button>
        <h1>Упражнение</h1>
      </div>
      <input
        class="text"
        type="search"
        placeholder="Поиск"
        aria-label="Поиск"
        value=${query}
        onInput=${(/** @type {any} */ e) => setQuery(e.currentTarget.value)}
      />
      <${Chips}
        items=${[{ id: null, name: "Все" }, ...groups]}
        isOn=${(/** @type {string | null} */ id) => id === group}
        onToggle=${setGroup}
      />
      <div class="list">
        ${list.map((e) =>
          html`
            <button key=${e.id} class="item" onClick=${() => onPick(e.id)}>
              <span>${e.name}</span>
              ${inWorkout.has(e.id) && html`<span class="hint">✓ уже есть</span>`}
            </button>
          `
        )}
        ${list.length === 0 && html`<p class="hint">Ничего не нашлось</p>`}
      </div>
      ${creating
        ? html`
          <h2>Новое упражнение</h2>
          <${ExerciseForm}
            groups=${groups}
            exercises=${bootstrap.exercises}
            initial=${{ name: query.trim(), group_ids: group ? [group] : [], kind: "weight_reps" }}
            submitLabel="Добавить"
            onSubmit=${create}
            onCancel=${() => setCreating(false)}
          />
        `
        : html`
          <button class="btn wide" disabled=${!catalogReady} onClick=${() => setCreating(true)}>
            ＋ Новое упражнение
          </button>
          ${!catalogReady && html`<p class="hint">Каталог загрузится при подключении</p>`}
        `}
    </section>
  `;
}
