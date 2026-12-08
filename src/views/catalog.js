import { html, useState } from "../ui.js";
import { uuid } from "../store.js";
import { ExerciseForm, KIND_LABELS } from "./parts.js";

/** @typedef {import("../types.js").Bootstrap} Bootstrap */
/** @typedef {import("../types.js").Exercise} Exercise */
/** @typedef {import("../types.js").Op} Op */

/** @param {Exercise} a @param {Exercise} b */
const byName = (a, b) => a.name.localeCompare(b.name, "ru");

/**
 * Exercises by muscle group: rename, change groups/kind, archive or restore; add a group.
 * @param {{ bootstrap: Bootstrap, dispatch: (...ops: Op[]) => void }} props
 */
export function Catalog({ bootstrap, dispatch }) {
  const [editing, setEditing] = useState(/** @type {string | null} */ (null));
  const [addingGroup, setAddingGroup] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupError, setGroupError] = useState("");

  const groups = [...bootstrap.groups].sort((a, b) => a.position - b.position);
  const active = bootstrap.exercises.filter((e) => !e.archived);
  const sections = [
    ...groups.map((g) => ({
      key: g.id,
      title: g.name,
      items: active.filter((e) => e.group_ids.includes(g.id)),
    })),
    // A group shows even while empty (a just-added one); these two only when they have items.
    ...[
      { key: "none", title: "Без группы", items: active.filter((e) => e.group_ids.length === 0) },
      { key: "archive", title: "Архив", items: bootstrap.exercises.filter((e) => e.archived) },
    ].filter((s) => s.items.length > 0),
  ];

  /** @param {Exercise} ex @param {Partial<Exercise>} patch */
  function save(ex, patch) {
    const next = { ...ex, ...patch };
    dispatch({
      op: "exercise.upsert",
      id: next.id,
      name: next.name,
      kind: next.kind,
      group_ids: next.group_ids,
      archived: next.archived,
    });
    setEditing(null);
  }

  function addGroup(/** @type {Event} */ e) {
    e.preventDefault();
    const name = groupName.trim();
    if (!name) return setGroupError("Введи название");
    if (groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
      return setGroupError("Такая группа уже есть");
    }
    const position = groups.reduce((m, g) => Math.max(m, g.position + 1), 0);
    dispatch({ op: "group.upsert", id: uuid(), name, position });
    setGroupName("");
    setAddingGroup(false);
  }

  /** @param {Exercise} ex @param {string} sectionKey */
  const row = (ex, sectionKey) => {
    // An exercise sits in several groups; edit it only in the section it was tapped in.
    const id = `${sectionKey}:${ex.id}`;
    if (editing !== id) {
      return html`
        <button key=${id} class=${ex.archived ? "item archived" : "item"} onClick=${() =>
          setEditing(id)}>
          <span>${ex.name}</span>
          <span class="hint">${KIND_LABELS[ex.kind]}</span>
        </button>
      `;
    }
    return html`
      <div key=${id} class="edit-box">
        <${ExerciseForm}
          groups=${groups}
          exercises=${bootstrap.exercises}
          initial=${ex}
          submitLabel="Сохранить"
          onSubmit=${(/** @type {Partial<Exercise>} */ v) => save(ex, v)}
          onCancel=${() => setEditing(null)}
        >
          <button type="button" class="btn" onClick=${() => save(ex, { archived: !ex.archived })}>
            ${ex.archived ? "Вернуть" : "В архив"}
          </button>
          <//>
          </div>
    `;
  };

  return html`
    <section class="catalog">
      ${sections.map((s) =>
        html`
          <div key=${s.key} class="group">
            <h2>${s.title}</h2>
            ${[...s.items].sort(byName).map((ex) => row(ex, s.key))}
            ${s.items.length === 0 && html`<p class="hint">Пусто: добавь группу упражнению</p>`}
          </div>
        `
      )}
      ${addingGroup
        ? html`
          <form class="form" onSubmit=${addGroup}>
            <input
              class="text"
              placeholder="Новая группа"
              aria-label="Новая группа"
              value=${groupName}
              onInput=${(/** @type {any} */ e) => {
                setGroupName(e.currentTarget.value);
                setGroupError("");
              }}
            />
            ${groupError && html`<p class="error">${groupError}</p>`}
            <div class="row">
              <button type="submit" class="btn primary">Добавить</button>
              <button type="button" class="btn" onClick=${() =>
                setAddingGroup(false)}>Отмена</button>
            </div>
          </form>
        `
        : html`<button class="btn wide" onClick=${() => setAddingGroup(true)}>＋ группа</button>`}
    </section>
  `;
}
