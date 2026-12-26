/**
 * The ride page: the start screen until a ride is set up, then the riding screen. The screens live in
 * `ride/`; what the Watch page shares is re-exported for the Watch page.
 */
import { useLayoutEffect } from 'preact/hooks';
import { Riding } from './ride/Riding.tsx';
import { Setup } from './ride/Start.tsx';
import { activeSetup, holdRide, ride, rideScreen } from '../store.ts';

export { DomestiqueToggle, RideScene, ViewToggle } from './ride/Riding.tsx';

export function RidePage({ go }: { go: (page: string) => void }) {
  useLayoutEffect(() => {
    rideScreen.value = true;
    return () => {
      rideScreen.value = false;
      holdRide(); // gone to another page: wait for the rider
    };
  }, []);
  return ride.value ? <Riding go={go} /> : <Setup key={activeSetup.value.id} go={go} />;
}
