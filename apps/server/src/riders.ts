/**
 * Whose data is whose. The home rider is the data folder itself: everyone who isn't signed in, and the
 * owner's account, so turning logins on moves nothing. Every other rider has a folder of their own.
 */
import type { FastifyBaseLogger } from 'fastify';
import { access, readdir } from 'node:fs/promises';
import { NucleusLink, type NucleusOptions } from './nucleus.ts';
import { openRideIndex, type RideIndex } from './rideIndex.ts';
import { type Exploring, openExploring } from './routes/exploration.ts';
import { Store } from './store.ts';

export interface Rider {
  /** 'home', or the account's id. */
  key: string;
  store: Store;
  ix: RideIndex;
  ex: Exploring;
  /** Their link to Nucleus, if they made one (docs/nucleus.md). */
  nucleus: NucleusLink;
}

export const HOME = 'home';

export class Riders {
  private readonly open = new Map<string, Promise<Rider>>();
  private readonly dataDir: string;
  private readonly minCountedS: number;
  private readonly log: FastifyBaseLogger;
  private readonly nucleus: NucleusOptions | undefined;

  constructor(dataDir: string, minCountedS: number, log: FastifyBaseLogger, nucleus?: NucleusOptions) {
    this.dataDir = dataDir;
    this.minCountedS = minCountedS;
    this.log = log;
    this.nucleus = nucleus;
  }

  /** `key` must be HOME or an id made by the server: it names a folder. */
  get(key: string): Promise<Rider> {
    let r = this.open.get(key);
    if (!r) {
      r = this.load(key);
      this.open.set(key, r);
      r.catch(() => this.open.delete(key)); // try again next time
    }
    return r;
  }

  /** Riders are opened when first asked for; ones linked to Nucleus at once, as they may have rides waiting to go. */
  async openLinked(blocked: readonly string[]): Promise<void> {
    const dir = new Store(this.dataDir).path('riders');
    for (const key of await readdir(dir).catch(() => [])) {
      if (!blocked.includes(key)) await this.openIfLinked(key);
    }
  }

  private async openIfLinked(key: string): Promise<void> {
    try {
      await access(new Store(this.dataDir).path('riders', key, 'nucleus.json'));
      await this.get(key);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.log.warn(`rider ${key} not opened: ${(e as Error).message}`);
    }
  }

  /** Blocking a rider stops their link to Nucleus at once; unblocking starts it again. */
  async setBlocked(key: string, blocked: boolean): Promise<void> {
    const r = await this.open.get(key)?.catch(() => null);
    if (blocked) r?.nucleus.pause();
    else if (r) r.nucleus.resume();
    else await this.openIfLinked(key);
  }

  async close(): Promise<void> {
    await Promise.all([...this.open.values()].map((r) => r.then((x) => x.nucleus.close(), () => {})));
  }

  private async load(key: string): Promise<Rider> {
    if (key !== HOME && !/^[0-9a-f-]{36}$/.test(key)) throw new Error('not a rider');
    const home = new Store(this.dataDir);
    const store = key === HOME ? home : new Store(home.path('riders', key));
    await store.init();
    const ix = openRideIndex(store, this.minCountedS, this.log);
    const ex = await openExploring(store, ix);
    // Work out power curves and career facts for rides stored before they existed.
    await ix.loadRides();
    const nucleus = new NucleusLink(store, ix, { info: (m) => this.log.info(m), warn: (m) => this.log.warn(m) }, this.nucleus);
    await nucleus.open();
    return { key, store, ix, ex, nucleus };
  }
}
