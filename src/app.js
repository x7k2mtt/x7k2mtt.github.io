// Entry point: wires the api, the offline queue and the views; owns the app state.
//
// Every user change goes through dispatch(op): enqueue -> applyEdit -> cache -> render -> flush
// (debounced). Server data replaces local state only when it is fresh (isFresh: no dispatch
// since its request started and an empty queue), so nothing the user entered is ever painted
// over by an older server copy.

import { html, render } from "./ui.js";
import { ApiError, createApi, isNetworkError } from "./api.js";
import { API_BASE } from "./config.js";
import { createQueue } from "./queue.js";
import { applyEdit, applyOp, hasSets, startFrom, uuid } from "./store.js";
import { clampDate, dayLabel, wexName } from "./format.js";
import {
  addDeleted,
  cacheSnapshot,
  isDeletedOp,
  isFresh,
  localFor,
  mergeBootstrap,
  pruneKnown,
  restoreCache,
  settleState,
  withoutDeleted,
} from "./sync.js";
import { schemeOf, themeVars } from "./theme.js";
import { Start } from "./views/start.js";
import { Editor, flushNotes } from "./views/today.js";
import { Picker } from "./views/picker.js";
import { History } from "./views/history.js";
import { ExerciseHistory } from "./views/exerciseHistory.js";
import { Catalog } from "./views/catalog.js";

/** @typedef {import("./types.js").Bootstrap} Bootstrap */
/** @typedef {import("./types.js").Op} Op */
/** @typedef {import("./types.js").Workout} Workout */
/** @typedef {import("./types.js").WorkoutCard} WorkoutCard */
/** @typedef {import("./types.js").ExerciseKind} ExerciseKind */
/** @typedef {import("./store.js").State} State */
/** @typedef {{ name: string, kind: ExerciseKind }} ExerciseInfo */
/**
 * Exercise history overlay; `name`/`exKind` stand in when the catalog has not loaded.
 * @typedef {{ kind: "exercise", id: string, name?: string, exKind?: ExerciseKind }} ExerciseOverlay
 */

const CACHE_KEY = "gym.cache.v1";
const FLUSH_DEBOUNCE_MS = 1000;
const FLUSH_EVERY_MS = 15000;
const TOAST_MS = 5000;
const START_PARAM_RE = /^w[0-9a-f-]{36}$/;

const REASONS = /** @type {Record<string, string>} */ ({
  duplicate_name: "такое название уже есть",
  empty_name: "пустое название",
  empty_set: "пустой подход",
  not_found: "запись не найдена на сервере",
  bad_kind: "неизвестный тип",
  bad_op: "сервер отклонил изменение",
});

/** Device-local YYYY-MM-DD (never toISOString: that is the UTC date). */
export function localDate(d = new Date()) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * localStorage / sessionStorage, or null when the WebView forbids it.
 * @param {"localStorage" | "sessionStorage"} name
 */
function safeStorage(name) {
  try {
    const s = /** @type {Storage} */ (/** @type {any} */ (globalThis)[name]);
    s.getItem(CACHE_KEY);
    return s;
  } catch {
    return null;
  }
}

/** @param {{ position: number }[]} items */
const nextPosition = (items) => items.reduce((m, x) => Math.max(m, x.position + 1), 0);

// ---- environment ---------------------------------------------------------------------------

const tg = /** @type {any} */ (globalThis).Telegram?.WebApp;
const mock = new URLSearchParams(location.search).get("mock") === "1";
const root = /** @type {HTMLElement} */ (document.getElementById("app"));
// Mock data lives per tab, so a mock session never mixes with real data in localStorage.
const storage = safeStorage(mock ? "sessionStorage" : "localStorage");

// Set in boot(); mockApi.js is only loaded (dynamic import) with ?mock=1.
/** @type {ReturnType<typeof createApi>} */
let api;
/** @type {ReturnType<typeof createQueue>} */
let queue;

// ---- state ---------------------------------------------------------------------------------

/** @type {State} */
let state = { bootstrap: null, workout: null };
/** Mutation counter: bumped by every dispatch. A response is applied only if it is unchanged. */
let rev = 0;

const ui = {
  /** @type {"today" | "history" | "catalog"} */
  tab: "today",
  /** Date of the Today tab (start screen / editor). */
  date: localDate(),
  /** The editor shows a workout opened from History or a deep link. */
  past: false,
  /** @type {null | { kind: "picker" } | ExerciseOverlay} */
  overlay: null,
  /**
   * Has the server said whether `date` already has a workout? Start waits while "pending";
   * "failed" lets the user start only while the device is offline (see startGate).
   */
  dateCheck: /** @type {"pending" | "ok" | "failed"} */ ("pending"),
  authError: false,
  size: 0,
  persisted: true,
  /** @type {Array<{ id: number, text: string }>} */
  toasts: [],
  /** Set ids changed since the queue was last empty (shown with ⏳). */
  pending: new Set(/** @type {string[]} */ ([])),
  /**
   * Latest local copy of every workout open in this session, by id. History shows these over
   * the server copy; switching dates reopens them; late edits (a note) still land in them.
   */
  known: new Map(/** @type {Array<[string, Workout]>} */ ([])),
  /** Ids of known workouts changed since the queue was last empty: kept in the cache. */
  dirty: new Set(/** @type {string[]} */ ([])),
  /** The date the current bootstrap was loaded for; its `today` belongs to this date only. */
  bootDate: /** @type {string | null} */ (null),
  /** Bumped to reload History from the first page. */
  historyKey: 0,
  /**
   * Ids of workouts deleted on this device, with their exercise and set ids (see addDeleted).
   * Kept in the cache; any later op touching them is dropped, so nothing re-creates them.
   */
  deleted: new Set(/** @type {string[]} */ ([])),
};
/** Window scroll positions to return to when an overlay or past day closes. */
const scrolls = /** @type {number[]} */ ([]);

function exercisesById() {
  return new Map((state.bootstrap?.exercises ?? []).map((e) => [e.id, e]));
}

/**
 * After any state change: bootstrap.today mirrors the open workout if both are for the
 * bootstrap's date (settleState); the open workout and bootstrap.today are remembered.
 */
function settle() {
  state = settleState(state, { past: ui.past, bootDate: ui.bootDate });
  if (state.workout) ui.known.set(state.workout.id, state.workout);
  const today = state.bootstrap?.today;
  if (today && today.date === ui.bootDate) ui.known.set(today.id, today);
}

/** The local workout for a Today-tab date, if this session (or the cache) has one. */
function knownFor(/** @type {string} */ date) {
  const preferId = ui.bootDate === date ? state.bootstrap?.today?.id ?? null : null;
  return localFor(ui.known, date, preferId);
}

/** Writes gym.cache.v1: bootstrap (+ its date), open workout, every workout with unsent ops. */
function saveCache() {
  try {
    storage?.setItem(
      CACHE_KEY,
      JSON.stringify(cacheSnapshot(state, ui.bootDate, ui.known, ui.dirty, ui.deleted)),
    );
  } catch (e) {
    console.warn("gym: cannot write cache", e);
  }
}

/** @returns {Partial<import("./sync.js").Cache> | null} */
function readCache() {
  try {
    const raw = storage?.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

let renderQueued = false;
/** Renders on the next microtask, so several changes in one tick paint once. */
function rerender() {
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => {
    renderQueued = false;
    render(html`<${App} />`, root);
  });
}

/** @param {string} text */
function toast(text) {
  const id = Date.now() + Math.random();
  ui.toasts = [...ui.toasts, { id, text }];
  rerender();
  setTimeout(() => {
    ui.toasts = ui.toasts.filter((t) => t.id !== id);
    rerender();
  }, TOAST_MS);
}

// ---- writes --------------------------------------------------------------------------------

/**
 * Records user changes: enqueue -> apply -> cache -> render -> debounced flush.
 * Ops touching a deleted workout are dropped (see ui.deleted).
 * @param {Op[]} ops
 * @param {(s: State, op: Op) => State} apply applyEdit for edits; applyOp only to start a workout
 */
function commit(ops, apply) {
  for (const op of ops) {
    if (isDeletedOp(op, ui.deleted)) {
      console.warn("gym: dropped an op for a deleted workout", op);
      continue;
    }
    queue.enqueue(op);
    const before = state.workout;
    // Its last local copy, for the ids of its exercises and sets.
    const gone = op.op === "workout.delete"
      ? ui.known.get(op.id) ?? (before?.id === op.id ? before : null)
      : null;
    state = apply(state, op);
    if (state.workout && state.workout !== before) ui.dirty.add(state.workout.id);
    // Copies of other workouts (History, other dates) get the op too, e.g. a late note.
    for (const [id, w] of ui.known) {
      const next = applyEdit({ bootstrap: null, workout: w }, op).workout;
      if (next && next !== w) {
        ui.known.set(id, next);
        ui.dirty.add(id);
      }
    }
    if (op.op === "set.upsert") ui.pending.add(op.id);
    if (op.op === "workout.delete") {
      ui.deleted = addDeleted(ui.deleted, op.id, gone);
      ui.known.delete(op.id);
      ui.dirty.delete(op.id);
      // Its «как прошлую» card goes at once (and out of the cache), not on the next bootstrap.
      state = { ...state, bootstrap: withoutDeleted(state.bootstrap, ui.deleted) };
    }
  }
  rev++;
  settle();
  saveCache();
  rerender();
  scheduleFlush();
}

/** Every edit from the views. @param {...Op} ops */
function dispatch(...ops) {
  commit(ops, applyEdit);
}

/** @type {ReturnType<typeof setTimeout> | undefined} */
let flushTimer;
function scheduleFlush() {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushNow, FLUSH_DEBOUNCE_MS);
}

/** @type {Promise<void> | null} */
let flushing = null;
/** Sends the queue; handles its result once even when several triggers fire together. */
function flushNow() {
  flushing ??= (async () => {
    try {
      const r = await queue.flush();
      ui.authError = r.authError;
      for (const d of r.dropped) toast(dropMessage(d.op, d.error));
      if (r.remaining === 0) {
        ui.pending.clear();
        // Everything reached the server: the cache no longer needs the local copies.
        ui.dirty.clear();
        saveCache();
        refetchWorkout();
        // A rejected catalog op left the local catalog wrong: take the server's.
        if (r.dropped.length > 0) loadBootstrap(ui.date);
      }
    } catch (e) {
      console.error("gym flush", e);
    } finally {
      flushing = null;
      rerender();
    }
  })();
  return flushing;
}

/**
 * @param {Op} op
 * @param {string} error
 */
function dropMessage(op, error) {
  const names = exercisesById();
  const wexes = state.workout?.exercises ?? [];
  /** @param {string | undefined} wexId */
  const byWex = (wexId) => {
    const x = wexes.find((x) => x.id === wexId);
    return x ? wexName(x, names) : undefined;
  };
  /** @type {string | undefined} */
  let name;
  if (op.op === "exercise.upsert" || op.op === "group.upsert") name = op.name;
  else if (op.op === "wex.upsert") name = names.get(op.exercise_id)?.name;
  else if (op.op === "wex.delete") name = byWex(op.id);
  else if (op.op === "set.upsert") name = byWex(op.workout_exercise_id);
  else if (op.op === "set.delete") {
    name = byWex(wexes.find((x) => x.sets.some((s) => s.id === op.id))?.id);
  }
  return `Не сохранено${name ? `: ${name}` : ""} — ${REASONS[error] ?? error}`;
}

// ---- reads ---------------------------------------------------------------------------------

/** @param {unknown} e */
function noteAuth(e) {
  if (e instanceof ApiError && e.status === 401) ui.authError = true;
  // Surface unexpected failures (bugs) to the page's error bar instead of swallowing them.
  // A server answer (ApiError) or a plain network failure is expected and stays quiet.
  if (!(e instanceof ApiError) && !isNetworkError(e)) {
    console.error("gym", e);
    setTimeout(() => {
      throw e;
    });
  }
}

/** Fresh copy of the open workout (fills last_time); applied only if still fresh. */
async function refetchWorkout() {
  const id = state.workout?.id;
  if (!id) return;
  const startRev = rev;
  const queuedAtStart = queue.size();
  try {
    const fresh = await api.workout(id);
    if (!isFresh(startRev, rev, queuedAtStart, queue.size()) || state.workout?.id !== fresh.id) {
      return;
    }
    state = { ...state, workout: fresh };
    settle();
    saveCache();
    rerender();
  } catch (e) {
    noteAuth(e);
  }
}

/** Loads the bootstrap for the Today-tab date and merges it (see mergeBootstrap). */
async function loadBootstrap(/** @type {string} */ date) {
  const startRev = rev;
  const queuedAtStart = queue.size();
  try {
    // The server keeps a deleted workout until the delete is sent: never let it back in.
    const b = /** @type {Bootstrap} */ (
      withoutDeleted(await api.bootstrap(date, localDate()), ui.deleted)
    );
    if (date !== ui.date) return; // the user picked another date meanwhile
    const fresh = isFresh(startRev, rev, queuedAtStart, queue.size());
    const local = localFor(ui.known, date, ui.bootDate === date ? b.today?.id ?? null : null);
    if (!fresh && local && b.today && b.today.id !== local.id) {
      toast("На эту дату на сервере есть другая тренировка — она в Истории");
    }
    state = mergeBootstrap(state, b, { date, past: ui.past, fresh, local });
    ui.bootDate = date;
    ui.dateCheck = "ok";
    settle();
    saveCache();
  } catch (e) {
    noteAuth(e);
    if (date === ui.date && ui.dateCheck === "pending") ui.dateCheck = "failed";
  } finally {
    rerender();
  }
}

// ---- navigation ----------------------------------------------------------------------------

function pushScroll() {
  scrolls.push(scrollY);
  scrollTo(0, 0);
}

function popScroll() {
  const y = scrolls.pop() ?? 0;
  requestAnimationFrame(() => requestAnimationFrame(() => scrollTo(0, y)));
}

/** @param {"today" | "history" | "catalog"} tab */
function setTab(tab) {
  flushNotes();
  if (ui.past) leavePast();
  ui.overlay = null;
  scrolls.length = 0;
  if (tab === "history") {
    ui.historyKey++;
    // Nothing unsent: drop leftover local copies (e.g. an optimistic change whose op was
    // rejected) so History shows the server's version.
    if (queue.size() === 0) ui.known = pruneKnown(ui.known, state);
  }
  ui.tab = tab;
  scrollTo(0, 0);
  rerender();
}

/** @param {Workout} w */
function openPast(w) {
  if (ui.deleted.has(w.id)) return;
  // Save a pending note while its workout is still the open one.
  flushNotes();
  const today = state.bootstrap?.today;
  if (today && today.id === w.id && today.date === ui.date) {
    setTab("today");
    return;
  }
  if (!ui.past) pushScroll();
  ui.past = true;
  ui.tab = "history";
  ui.overlay = null;
  state = { ...state, workout: ui.known.get(w.id) ?? w };
  settle();
  saveCache();
  rerender();
  refetchWorkout();
}

/** Back to the Today-tab workout. Callers flush pending notes first. */
function leavePast() {
  ui.past = false;
  state = { ...state, workout: knownFor(ui.date) };
  settle();
  saveCache();
}

function closePast() {
  flushNotes();
  leavePast();
  rerender();
  popScroll();
}

/** @param {string} id */
async function openById(id) {
  if (ui.deleted.has(id)) return toast("Эта тренировка удалена");
  if (state.bootstrap?.today?.id === id) return setTab("today");
  try {
    openPast(await api.workout(id));
  } catch (e) {
    noteAuth(e);
    toast("Не удалось открыть тренировку");
  }
}

/** @param {{ kind: "picker" } | ExerciseOverlay} overlay */
function openOverlay(overlay) {
  pushScroll();
  ui.overlay = overlay;
  rerender();
}

function closeOverlay() {
  ui.overlay = null;
  rerender();
  popScroll();
}

/** @param {WorkoutCard | null} card */
function start(card) {
  ui.past = false;
  // The only place a workout.upsert may replace the open workout: applyOp, not applyEdit.
  commit(startFrom(ui.date, card, exercisesById()), applyOp);
}

/**
 * Switches the Today tab to `date`: opens the local workout for it if this session has one,
 * else the start screen, and asks the server (which may know a workout for that date).
 * A future date is clamped to today: the inputs carry `max`, but a typed date can slip past.
 * @param {string} picked
 */
function chooseDate(picked) {
  const date = clampDate(picked, localDate());
  if (date !== picked && date === ui.date) {
    rerender(); // nothing to switch to; resets the input to the current date
    return;
  }
  flushNotes();
  ui.date = date;
  ui.past = false;
  ui.dateCheck = "pending";
  state = { ...state, workout: knownFor(date) };
  settle();
  saveCache();
  scrollTo(0, 0);
  rerender();
  loadBootstrap(date);
}

/** @param {string} exerciseId */
function addExercise(exerciseId) {
  const w = state.workout;
  if (w) {
    dispatch({
      op: "wex.upsert",
      id: uuid(),
      workout_id: w.id,
      exercise_id: exerciseId,
      position: nextPosition(w.exercises),
    });
  }
  closeOverlay();
}

/**
 * @param {string} exerciseId
 * @param {ExerciseInfo} [info] name and kind to show while the catalog is not loaded
 */
function openExercise(exerciseId, info) {
  openOverlay({ kind: "exercise", id: exerciseId, name: info?.name, exKind: info?.kind });
}

/** Asks the server again whether the Today-tab date has a workout («Повторить»). */
function retryDateCheck() {
  ui.dateCheck = "pending";
  rerender();
  loadBootstrap(ui.date);
}

/**
 * Cancels (no sets yet) or deletes (with sets) the open workout once `question` is confirmed,
 * then shows the start screen of its date, or History for a past day.
 * @param {string} question
 */
async function removeWorkout(question) {
  const w = state.workout;
  if (!w || !(await confirmAsk(question))) return;
  // A note typed but not saved goes first: it can no longer be dispatched after the delete.
  flushNotes();
  const withSets = hasSets(w);
  commit([{ op: "workout.delete", id: w.id }], applyEdit);
  if (ui.past && !state.workout) closePast();
  if (withSets) toast(`Тренировка за ${dayLabel(w.date)} удалена`);
}

/** @param {string} text @returns {Promise<boolean>} */
function confirmAsk(text) {
  if (!mock && tg?.initData && tg.isVersionAtLeast?.("6.2")) {
    return new Promise((resolve) =>
      tg.showConfirm(text, (/** @type {boolean} */ ok) => resolve(!!ok))
    );
  }
  return Promise.resolve(globalThis.confirm(text));
}

// ---- view ----------------------------------------------------------------------------------

function App() {
  const b = state.bootstrap;
  const names = exercisesById();
  const w = state.workout;

  const today = localDate();
  const editor = (
    /** @type {Workout} */ workout,
    /** @type {(() => void) | undefined} */ onBack = undefined,
  ) =>
    html`
      <${Editor}
        workout=${workout}
        onDate=${onBack ? undefined : chooseDate}
        today=${today}
        exercisesById=${names}
        dispatch=${dispatch}
        pending=${ui.pending}
        confirm=${confirmAsk}
        onBack=${onBack}
        onRemove=${removeWorkout}
        onAddExercise=${() => openOverlay({ kind: "picker" })}
        onOpenExercise=${openExercise}
      />
    `;

  let main;
  if (ui.tab === "today") {
    main = w && !ui.past && w.date === ui.date ? editor(w) : html`
      <${Start}
        date=${ui.date}
        today=${today}
        bootstrap=${b}
        exercisesById=${names}
        check=${ui.dateCheck}
        online=${navigator.onLine !== false}
        onDate=${chooseDate}
        onStart=${start}
        onRetry=${retryDateCheck}
      />
    `;
  } else if (ui.tab === "history") {
    const overrides = new Map(ui.known);
    if (b?.today) overrides.set(b.today.id, b.today);
    for (const id of overrides.keys()) if (ui.deleted.has(id)) overrides.delete(id);
    main = html`
      <div hidden=${ui.past}>
        <${History}
          key=${ui.historyKey}
          api=${api}
          exercisesById=${names}
          overrides=${overrides}
          hidden=${ui.deleted}
          onOpenDay=${openPast}
          onOpenExercise=${openExercise}
        />
      </div>
      ${ui.past && w && editor(w, closePast)}
    `;
  } else {
    main = b
      ? html`<${Catalog} bootstrap=${b} dispatch=${dispatch} />`
      : html`<p class="hint empty">Каталог загрузится при подключении</p>`;
  }

  let overlay = null;
  if (ui.overlay?.kind === "picker") {
    overlay = html`
      <${Picker}
        bootstrap=${b ?? { groups: [], exercises: [], today: null, suggestions: [] }}
        catalogReady=${!!b}
        inWorkout=${new Set((w?.exercises ?? []).map((x) => x.exercise_id))}
        dispatch=${dispatch}
        onPick=${addExercise}
        onClose=${closeOverlay}
      />
    `;
  } else if (ui.overlay?.kind === "exercise") {
    const o = ui.overlay;
    /** @type {import("./types.js").Exercise | null} */
    const ex = names.get(o.id) ??
      (o.name
        ? {
          id: o.id,
          name: o.name,
          kind: o.exKind ?? "weight_reps",
          archived: false,
          group_ids: [],
        }
        : null);
    overlay = ex
      ? html`
        <${ExerciseHistory}
          key=${ex.id}
          api=${api}
          exercise=${ex}
          hidden=${ui.deleted}
          onBack=${closeOverlay}
        />
      `
      : null;
  }

  /** @param {"today" | "history" | "catalog"} tab @param {string} label */
  const navButton = (tab, label) =>
    html`
      <button class=${ui.tab === tab ? "on" : ""} aria-current=${ui.tab === tab
        ? "page"
        : undefined}
        onClick=${() => setTab(tab)}>${label}</button>
    `;

  return html`
    ${(ui.size > 0 || ui.authError || !ui.persisted) && html`
      <header class="status">
        ${ui.size > 0 && html`<div class="pending">⏳ не отправлено: ${ui.size}</div>`}
        ${ui.authError && html`<div class="banner">Переоткрой приложение, чтобы отправить</div>`}
        ${!ui.persisted &&
          html`<div class="banner">Нет места в памяти телефона — не закрывай приложение</div>`}
      </header>
    `}
    <main>
      <div hidden=${!!overlay}>${main}</div>
      ${overlay}
    </main>
    <div class="toasts" aria-live="polite">
      ${ui.toasts.map((t) => html`<div class="toast" key=${t.id}>${t.text}</div>`)}
    </div>
    <nav class="tabs">
      ${navButton("today", "Сегодня")} ${navButton("history", "История")} ${navButton(
        "catalog",
        "Упражнения",
      )}
    </nav>
  `;
}

// ---- boot ----------------------------------------------------------------------------------

const darkQuery = globalThis.matchMedia?.("(prefers-color-scheme: dark)");

/**
 * «Спортивный тёмный» over Telegram's theme (see theme.js); outside Telegram the light/dark base
 * follows the system setting.
 */
function applyTheme() {
  const scheme = schemeOf(tg, !!darkQuery?.matches);
  const el = document.documentElement;
  for (const [cssVar, value] of Object.entries(themeVars(scheme, tg?.themeParams ?? {}))) {
    el.style.setProperty(cssVar, value);
  }
  el.dataset.theme = scheme;
  // Native controls (date picker, scrollbars) follow the same scheme.
  el.style.setProperty("color-scheme", scheme);
}

async function boot() {
  tg?.ready?.();
  tg?.expand?.();
  applyTheme();
  tg?.onEvent?.("themeChanged", applyTheme);
  darkQuery?.addEventListener?.("change", applyTheme);

  if (!mock && !tg?.initData) {
    render(html`<p class="gate">Открой приложение через Telegram</p>`, root);
    return;
  }

  api = mock
    ? /** @type {any} */ ((await import("./mockApi.js")).createMockApi({ storage }))
    : createApi({ base: API_BASE, getInitData: () => tg?.initData ?? "" });
  queue = createQueue({ storage, sendOps: api.sendOps });
  ui.size = queue.size();
  ui.persisted = queue.persisted();

  // 1. Paint the cached state at once.
  // Every cached workout with unsent ops comes back, so a date that has one never shows the
  // start screen (that would invite a second workout on it).
  const restored = restoreCache(readCache(), ui.date, queue.size());
  state = restored.state;
  ui.known = restored.known;
  ui.dirty = restored.dirty;
  ui.bootDate = restored.bootDate;
  ui.deleted = restored.deleted;
  settle();
  rerender();

  queue.subscribe((size, persisted) => {
    ui.size = size;
    ui.persisted = persisted;
    // Without storage a closed app loses the queue: ask Telegram to confirm closing.
    if (tg?.initData && tg.isVersionAtLeast?.("6.2")) {
      if (!persisted && size > 0) tg.enableClosingConfirmation();
      else tg.disableClosingConfirmation();
    }
    rerender();
  });
  // Back online: send, then re-check the date (an offline start may have met a server workout).
  addEventListener("online", () => flushNow().then(() => loadBootstrap(ui.date)));
  // Offline: the start screen may now let the user start without the date check.
  addEventListener("offline", rerender);
  // Leaving (app switch, close): save a note typed in the last 800 ms and send right away.
  const sendNow = () => {
    flushNotes();
    flushNow();
  };
  addEventListener("pagehide", sendNow);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") flushNow();
    else sendNow();
  });
  setInterval(() => {
    if (queue.size() > 0) flushNow();
  }, FLUSH_EVERY_MS);

  // 2. Send what is left from last time, then 3. load fresh data, then 4. the deep link.
  flushNow()
    .then(() => loadBootstrap(ui.date))
    .then(() => {
      const sp = tg?.initDataUnsafe?.start_param;
      if (typeof sp === "string" && START_PARAM_RE.test(sp)) openById(sp.slice(1));
    });
}

boot().catch((e) => {
  console.error("gym boot", e);
  setTimeout(() => {
    throw e;
  });
});
