/**
 * Whose data is whose. The home rider is the data folder itself: everyone who isn't signed in, and the
 * owner's account, so turning logins on moves nothing. Every other rider has a folder of their own.
 */
import type { FastifyBaseLogger } from 'fastify';
import { openRideIndex, type RideIndex } from './rideIndex.ts';
import { type Exploring, openExploring } from './routes/exploration.ts';
import { Store } from './store.ts';

export interface Rider {
  /** 'home', or the account's id. */
  key: string;
  store: Store;
  ix: RideIndex;
  ex: Exploring;
}

export const HOME = 'home';

export class Riders {
  private readonly open = new Map<string, Promise<Rider>>();
  private readonly dataDir: string;
  private readonly minCountedS: number;
  private readonly log: FastifyBaseLogger;

  constructor(dataDir: string, minCountedS: number, log: FastifyBaseLogger) {
    this.dataDir = dataDir;
    this.minCountedS = minCountedS;
    this.log = log;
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

  private async load(key: string): Promise<Rider> {
    if (key !== HOME && !/^[0-9a-f-]{36}$/.test(key)) throw new Error('not a rider');
    const home = new Store(this.dataDir);
    const store = key === HOME ? home : new Store(home.path('riders', key));
    await store.init();
    const ix = openRideIndex(store, this.minCountedS, this.log);
    const ex = await openExploring(store, ix);
    // Work out power curves and career facts for rides stored before they existed.
    await ix.loadRides();
    return { key, store, ix, ex };
  }
}
