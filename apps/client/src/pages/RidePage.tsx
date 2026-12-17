/**
 * The ride page: the start screen until a ride is set up, then the riding screen. The screens live in
 * `ride/`; RideScene and ViewToggle are re-exported for the Watch page.
 */
import { Riding } from './ride/Riding.tsx';
import { Setup } from './ride/Start.tsx';
import { activeSetup, ride } from '../store.ts';

export { RideScene, ViewToggle } from './ride/Riding.tsx';

export function RidePage({ go }: { go: (page: string) => void }) {
  return ride.value ? <Riding /> : <Setup key={activeSetup.value.id} go={go} />;
}
