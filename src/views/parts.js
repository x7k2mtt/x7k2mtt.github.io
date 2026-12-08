// Small pieces shared by several views: set inputs, chips, the exercise form, a pager hook.

import { html, useEffect, useRef, useState } from "../ui.js";
import { parseNumber } from "../format.js";

/** @typedef {import("../types.js").ExerciseKind} ExerciseKind */
/** @typedef {import("../types.js").Exercise} Exercise */
/** @typedef {import("../types.js").MuscleGroup} MuscleGroup */
/** @typedef {{ weight: string, reps: string, sec: string }} SetValues */

export const KIND_LABELS = /** @type {const} */ ({
  weight_reps: "вес + повторы",
  reps: "только повторы",
  time: "время",
});

/** Sane upper bounds: an out-of-range number would fail on the server forever. */
const MAX = { weight: 1000, reps: 1000, sec: 36000 };

/** @param {number | null | undefined} n */
const str = (n) => (n === null || n === undefined ? "" : String(n));

/**
 * @param {{ weight_kg: number | null, reps: number | null, duration_sec: number | null }} s
 * @returns {SetValues}
 */
export function toValues(s) {
  return { weight: str(s.weight_kg), reps: str(s.reps), sec: str(s.duration_sec) };
}

/**
 * Turns the inputs into set fields.
 * @param {ExerciseKind} kind
 * @param {SetValues} v
 * @param {boolean} [allowEmpty] true when the set has a comment, so no number is required
 * @returns {{ ok: true, weight_kg: number | null, reps: number | null, duration_sec: number | null }
 *   | { ok: false, error: string }}
 */
export function parseFields(kind, v, allowEmpty = false) {
  /**
   * @param {string} text
   * @param {number} max
   * @param {boolean} integer
   * @returns {number | null | undefined} undefined when invalid
   */
  const read = (text, max, integer) => {
    if (text.trim() === "") return null;
    const n = parseNumber(text);
    if (n === null || n > max || (integer && !Number.isInteger(n))) return undefined;
    return n;
  };
  const weight = kind === "weight_reps" ? read(v.weight, MAX.weight, false) : null;
  const reps = kind === "time" ? null : read(v.reps, MAX.reps, true);
  const sec = kind === "time" ? read(v.sec, MAX.sec, true) : null;
  if (weight === undefined) return { ok: false, error: `Вес: число до ${MAX.weight}` };
  if (reps === undefined) return { ok: false, error: `Повторы: целое число до ${MAX.reps}` };
  if (sec === undefined) return { ok: false, error: `Секунды: целое число до ${MAX.sec}` };
  if (!allowEmpty && weight === null && reps === null && sec === null) {
    return { ok: false, error: kind === "time" ? "Введи секунды" : "Введи повторы" };
  }
  return { ok: true, weight_kg: weight, reps, duration_sec: sec };
}

/**
 * Number inputs for one set, by exercise kind.
 * @param {{ kind: ExerciseKind, values: SetValues, onChange: (v: SetValues) => void,
 *   onEnter?: () => void, weightPlaceholder?: string }} props `weightPlaceholder`: "гр" when the
 *   prefill source was a bare-bar set
 */
export function SetFields({ kind, values, onChange, onEnter, weightPlaceholder = "" }) {
  /** @param {keyof SetValues} field @param {string} mode @param {string} label @param {string} unit */
  const input = (field, mode, label, unit) =>
    html`
      <label class="num">
        <input
          type="text"
          inputmode=${mode}
          enterkeyhint="done"
          autocomplete="off"
          aria-label=${label}
          placeholder=${field === "weight" ? weightPlaceholder : ""}
          value=${values[field]}
          onInput=${(/** @type {any} */ e) =>
            onChange({ ...values, [field]: e.currentTarget.value })}
          onKeyDown=${(/** @type {KeyboardEvent} */ e) => e.key === "Enter" && onEnter?.()}
        />
        <span class="unit">${unit}</span>
      </label>
    `;
  if (kind === "time") return input("sec", "numeric", "Секунды", "сек");
  if (kind === "reps") return input("reps", "numeric", "Повторы", "повт");
  return html`
    ${input("weight", "decimal", "Вес, кг", "кг")}<span class="times">×</span>${input(
      "reps",
      "numeric",
      "Повторы",
      "",
    )}
  `;
}

/**
 * A row of toggle chips.
 * @param {{ items: Array<{ id: string | null, name: string }>, isOn: (id: string | null) => boolean,
 *   onToggle: (id: string | null) => void }} props
 */
export function Chips({ items, isOn, onToggle }) {
  return html`
    <div class="chips">
      ${items.map((it) =>
        html`
          <button
            type="button"
            class=${isOn(it.id) ? "chip on" : "chip"}
            aria-pressed=${isOn(it.id)}
            onClick=${() => onToggle(it.id)}
          >${it.name}</button>
        `
      )}
    </div>
  `;
}

/**
 * Name, groups (multi-select) and kind. Used to create an exercise and to edit one.
 * @param {{
 *   groups: MuscleGroup[],
 *   exercises: Exercise[],
 *   initial: { id?: string, name: string, group_ids: string[], kind: ExerciseKind },
 *   submitLabel: string,
 *   onSubmit: (v: { name: string, group_ids: string[], kind: ExerciseKind }) => void,
 *   onCancel: () => void,
 *   children?: any,
 * }} props
 */
export function ExerciseForm(
  { groups, exercises, initial, submitLabel, onSubmit, onCancel, children },
) {
  const [name, setName] = useState(initial.name);
  const [groupIds, setGroupIds] = useState(initial.group_ids);
  const [kind, setKind] = useState(initial.kind);
  const [error, setError] = useState("");

  function submit(/** @type {Event} */ e) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean) return setError("Введи название");
    const taken = exercises.some((x) =>
      x.id !== initial.id && x.name.trim().toLowerCase() === clean.toLowerCase()
    );
    if (taken) return setError("Такое упражнение уже есть");
    onSubmit({ name: clean, group_ids: groupIds, kind });
  }

  /** @param {string | null} id */
  const toggle = (id) =>
    id &&
    setGroupIds(
      groupIds.includes(id)
        ? groupIds.filter((/** @type {string} */ g) => g !== id)
        : [...groupIds, id],
    );

  return html`
    <form class="form" onSubmit=${submit}>
      <input
        class="text"
        placeholder="Название"
        aria-label="Название"
        value=${name}
        onInput=${(/** @type {any} */ e) => {
          setName(e.currentTarget.value);
          setError("");
        }}
      />
      <div class="label">Группы</div>
      <${Chips} items=${groups} isOn=${(/** @type {string} */ id) =>
        groupIds.includes(id)} onToggle=${toggle} />
      <div class="label">Тип</div>
      <${Chips}
        items=${Object.entries(KIND_LABELS).map(([id, label]) => ({ id, name: label }))}
        isOn=${(/** @type {string} */ id) => id === kind}
        onToggle=${(/** @type {ExerciseKind} */ id) => setKind(id)}
      />
      ${error && html`<p class="error">${error}</p>`}
      <div class="row">
        <button type="submit" class="btn primary">${submitLabel}</button>
        ${children}
        <button type="button" class="btn" onClick=${onCancel}>Отмена</button>
      </div>
    </form>
  `;
}

/**
 * Cursor pagination with an IntersectionObserver sentinel.
 * @template T
 * @param {(cursor: string | null) => Promise<{ items: T[], next: string | null }>} fetchPage
 * @returns {{ items: T[], loading: boolean, offline: boolean, done: boolean,
 *   sentinel: { current: Element | null }, retry: () => void }}
 */
export function usePager(fetchPage) {
  const [items, setItems] = useState(/** @type {T[]} */ ([]));
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [done, setDone] = useState(false);
  const cursor = useRef(/** @type {string | null} */ (null));
  const busy = useRef(false);
  const alive = useRef(true);
  const sentinel = useRef(/** @type {Element | null} */ (null));
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  async function load() {
    if (busy.current || done) return;
    busy.current = true;
    setLoading(true);
    try {
      const page = await fetchRef.current(cursor.current);
      if (!alive.current) return;
      cursor.current = page.next;
      setItems((/** @type {T[]} */ old) => [...old, ...page.items]);
      setOffline(false);
      if (page.next === null) setDone(true);
    } catch {
      if (alive.current) setOffline(true);
    } finally {
      busy.current = false;
      if (alive.current) setLoading(false);
    }
  }
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    alive.current = true;
    const onOnline = () => loadRef.current();
    addEventListener("online", onOnline);
    return () => {
      alive.current = false;
      removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || done || offline) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadRef.current();
    }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, [done, offline, items.length, loading]);

  return { items, loading, offline, done, sentinel, retry: () => loadRef.current() };
}
