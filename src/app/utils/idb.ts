/**
 * Low-level IndexedDB primitives — open + transaction helpers + promise
 * adapters. `db.ts` builds the typed public API on top of this.
 *
 * See [docs/persistence.md](../../../docs/platform/reference/persistence.md) for the
 * schema, async semantics, and migration strategy.
 */

// ── Public types ────────────────────────────────────────────────────────────

export interface OpenDbOptions {
  /** Database name. Defaults to 'flidis-v2.2'. */
  name?:    string;
  /** Schema version. Increment to trigger onupgradeneeded. */
  version?: number;
  /**
   * Migration callback. Called when the existing version is older than
   * `version`. Must create / modify object stores synchronously inside
   * the upgrade transaction.
   */
  upgrade?: (db: IDBDatabase, oldVersion: number, newVersion: number, tx: IDBTransaction) => void;
}

export const DEFAULT_DB_NAME = 'flidis-v2.2';
/**
 * Schema version. Bumped to 2 in Sprint 007 (ADR 0011) to add the
 * `scenarios` object store. Bumped to 3 to add `gaze_samples`. Bumped
 * to 4 (Plan 1 Task 6) to add the `experimentRuns` object store. Bumped
 * to 5 (bench recognizer telemetry) to add `recognizer_events`.
 * Migration is additive — existing stores are untouched.
 */
export const DEFAULT_DB_VERSION = 5;

// ── Open ────────────────────────────────────────────────────────────────────

/**
 * Open (or create) the IndexedDB database. Resolves to a connection; the
 * caller is responsible for closing it via `db.close()` if it owns the
 * lifetime. `db.ts` keeps one connection alive for the page.
 */
export function openDb(options: OpenDbOptions = {}): Promise<IDBDatabase> {
  const name    = options.name    ?? DEFAULT_DB_NAME;
  const version = options.version ?? DEFAULT_DB_VERSION;

  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available in this environment'));
      return;
    }
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const tx = req.transaction!;
      const old = event.oldVersion;
      options.upgrade?.(db, old, version, tx);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error ?? new Error('openDb failed'));
    req.onblocked = () => reject(new Error('openDb blocked: another connection has the database open at an older version'));
  });
}

// ── Transaction helpers ─────────────────────────────────────────────────────

/**
 * Wrap an IDBTransaction's lifetime as a Promise. Resolves on
 * `complete`; rejects on `error` / `abort`.
 */
export function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror    = () => reject(tx.error ?? new Error('transaction error'));
    tx.onabort    = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

/**
 * Wrap an IDBRequest as a Promise. The common case for one-shot reads
 * (`get`, `getAll`, `count`).
 */
export function reqDone<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error ?? new Error('request error'));
  });
}

/**
 * Open a read-write transaction over one or more stores, run `fn` with
 * the transaction, and resolve once the transaction completes. `fn` can
 * issue any number of writes; awaiting their individual requests is
 * optional because `txDone` already waits for the whole transaction.
 */
export async function rwTx<T = void>(
  db: IDBDatabase,
  stores: string | string[],
  fn: (tx: IDBTransaction) => T | Promise<T>,
): Promise<T> {
  const tx = db.transaction(stores, 'readwrite');
  const result = await fn(tx);
  await txDone(tx);
  return result;
}

/** Same as `rwTx` but read-only. Allows concurrent reads. */
export async function roTx<T = void>(
  db: IDBDatabase,
  stores: string | string[],
  fn: (tx: IDBTransaction) => T | Promise<T>,
): Promise<T> {
  const tx = db.transaction(stores, 'readonly');
  const result = await fn(tx);
  await txDone(tx);
  return result;
}

/**
 * Pull every row matching an index range. Bounded by `limit` so a
 * runaway query can't pin the page. The metrics view's primary read path.
 */
export function getAllFromIndex<T>(
  store: IDBObjectStore,
  indexName: string,
  range: IDBKeyRange | IDBValidKey | null,
  limit?: number,
): Promise<T[]> {
  const index = store.index(indexName);
  return reqDone<T[]>(index.getAll(range, limit) as IDBRequest<T[]>);
}
