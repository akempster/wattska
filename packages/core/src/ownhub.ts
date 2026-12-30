/** The state of the link to OwnHub, as the server reports it (docs/ownhub.md). */
export type OwnHubStatus =
  /** `signIn`: only the owner may see or change it, so sign in first. */
  | { linked: false; signIn?: true }
  | {
      linked: true;
      url: string;
      /** The account it is linked to. */
      user: string;
      syncing: boolean;
      /** Rides and values still to send. */
      waiting: number;
      /** Rides OwnHub has. */
      sent: number;
      /** Rides and values it turned down for good. */
      refused?: number;
      /** Rides done signed out, which stay here. */
      signedOut?: number;
      lastSyncAt?: string;
      error?: string;
    };

/** Profile fields shared with OwnHub: a device says which of them the rider changed. */
export const SHARED_PROFILE_FIELDS = ['riderMassKg', 'ftpW', 'maxHrBpm'] as const;
