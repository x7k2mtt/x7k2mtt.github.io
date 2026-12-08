// The workout editor: today's workout and past days opened from History.

import { html, useEffect, useRef, useState } from "../ui.js";
import { dayLabel, setLabel, setsLabel, wexKind, wexName } from "../format.js";
import {
  commentFor,
  editedSet,
  isBarSet,
  mergePrefill,
  prefillSet,
  prefillSource,
} from "../prefill.js";
import { hasSets, uuid } from "../store.js";
import { parseFields, SetFields, toValues } from "./parts.js";

/** @typedef {import("../types.js").Exercise} Exercise */
/** @typedef {import("../types.js").ExerciseKind} ExerciseKind */
/** @typedef {import("../types.js").GymSet} GymSet */
/** @typedef {import("../types.js").Op} Op */
/** @typedef {import("../types.js").Workout} Workout */
/** @typedef {import("../types.js").WorkoutExercise} WorkoutExercise */
/** @typedef {(...ops: Op[]) => void} Dispatch */
/** @typedef {(text: string) => Promise<boolean>} Confirm */
/** @typedef {(exerciseId: string, info?: { name: string, kind: ExerciseKind }) => void} OpenExercise */

const NOTE_DEBOUNCE_MS = 800;

/** Save functions of the mounted note fields. */
const noteSavers = new Set(/** @type {Array<() => void>} */ ([]));

/**
 * Dispatches any note typed but not yet saved. The app calls this before it swaps the open
 * workout (navigation, date change) and when the page is hidden, so the op is dispatched while
 * its workout is still the current one and is not lost if the app is closed.
 */
export function flushNotes() {
  for (const save of [...noteSavers]) save();
}

/** @param {{ position: number }[]} items */
const nextPosition = (items) => items.reduce((m, x) => Math.max(m, x.position + 1), 0);

/**
 * @param {{
 *   workout: Workout,
 *   exercisesById: Map<string, Exercise>,
 *   dispatch: Dispatch,
 *   pending: Set<string>,
 *   confirm: Confirm,
 *   onBack?: () => void,
 *   onRemove: (question: string) => void,
 *   onAddExercise: () => void,
 *   onOpenExercise: OpenExercise,
 *   onDate?: (date: string) => void,
 *   today?: string,
 * }} props `onBack` is set for past days opened from History; `onDate` (Today tab only) makes
 *   the date header switch the Today tab to another date; `onRemove` asks `question` and deletes
 *   the workout
 */
export function Editor(props) {
  const { workout, exercisesById, dispatch, confirm, onBack, onDate, onRemove, today } = props;
  // Nothing done yet: the workout can simply be cancelled instead of finished.
  const started = hasSets(workout);
  const [picking, setPicking] = useState(false);

  /** @param {string} date */
  const pick = (date) => {
    setPicking(false);
    if (date && onDate) onDate(date);
  };

  async function finish() {
    if (await confirm("Закончить тренировку?")) dispatch({ op: "workout.finish", id: workout.id });
  }

  return html`
    <section class="editor">
      <div class="bar">
        ${onBack && html`<button class="btn back" onClick=${onBack}>← Назад</button>`}
        ${onDate
          ? html`
            <h1>
              <button
                class="date-head"
                aria-label="Сменить дату"
                aria-expanded=${picking}
                onClick=${() => setPicking(!picking)}
              >${dayLabel(workout.date)} ▾</button>
            </h1>
          `
          : html`<h1>${dayLabel(workout.date)}</h1>`}
        ${onDate && today && workout.date !== today &&
          html`<button class="btn back push" onClick=${() => pick(today)}>К сегодня</button>`}
      </div>
      ${picking &&
        html`
          <div class="row date-pick">
            <input
              type="date"
              aria-label="Дата тренировки"
              value=${workout.date}
              max=${today}
              onChange=${(/** @type {any} */ e) => pick(e.currentTarget.value)}
            />
            <button class="btn" onClick=${() => setPicking(false)}>Отмена</button>
          </div>
        `}
      ${workout.exercises.map((wex) =>
        html`
          <${ExerciseCard}
            key=${wex.id}
            wex=${wex}
            exercisesById=${exercisesById}
            dispatch=${dispatch}
            pending=${props.pending}
            confirm=${confirm}
            onOpenExercise=${props.onOpenExercise}
          />
        `
      )}
      ${workout.exercises.length === 0 && html`<p class="hint">Пока пусто — добавь упражнение.</p>`}
      <button class="btn wide add-ex" onClick=${props.onAddExercise}>
        <span class="plus" aria-hidden="true">＋</span> упражнение
      </button>
      <${Note} key=${workout.id} workout=${workout} dispatch=${dispatch} />
      ${!started
        ? html`
          <button class="btn wide danger" onClick=${() => onRemove("Отменить тренировку?")}>
            Отменить тренировку
          </button>
        `
        : workout.finished_at
        ? html`<p class="done">✓ Тренировка завершена</p>`
        : html`<button class="btn primary wide" onClick=${finish}>🏁 Закончить</button>`}
      ${started &&
        html`
          <button
            class="btn link danger remove"
            onClick=${() =>
              onRemove(`Удалить тренировку за ${dayLabel(workout.date)}? Подходы будут потеряны`)}
          >
            Удалить тренировку
          </button>
        `}
    </section>
  `;
}

/**
 * @param {{
 *   wex: WorkoutExercise,
 *   exercisesById: Map<string, Exercise>,
 *   dispatch: Dispatch,
 *   pending: Set<string>,
 *   confirm: Confirm,
 *   onOpenExercise: OpenExercise,
 * }} props
 */
function ExerciseCard({ wex, exercisesById, dispatch, pending, confirm, onOpenExercise }) {
  const kind = wexKind(wex, exercisesById);
  const name = wexName(wex, exercisesById);
  const [editing, setEditing] = useState(/** @type {string | null} */ (null));

  async function remove() {
    if (await confirm(`Убрать «${name}» из тренировки?`)) {
      dispatch({ op: "wex.delete", id: wex.id });
    }
  }

  /** @param {GymSet} set */
  const save = (set) => {
    dispatch({ op: "set.upsert", workout_exercise_id: wex.id, ...set });
    setEditing(null);
  };

  return html`
    <div class="exercise">
      <div class="ex-head">
        <button class="ex-name" onClick=${() => onOpenExercise(wex.exercise_id, { name, kind })}>
          ${name}
        </button>
        <button class="icon" aria-label="Убрать упражнение" onClick=${remove}>✕</button>
      </div>
      <div class="last">
        прошлый: <span class="nums">${wex.last_time
          ? setsLabel(wex.last_time.sets, kind)
          : "—"}</span>
      </div>
      ${wex.sets.map((s, i) =>
        editing === s.id
          ? html`
            <${SetEditor}
              key=${s.id}
              set=${s}
              kind=${kind}
              onSave=${save}
              onDelete=${() => {
                dispatch({ op: "set.delete", id: s.id });
                setEditing(null);
              }}
              onCancel=${() => setEditing(null)}
            />
          `
          : html`
            <button key=${s.id} class="set" onClick=${() => setEditing(s.id)}>
              <span class="set-mark" aria-hidden="true">✓</span>
              <span class="set-no">${i + 1}</span>
              <span class="set-val">${setLabel(s, kind)}</span>
              ${s.comment && s.comment !== "гриф" && html`<span class="small">${s.comment}</span>`}
              ${pending.has(s.id) && html`<span class="small" title="не отправлено">⏳</span>`}
            </button>
          `
      )}
      <${InputRow} wex=${wex} kind=${kind} dispatch=${dispatch} />
    </div>
  `;
}

/**
 * The new-set inputs, prefilled from last time (or the previous set today), and ＋.
 * @param {{ wex: WorkoutExercise, kind: ExerciseKind, dispatch: Dispatch }} props
 */
function InputRow({ wex, kind, dispatch }) {
  const lastSets = wex.last_time?.sets ?? [];
  // A bare-bar source set prefills an empty weight; the saved set keeps the "гриф" marker.
  const bar = kind === "weight_reps" && isBarSet(prefillSource(wex.sets, lastSets));
  const prefill = () => toValues(prefillSet(kind, wex.sets, lastSets));
  const [values, setValues] = useState(prefill);
  const [error, setError] = useState("");
  /** Fields typed into since the last save: a late prefill update must not overwrite them. */
  const touched = useRef(new Set(/** @type {string[]} */ ([])));

  // A new set or freshly loaded "last time" changes what the next set should start from.
  useEffect(() => {
    setValues((/** @type {import("./parts.js").SetValues} */ v) =>
      mergePrefill(v, prefill(), touched.current)
    );
  }, [wex.id, wex.sets.length, wex.last_time?.date, kind]);

  /** @param {import("./parts.js").SetValues} v */
  function change(v) {
    for (const k of /** @type {Array<keyof typeof v>} */ (Object.keys(v))) {
      if (v[k] !== values[k]) touched.current.add(k);
    }
    setValues(v);
    setError("");
  }

  function add() {
    const r = parseFields(kind, values);
    if (!r.ok) return setError(r.error);
    touched.current.clear();
    dispatch({
      op: "set.upsert",
      id: uuid(),
      workout_exercise_id: wex.id,
      position: nextPosition(wex.sets),
      weight_kg: r.weight_kg,
      reps: r.reps,
      duration_sec: r.duration_sec,
      comment: commentFor(bar ? "гриф" : null, r.weight_kg),
    });
  }

  return html`
    <div class="input-row">
      <${SetFields}
        kind=${kind}
        values=${values}
        onChange=${change}
        onEnter=${add}
        weightPlaceholder=${bar ? "гр" : ""}
      />
      <button class="btn primary add" aria-label="Добавить подход" onClick=${add}>＋</button>
    </div>
    ${error && html`<p class="error">${error}</p>`}
  `;
}

/**
 * Fix a done set's numbers, add a comment, or delete it.
 * @param {{ set: GymSet, kind: ExerciseKind, onSave: (s: GymSet) => void, onDelete: () => void,
 *   onCancel: () => void }} props
 */
function SetEditor({ set, kind, onSave, onDelete, onCancel }) {
  const [values, setValues] = useState(() => toValues(set));
  const [comment, setComment] = useState(set.comment ?? "");
  const [error, setError] = useState("");

  function save() {
    const text = comment.trim() || null;
    const r = parseFields(kind, values, text !== null);
    if (!r.ok) return setError(r.error);
    onSave(editedSet(set, r, comment));
  }

  return html`
    <div class="set-editor">
      <div class="input-row">
        <${SetFields} kind=${kind} values=${values} onChange=${setValues} onEnter=${save} />
      </div>
      <input
        class="text"
        placeholder="Комментарий"
        aria-label="Комментарий"
        value=${comment}
        onInput=${(/** @type {any} */ e) => setComment(e.currentTarget.value)}
      />
      ${error && html`<p class="error">${error}</p>`}
      <div class="row">
        <button class="btn primary" onClick=${save}>Сохранить</button>
        <button class="btn danger" onClick=${onDelete}>Удалить</button>
        <button class="btn" onClick=${onCancel}>Отмена</button>
      </div>
    </div>
  `;
}

/**
 * Workout note, saved as `workout.upsert` 800 ms after the last keystroke (or on leaving).
 * @param {{ workout: Workout, dispatch: Dispatch }} props
 */
function Note({ workout, dispatch }) {
  const [text, setText] = useState(workout.note ?? "");
  const timer = useRef(/** @type {ReturnType<typeof setTimeout> | undefined} */ (undefined));
  const latest = useRef({ workout, text, dirty: false });
  latest.current.workout = workout;

  /** Dispatches the note if it changed; safe to call any time (debounce, blur, flushNotes). */
  function send() {
    clearTimeout(timer.current);
    const { workout: w, text: t, dirty } = latest.current;
    if (!dirty) return;
    latest.current.dirty = false;
    const note = t.trim() || null;
    if (note !== (w.note ?? null)) {
      dispatch({ op: "workout.upsert", id: w.id, date: w.date, note });
    }
  }

  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const save = () => sendRef.current();
    noteSavers.add(save);
    return () => {
      noteSavers.delete(save);
      save(); // last resort; the app normally flushes before the workout changes
    };
  }, []);

  return html`
    <textarea
      class="note"
      rows="3"
      placeholder="Заметка: пульс, самочувствие…"
      value=${text}
      onInput=${(/** @type {any} */ e) => {
        const t = e.currentTarget.value;
        setText(t);
        latest.current.text = t;
        latest.current.dirty = true;
        clearTimeout(timer.current);
        timer.current = setTimeout(send, NOTE_DEBOUNCE_MS);
      }}
      onBlur=${send}
    ></textarea>
  `;
}
