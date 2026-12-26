/**
 * File-backed storage under DATA_DIR. M0 keeps it simple: JSON indexes and
 * plain files, written atomically. (SQLite can replace the indexes later.)
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, readdir, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export class Store {
  readonly root: string;
  private turn: Promise<unknown> = Promise.resolve();
  constructor(root: string) {
    this.root = resolve(root);
  }

  path(...parts: string[]): string {
    const p = resolve(this.root, ...parts);
    if (!p.startsWith(this.root)) throw new Error('path escapes data dir');
    return p;
  }

  async init(): Promise<void> {
    for (const d of ['fit', 'traces', 'routes', 'workouts', 'test-rides', 'trash']) await mkdir(this.path(d), { recursive: true });
  }

  /**
   * Changes that read a file and write it back, one at a time, so two at once can't lose one.
   * Not to be called from inside itself: it would wait for ever.
   */
  inTurn<T>(f: () => Promise<T>): Promise<T> {
    const p = this.turn.then(f, f);
    this.turn = p.catch(() => {});
    return p;
  }

  /** `mode`: file permissions, for files with secrets in them. */
  async writeAtomic(rel: string, data: string | Uint8Array, mode?: number): Promise<void> {
    const p = this.path(rel);
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${randomUUID()}.tmp`;
    await writeFile(tmp, data, mode == null ? {} : { mode });
    await rename(tmp, p);
  }

  async readJson<T>(rel: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(this.path(rel), 'utf8')) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw e;
    }
  }

  writeJson(rel: string, v: unknown, mode?: number): Promise<void> {
    return this.writeAtomic(rel, JSON.stringify(v, null, 2), mode);
  }

  read(rel: string): Promise<Buffer> {
    return readFile(this.path(rel));
  }

  async moveToTrash(rel: string): Promise<void> {
    const src = this.path(rel);
    const dst = this.path('trash', `${Date.now()}-${rel.replace(/[\\/]/g, '_')}`);
    await rename(src, dst);
  }

  async list(dir: string): Promise<{ name: string; size: number; mtime: number }[]> {
    const out = [];
    for (const name of await readdir(this.path(dir))) {
      const s = await stat(this.path(dir, name));
      if (s.isFile()) out.push({ name, size: s.size, mtime: s.mtimeMs });
    }
    return out.sort((a, b) => b.mtime - a.mtime);
  }

  remove(rel: string): Promise<void> {
    return unlink(this.path(rel));
  }
}

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
export { join };
