/** @typedef {import("./types.js").Bootstrap} Bootstrap */
/** @typedef {import("./types.js").Workout} Workout */
/** @typedef {import("./types.js").GymSet} GymSet */
/** @typedef {import("./types.js").Op} Op */
/** @typedef {import("./types.js").OpResult} OpResult */

/** A non-2xx answer from gym-api. Network failures are not wrapped in this. */
export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} [message]
   */
  constructor(status, message) {
    super(message ?? `HTTP ${status}`);
    this.name = "ApiError";
    /** @type {number} */
    this.status = status;
  }
}

/** Messages browsers give a fetch that never reached the server (Chrome, Safari, Firefox, …). */
const NETWORK_MESSAGE_RE =
  /failed to fetch|load failed|networkerror|network request failed|network connection was lost|internet connection appears to be offline|fetch failed/i;

/**
 * True for a plain connection failure: offline, DNS, CORS, a timeout or an abort. These are
 * normal in a gym and are shown as "no connection", never as an error. An ApiError (the server
 * answered) and any other exception (a bug) are not network errors.
 * @param {unknown} e
 * @returns {boolean}
 */
export function isNetworkError(e) {
  if (e instanceof ApiError || e === null || typeof e !== "object") return false;
  const { name, message } = /** @type {{ name?: unknown, message?: unknown }} */ (e);
  if (name === "TimeoutError" || name === "AbortError" || name === "NetworkError") return true;
  return (e instanceof TypeError || name === "TypeError") &&
    NETWORK_MESSAGE_RE.test(String(message ?? ""));
}

/**
 * @param {Record<string, string | number | null | undefined>} params
 * @returns {string} "" or "?a=1&b=2", skipping null/undefined/"" values
 */
function query(params) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== "") q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/**
 * @param {Response} res
 * @returns {Promise<string>} the server's error text: JSON `{ error }` or the plain body
 */
async function errorMessage(res) {
  let text = "";
  try {
    text = await res.text();
  } catch {
    return `HTTP ${res.status}`;
  }
  try {
    const body = JSON.parse(text);
    if (body && typeof body.error === "string") return body.error;
  } catch {
    // not JSON: fall through to the raw text
  }
  return text || `HTTP ${res.status}`;
}

/**
 * An abort signal that fires after `ms` with a "TimeoutError" DOMException.
 * Older iOS/Android WebViews lack AbortSignal.timeout: there an AbortController plus setTimeout
 * stands in, and `clear()` stops that timer once the request is over.
 * @param {number} ms
 * @returns {{ signal: AbortSignal, clear: () => void }}
 */
function timeoutSignal(ms) {
  if (typeof AbortSignal.timeout === "function") {
    return { signal: AbortSignal.timeout(ms), clear: () => {} };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(
    () => ctrl.abort(new DOMException("The operation timed out.", "TimeoutError")),
    ms,
  );
  return { signal: ctrl.signal, clear: () => clearTimeout(timer) };
}

/**
 * @param {{
 *   base: string,
 *   getInitData: () => string,
 *   fetchFn?: (url: string, init?: RequestInit) => Promise<Response>,
 *   timeoutMs?: number,
 * }} opts `timeoutMs` (default 15000) aborts each request, body read included
 */
export function createApi({ base, getInitData, fetchFn, timeoutMs = 15000 }) {
  const root = base.replace(/\/+$/, "");
  const doFetch = fetchFn ?? ((url, init) => fetch(url, init));

  /**
   * Takes no caller signal on purpose: the timeout signal is the only one, nothing overrides it.
   * @param {string} path
   * @param {{ method?: string, headers?: Record<string, string>, body?: string }} [init]
   * @returns {Promise<any>}
   */
  async function request(path, { method, headers = {}, body } = {}) {
    const deadline = timeoutSignal(timeoutMs);
    try {
      // A rejected fetch (offline, CORS, DNS, timeout) propagates as-is: callers tell it apart
      // from ApiError and treat it as "no connection".
      const res = await doFetch(root + path, {
        method,
        headers: { "X-Telegram-Init-Data": getInitData(), ...headers },
        body,
        signal: deadline.signal,
      });
      if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
      try {
        return await res.json();
      } catch (e) {
        // A 2xx with a body that is not JSON (a proxy page, a cut-off reply): the server's fault.
        // Other failures while reading the body (network, timeout) propagate as-is.
        if (e instanceof SyntaxError) throw new ApiError(res.status, "bad_json");
        throw e;
      }
    } finally {
      deadline.clear();
    }
  }

  return {
    /**
     * @param {string} date YYYY-MM-DD, the day to load
     * @param {string} [today] YYYY-MM-DD, the device's today: the server finishes stale workouts
     *   only before min(date, today), so loading a future date never finishes today's workout
     * @returns {Promise<Bootstrap>}
     */
    bootstrap: (date, today) => request(`/bootstrap${query({ date, today })}`),

    /** @param {string} id @returns {Promise<Workout>} */
    workout: (id) => request(`/workouts/${encodeURIComponent(id)}`),

    /**
     * @param {string | null} [before] YYYY-MM-DD, exclusive
     * @param {number | null} [limit]
     * @returns {Promise<{ items: Workout[] }>}
     */
    history: (before, limit) => request(`/history${query({ before, limit })}`),

    /**
     * @param {string} id exercise id
     * @param {string | null} [before]
     * @param {number | null} [limit]
     * @returns {Promise<{ items: Array<{ workout_id: string, date: string, sets: GymSet[] }> }>}
     */
    exerciseHistory: (id, before, limit) =>
      request(`/exercises/${encodeURIComponent(id)}/history${query({ before, limit })}`),

    /**
     * @param {Op[]} ops
     * @returns {Promise<{ results: OpResult[] }>} one result per op, same order
     */
    sendOps: (ops) =>
      request("/ops", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ops }),
      }),
  };
}
