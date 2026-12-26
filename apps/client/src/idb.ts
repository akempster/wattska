/** Tiny IndexedDB key-value store for ride buffers and pending uploads. */
import { RIDER_DB as DB } from './rider.ts';

const STORE = 'kv';

let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function read<T>(fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(STORE, 'readonly');
        const req = fn(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

/** Writes all of it or none, and is done only once it's safely on the disk, not when each write is accepted. */
function write(fn: (s: IDBObjectStore) => void, durability: IDBTransactionDurability = 'default'): Promise<void> {
  return db().then(
    (d) =>
      new Promise<void>((resolve, reject) => {
        const t = d.transaction(STORE, 'readwrite', { durability });
        t.oncomplete = () => resolve();
        t.onabort = () => reject(t.error ?? new Error('not stored'));
        try {
          fn(t.objectStore(STORE));
        } catch (e) {
          reject(e as Error);
          t.abort();
        }
      }),
  );
}

export const kv = {
  get: <T>(key: string) => read<T | undefined>((s) => s.get(key)).catch(() => undefined),
  set: (key: string, v: unknown) => write((s) => s.put(v, key)),
  del: (key: string) => write((s) => s.delete(key)),
  /** Store these (leaving out undefined ones) and delete those, in one step: a crash leaves it all done or not begun. */
  change: (put: Record<string, unknown>, del: string[] = []) =>
    write((s) => {
      for (const [k, v] of Object.entries(put)) if (v !== undefined) s.put(v, k);
      for (const k of del) s.delete(k);
    }, 'strict'),
  keys: () => read<IDBValidKey[]>((s) => s.getAllKeys()).then((k) => k.map(String)),
};
