/** Where this device keeps rides the server doesn't have yet (idb.ts). A ride goes from one to the next in one step, so it's always under one of them. */
import { kv } from '../idb.ts';

/** The ride under way, kept in case of a crash (rides.ts writes it every 10 s). */
export const CRASH_COPY = 'active-ride';
/** Rides cut short by a crash, each until it's saved or discarded: the next ride's crash copy would overwrite the last one's. */
export const UNFINISHED = 'unfinished:';
/** Finished rides, until the server has them. */
export const RIDE = 'pending-upload:';

/** Whether any ride kept here could still bring in Gels. If the device can't say, take it that one could. */
export const ridesKept = (): Promise<boolean> =>
  kv.keys().then(
    (keys) => keys.some((k) => k === CRASH_COPY || k.startsWith(UNFINISHED) || k.startsWith(RIDE)),
    () => true,
  );
