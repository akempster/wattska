/** Joining a ride to the one just before it, and splitting them again. The server does the work. */
import { api } from '../api.ts';
import { refreshExploration } from './exploring.ts';
import { ghostOffers } from './library.ts';
import { log } from './log.ts';
import { refreshCareer } from './rewards.ts';

/** Gels, achievements and ghosts are worked out from the saved rides, so they may all have changed. */
function ridesChanged(): void {
  ghostOffers.value = null;
  void refreshExploration();
  void refreshCareer();
}

/** Join a ride to the one before it. Gives the joined ride's id. */
export async function joinRide(id: string): Promise<string> {
  const { ride } = await api.joinRide(id);
  log(`joined two rides as ${ride.id}`);
  ridesChanged();
  return ride.id;
}

export async function splitRide(id: string): Promise<void> {
  await api.splitRide(id);
  log(`split ride ${id}`);
  ridesChanged();
}
