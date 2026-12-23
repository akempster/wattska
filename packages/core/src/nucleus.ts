/** The state of the link to Nucleus, as the server reports it (docs/nucleus.md). */
export type NucleusStatus =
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
      /** Rides Nucleus has. */
      sent: number;
      /** Rides and values it turned down for good. */
      refused?: number;
      /** Rides done signed out, which stay here. */
      signedOut?: number;
      lastSyncAt?: string;
      error?: string;
    };

/** Profile fields shared with Nucleus: a device says which of them the rider changed. */
export const SHARED_PROFILE_FIELDS = ['riderMassKg', 'ftpW', 'maxHrBpm'] as const;
