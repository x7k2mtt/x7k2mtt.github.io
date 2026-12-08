import { ApiError } from "./api.js";

/** @typedef {import("./types.js").Op} Op */
/** @typedef {import("./types.js").OpResult} OpResult */
/** @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void }} StorageLike */
/**
 * @typedef {{
 *   sent: number,
 *   dropped: Array<{ op: Op, error: string }>,
 *   authError: boolean,
 *   remaining: number,
 * }} FlushResult
 */

const CHUNK = 50;

/**
 * Persistent FIFO of ops waiting for the server. Survives reloads through `storage`; if storage
 * is unavailable it keeps working in memory for the session and `persisted()` turns false.
 *
 * A stored value that cannot be read or parsed is not silently wiped: before the first overwrite
 * it is copied (best effort) to `<key>.backup`.
 *
 * @param {{
 *   storage: StorageLike | null | undefined,
 *   sendOps: (ops: Op[]) => Promise<{ results: OpResult[] }>,
 *   key?: string,
 * }} opts
 */
export function createQueue({ storage, sendOps, key = "gym.queue.v1" }) {
  const backupKey = `${key}.backup`;
  /** True while a backup of an unreadable stored value is still owed. */
  let needsBackup = false;
  /** The unreadable raw value, or undefined when getItem itself threw. */
  /** @type {string | undefined} */
  let unreadable;
  /** @type {Op[]} */
  let ops = load();
  /** False once a write to storage has failed; true again after the next successful write. */
  let persisted = Boolean(storage);
  /** @type {Set<(size: number, persisted: boolean) => void>} */
  const listeners = new Set();
  /** @type {Promise<FlushResult> | null} */
  let inFlight = null;

  /** @returns {Op[]} */
  function load() {
    /** @type {string | null | undefined} */
    let raw;
    try {
      raw = storage?.getItem(key);
    } catch (e) {
      console.warn("gym queue: cannot read stored queue; will back it up before overwriting", e);
      needsBackup = true;
      return [];
    }
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // corrupt JSON: handled below like a non-array
    }
    console.warn(`gym queue: stored queue is not a valid array; backing it up to ${backupKey}`);
    needsBackup = true;
    unreadable = raw;
    return [];
  }

  /** Copy the unreadable stored value to the backup key before it is first overwritten. */
  function backupOnce() {
    if (!needsBackup || !storage) return;
    needsBackup = false;
    try {
      // getItem threw at startup: try once more, the failure may have been transient.
      const raw = unreadable ?? storage.getItem(key);
      if (raw) storage.setItem(backupKey, raw);
    } catch {
      // best effort
    }
  }

  function changed() {
    if (storage) {
      backupOnce();
      try {
        storage.setItem(key, JSON.stringify(ops));
        persisted = true;
      } catch {
        // Storage full or disabled: the in-memory queue is still authoritative for this session.
        persisted = false;
      }
    }
    for (const cb of [...listeners]) {
      try {
        cb(ops.length, persisted);
      } catch (e) {
        console.error("gym queue subscriber", e);
      }
    }
  }

  /** @returns {Promise<FlushResult>} */
  async function run() {
    let sent = 0;
    let authError = false;
    /** @type {FlushResult["dropped"]} */
    const dropped = [];

    while (ops.length > 0) {
      const chunk = ops.slice(0, CHUNK);
      /** @type {unknown[]} */
      let results;
      try {
        const body = await sendOps(chunk);
        results = Array.isArray(body?.results) ? body.results : [];
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) authError = true;
        break; // network, timeout, 401, 5xx, other 4xx: keep everything
      }

      // The chunk is still the head of `ops`: enqueue only appends. Remove the acknowledged
      // prefix, stopping at the first result that is not a clear ok / permanent failure.
      // Extra results beyond the chunk are ignored.
      let done = 0;
      for (; done < chunk.length; done++) {
        const r = /** @type {any} */ (results[done]);
        if (r === null || typeof r !== "object") break;
        if (r.ok === true) {
          sent++;
        } else if (r.permanent === true) {
          dropped.push({ op: chunk[done], error: String(r.error ?? "unknown") });
        } else {
          break;
        }
      }
      if (done > 0) {
        ops = ops.slice(done);
        changed();
      }
      if (done < chunk.length) break;
    }

    return { sent, dropped, authError, remaining: ops.length };
  }

  return {
    /** @param {Op} op */
    enqueue(op) {
      ops = [...ops, op];
      changed();
    },

    /**
     * Sends queued ops in order, 50 per request. Concurrent calls share one run.
     * @returns {Promise<FlushResult>}
     */
    flush() {
      if (!inFlight) {
        inFlight = run().finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },

    size: () => ops.length,

    /** @returns {boolean} false while the last write to storage failed */
    persisted: () => persisted,

    /**
     * @param {(size: number, persisted: boolean) => void} cb called after every change
     * @returns {() => void} unsubscribe
     */
    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
}
