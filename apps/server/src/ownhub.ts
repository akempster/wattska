/**
 * The link to OwnHub, a separate self-hosted app for goals, health and planning (docs/ownhub.md). Optional: without it nothing here runs.
 * This server is the client and OwnHub never calls it. Finished rides go to OwnHub; weight, FTP and max heart
 * rate go both ways, each with the time it was set, and the newest wins.
 *
 * What to send is worked out by comparing the ride index with what OwnHub has taken, so older rides, new ones,
 * joins, splits and retries are all the same case.
 */
import { access, rename } from 'node:fs/promises';
import { DEFAULT_PROFILE, normaliseProfile, type OwnHubStatus, type RiderProfile } from '@neutron/core';
import { type RideIndex, type RideIndexEntry, withParts } from './rideIndex.ts';
import type { Store } from './store.ts';

// OwnHub's sync API, version 1 (packages/contract in its repo).
const API_VERSION = 1;
type ValueType = 'weight' | 'ftp' | 'maxHr';
interface DatedValue {
  value: number;
  at: string;
}
interface RemoteProfile {
  user: string;
  scopes: string[];
  values: Partial<Record<ValueType, DatedValue | null>>;
}

/** The profile fields shared with OwnHub. */
const FIELDS = { weight: 'riderMassKg', ftp: 'ftpW', maxHr: 'maxHrBpm' } as const satisfies Record<ValueType, keyof RiderProfile>;
const TYPES = Object.keys(FIELDS) as ValueType[];
const SHARED: ReadonlySet<string> = new Set(Object.values(FIELDS));

const FILE = 'ownhub.json';
/** OwnHub was called Nucleus until December 2026: links made then carry on, and one not yet renamed is still OwnHub. */
const OLD_FILE = 'nucleus.json';
const APPS: readonly unknown[] = ['ownhub', 'nucleus'];
const TOKEN = /^(own|nuc)_[\w-]{20,100}$/;
const INTERVAL_MS = 5 * 60_000;
/** After a failure, try again this soon; then at the usual interval. */
const RETRY_MS = [15_000, 60_000];
const TIMEOUT_MS = 20_000;

interface Saved {
  url: string;
  token: string;
  user: string;
  /** What the token may do, as last seen. */
  scopes: string[];
  linkedAt: string;
  /** When each shared value in the profile was set, as far as is known. */
  at: Partial<Record<ValueType, string>>;
  /** Values set here that OwnHub hasn't taken yet. */
  edits: (DatedValue & { type: ValueType })[];
  /** Rides OwnHub has, by sha256, with the rides each was joined from. */
  sent: Record<string, { parts?: string[] }>;
  /** Rides (sha256) and values OwnHub will never take, and why. */
  refused: Record<string, string>;
  lastSyncAt?: string;
}

export interface OwnHubOptions {
  fetch?: typeof fetch;
  intervalMs?: number;
}

/** Something to tell the rider. `status`: what OwnHub answered, 0 if it didn't. */
export class OwnHubError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

/** The address as an origin, or why it can't be used. The token goes to it, so it must be encrypted unless it stays on this machine. */
export function ownhubUrl(raw: unknown): string {
  let u: URL;
  try {
    u = new URL(String(raw).trim());
  } catch {
    throw new OwnHubError('that isn’t a web address (it should look like https://ownhub.example.org)');
  }
  // One-word names are containers on the same Docker network.
  const local = u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === 'host.docker.internal' || !u.hostname.includes('.');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new OwnHubError('the address must start with https://');
  if (u.username || u.password) throw new OwnHubError('leave the user name and password out of the address');
  return u.origin;
}

/** Whether there is a link saved in this folder. */
export async function isLinked(store: Store): Promise<boolean> {
  for (const f of [FILE, OLD_FILE]) {
    try {
      await access(store.path(f));
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
  return false;
}

export class OwnHubLink {
  readonly #store: Store;
  readonly #ix: RideIndex;
  readonly #log: { info(m: string): void; warn(m: string): void };
  readonly #fetch: typeof fetch;
  readonly #intervalMs: number;
  #saved: Saved | null = null;
  #lastError: string | null = null;
  #failures = 0;
  #pulledAt = 0;
  #timer: NodeJS.Timeout | null = null;
  #running: Promise<void> | null = null;
  #again = false;
  #closed = false;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(store: Store, ix: RideIndex, log: { info(m: string): void; warn(m: string): void }, opts: OwnHubOptions = {}) {
    this.#store = store;
    this.#ix = ix;
    this.#log = log;
    this.#fetch = opts.fetch ?? fetch;
    this.#intervalMs = opts.intervalMs ?? INTERVAL_MS;
  }

  async open(): Promise<void> {
    this.#saved = await this.#store.readJson<Saved | null>(FILE, null);
    if (!this.#saved) {
      this.#saved = await this.#store.readJson<Saved | null>(OLD_FILE, null);
      if (this.#saved) await rename(this.#store.path(OLD_FILE), this.#store.path(FILE)); // it keeps its private mode
    }
    if (this.#saved) this.poke();
  }

  /** Send and fetch nothing more, keeping the link, until `resume`. A request already on its way isn't called back. */
  pause(): void {
    this.#closed = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  resume(): void {
    this.#closed = false;
    this.poke();
  }

  async close(): Promise<void> {
    this.pause();
    await this.#running;
  }

  // ------------------------------------------------------------ linking
  async link(rawUrl: unknown, token: unknown): Promise<void> {
    const url = ownhubUrl(rawUrl);
    if (typeof token !== 'string' || !TOKEN.test(token.trim())) throw new OwnHubError('that isn’t an OwnHub token (they start with own_ or nuc_)');
    const t = token.trim();
    const v = (await this.#call(url, null, '/api/sync/version')) as { app?: unknown; versions?: unknown };
    if (!APPS.includes(v?.app) || !Array.isArray(v.versions)) throw new OwnHubError('there’s no OwnHub at that address');
    if (!v.versions.includes(API_VERSION)) throw new OwnHubError('that OwnHub speaks a different version; update it or neutron');
    const remote = (await this.#call(url, t, '/api/sync/v1/profile')) as RemoteProfile;
    await this.#running;
    await this.#inTurn(async () => {
      const stored = await this.#store.readJson<Partial<RiderProfile> | null>('profile.json', null);
      const p = normaliseProfile(stored);
      const now = new Date().toISOString();
      const s: Saved = { url, token: t, user: String(remote.user), scopes: remote.scopes, linkedAt: now, at: {}, edits: [], sent: {}, refused: {} };
      // Where both have a value, OwnHub's is dated and ours isn't, so OwnHub's wins. Where it has none, give it ours.
      for (const type of TYPES) {
        const mine = p[FIELDS[type]];
        const placeholder = !stored || (type === 'weight' && mine === DEFAULT_PROFILE.riderMassKg);
        if (remote.values[type] === null && mine != null && !placeholder && remote.scopes.includes(type === 'weight' ? 'weight:write' : 'cycling:write')) {
          s.at[type] = now;
          s.edits.push({ type, value: mine, at: now });
        }
      }
      this.#saved = s;
      await this.#save();
      await this.#adopt(s, remote);
    });
    this.#lastError = null;
    this.#failures = 0;
    this.#log.info('ownhub: linked');
    this.poke();
  }

  async unlink(): Promise<void> {
    if (this.#timer) clearTimeout(this.#timer);
    const s = this.#saved;
    this.#saved = null; // a sync under way stops at its next step
    await this.#running;
    this.#lastError = null;
    if (s) await this.#store.remove(FILE);
    this.#log.info('ownhub: unlinked');
  }

  async status(): Promise<OwnHubStatus> {
    const s = this.#saved;
    if (!s) return { linked: false };
    const refused = Object.keys(s.refused).length;
    const signedOut = (await this.#ix.countedRides()).filter((r) => r.signedOut).length;
    return {
      linked: true,
      url: s.url,
      user: s.user,
      syncing: this.#running != null,
      waiting: (s.scopes.includes('cycling:write') ? (await this.#unsent(s)).length : 0) + s.edits.length,
      sent: Object.keys(s.sent).length,
      ...(refused ? { refused } : {}),
      ...(signedOut ? { signedOut } : {}),
      ...(s.lastSyncAt ? { lastSyncAt: s.lastSyncAt } : {}),
      ...(this.#lastError ? { error: this.#lastError } : {}),
    };
  }

  // ------------------------------------------------------------ the profile
  /**
   * Saves the profile a device sent. Devices send the whole profile, and theirs may hold an older weight than one
   * just fetched from OwnHub, so while linked a shared value only counts if the device says the rider changed it.
   * `mine`: false for someone signed out, whose weight is used here but isn't the owner's to pass on.
   */
  saveProfile(body: unknown, changed: readonly string[] | null, mine = true): Promise<RiderProfile> {
    return this.#inTurn(async () => {
      const p = normaliseProfile(body as never);
      const s = this.#saved;
      if (s) {
        const stored = normaliseProfile(await this.#store.readJson<never>('profile.json', null as never));
        const now = new Date().toISOString();
        for (const type of TYPES) {
          const f = FIELDS[type];
          if (!changed?.includes(f)) {
            (p as Record<typeof f, number | undefined>)[f] = stored[f];
          } else if (mine && p[f] !== stored[f]) {
            s.at[type] = now;
            // Cleared here: nothing to send, and OwnHub's older value stays out.
            if (p[f] != null) s.edits.push({ type, value: p[f]!, at: now });
          }
        }
        await this.#save();
      }
      await this.#store.writeJson('profile.json', p);
      if (s?.edits.length) this.poke();
      return p;
    });
  }

  /** The newest values from OwnHub, waiting for them only briefly: for a device about to ride. */
  async fresh(waitMs = 1500): Promise<void> {
    const s = this.#saved;
    if (!s || this.#closed || Date.now() - this.#pulledAt < 15_000) return;
    const pulled = this.#pull(s).catch(() => {}); // the next sync reports what is wrong
    let t: NodeJS.Timeout | undefined;
    await Promise.race([pulled, new Promise<void>((r) => (t = setTimeout(r, waitMs)))]);
    clearTimeout(t);
  }

  // ------------------------------------------------------------ syncing
  /** Sync soon: something changed, or it is time. */
  poke(): void {
    if (!this.#saved || this.#closed) return;
    if (this.#running) {
      this.#again = true;
      return;
    }
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const s = this.#saved;
    this.#running = this.#sync(s)
      .then(
        () => {
          if (this.#lastError) this.#log.info('ownhub: working again');
          this.#lastError = null;
          this.#failures = 0;
        },
        (e: Error) => {
          if (this.#saved !== s) return;
          if (this.#lastError !== e.message) this.#log.warn(`ownhub: ${e.message}`);
          this.#lastError = e.message;
          this.#failures++;
        },
      )
      .finally(() => {
        this.#running = null;
        if (!this.#saved || this.#closed) return;
        if (this.#again && !this.#failures) {
          this.#again = false;
          this.poke();
          return;
        }
        this.#again = false;
        const wait = this.#failures ? Math.min(RETRY_MS[this.#failures - 1] ?? this.#intervalMs, this.#intervalMs) : this.#intervalMs;
        this.#timer = setTimeout(() => this.poke(), wait);
        this.#timer.unref();
      });
  }

  /** Runs what is waiting now, for the Sync now button and the tests. */
  async syncNow(): Promise<void> {
    this.poke();
    while (this.#running) await this.#running;
  }

  async #sync(s: Saved): Promise<void> {
    const { scopes } = await this.#pull(s);
    // A value for something switched off in OwnHub waits, without holding up the rest.
    let held: Error | null = null;
    for (const e of [...s.edits]) {
      if (this.#saved !== s || this.#closed) return;
      let refused: string | null = null;
      if (scopes.includes(e.type === 'weight' ? 'weight:write' : 'cycling:write')) {
        try {
          refused = await this.#post(s, '/api/sync/v1/values', JSON.stringify(e), 'application/json');
        } catch (err) {
          if (!(err instanceof OwnHubError && err.status === 409)) throw err;
          held = err;
          continue;
        }
      }
      await this.#inTurn(async () => {
        s.edits = s.edits.filter((x) => x !== e);
        if (refused) s.refused[`${e.type} ${e.value}`] = refused;
        await this.#save(s);
      });
    }
    // One at a time, oldest first, working out what is left each time: a ride may be joined or deleted meanwhile.
    while (scopes.includes('cycling:write')) {
      if (this.#saved !== s || this.#closed) return;
      const ride = (await this.#unsent(s)).at(-1);
      if (!ride) break;
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = new Uint8Array(await this.#store.read(ride.file));
      } catch {
        s.refused[ride.sha256] = 'its file can’t be read';
        await this.#save(s);
        continue;
      }
      // It takes the place of the rides it was joined from, or of a joined ride it was split from.
      const parts = withParts(ride).slice(1).map((p) => p.sha256);
      const splitFrom = Object.keys(s.sent).filter((sha) => s.sent[sha]!.parts?.includes(ride.sha256));
      const replaces = [...parts, ...splitFrom];
      const q = new URLSearchParams({ ...(ride.name ? { name: ride.name } : {}), ...(replaces.length ? { replaces: replaces.join(',') } : {}) });
      const refused = await this.#post(s, `/api/sync/v1/activities?${q}`, bytes, 'application/octet-stream');
      if (refused) s.refused[ride.sha256] = refused;
      else {
        for (const sha of replaces) delete s.sent[sha];
        s.sent[ride.sha256] = parts.length ? { parts } : {};
      }
      await this.#save(s);
    }
    if (held) throw held;
    s.lastSyncAt = new Date().toISOString();
    await this.#save(s);
  }

  /** Rides OwnHub should have and doesn't, newest first. False starts stay here, and so do rides that may be someone else's. */
  async #unsent(s: Saved): Promise<RideIndexEntry[]> {
    return (await this.#ix.countedRides()).filter((r) => !r.signedOut && !s.sent[r.sha256] && !s.refused[r.sha256]);
  }

  async #pull(s: Saved): Promise<RemoteProfile> {
    const remote = (await this.#call(s.url, s.token, '/api/sync/v1/profile')) as RemoteProfile;
    this.#pulledAt = Date.now();
    s.scopes = remote.scopes;
    await this.#inTurn(() => this.#adopt(s, remote));
    return remote;
  }

  /** Takes over values set later than ours. Call in turn. */
  async #adopt(s: Saved, remote: RemoteProfile): Promise<void> {
    if (this.#saved !== s) return;
    const p = normaliseProfile(await this.#store.readJson<never>('profile.json', null as never));
    let changed = false;
    let dated = false;
    for (const type of TYPES) {
      const v = remote.values?.[type];
      if (!v || typeof v.value !== 'number' || Number.isNaN(Date.parse(v.at))) continue;
      const mine = s.at[type];
      if (mine && Date.parse(v.at) <= Date.parse(mine)) continue;
      const value = type === 'weight' ? Math.round(v.value * 10) / 10 : Math.round(v.value);
      const f = FIELDS[type];
      if (normaliseProfile({ ...p, [f]: value })[f] !== value) continue; // outside what neutron can use
      s.at[type] = v.at;
      dated = true;
      if (p[f] === value) continue;
      p[f] = value;
      changed = true;
    }
    if (changed) await this.#store.writeJson('profile.json', p);
    if (dated) await this.#save(s);
  }

  // ------------------------------------------------------------ plumbing
  /** Null when taken, or why it never will be. Anything worth trying again throws. */
  async #post(s: Saved, path: string, body: string | Uint8Array<ArrayBuffer>, type: string): Promise<string | null> {
    try {
      await this.#call(s.url, s.token, path, { method: 'POST', body, headers: { 'content-type': type } });
      return null;
    } catch (e) {
      if (e instanceof OwnHubError && (e.status === 422 || e.status === 413)) return e.message;
      throw e;
    }
  }

  async #call(url: string, token: string | null, path: string, init: RequestInit = {}): Promise<unknown> {
    let res: Response;
    try {
      res = await this.#fetch(url + path, {
        ...init,
        headers: { ...init.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
        redirect: 'error', // the token goes nowhere else
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new OwnHubError('OwnHub can’t be reached');
    }
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    if (res.ok) return body;
    if (res.status === 401) throw new OwnHubError('OwnHub doesn’t accept the token; make a new one and link again', 401);
    const said = typeof body?.error === 'string' ? body.error.slice(0, 200) : `error ${res.status}`;
    throw new OwnHubError(`OwnHub says: ${said}`, res.status);
  }

  #save(s: Saved | null = this.#saved): Promise<void> {
    if (!s || this.#saved !== s) return Promise.resolve();
    return this.#store.writeJson(FILE, s, 0o600);
  }

  /** Changes to the profile and the link file, one at a time. */
  #inTurn<T>(f: () => Promise<T>): Promise<T> {
    const p = this.#turn.then(f, f);
    this.#turn = p.catch(() => {});
    return p;
  }
}

/** Which shared fields a device says the rider changed (?changed=a,b); null if it didn't say. */
export function changedFields(q: unknown): string[] | null {
  const c = (q as { changed?: unknown }).changed;
  return typeof c === 'string' ? c.split(',').filter((f) => SHARED.has(f)) : null;
}
