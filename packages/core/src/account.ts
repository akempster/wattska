/** Optional logins: what the server and the app both need to know. */

export interface AccountUser {
  id: string;
  username: string;
  /** Has the data from before there were logins, and invites other riders. */
  owner: boolean;
}

/** GET /api/account. A server without logins doesn't have it (404). */
export interface AccountStatus {
  /** No account yet: the code in the server's log makes the first one. */
  setupNeeded: boolean;
  user: AccountUser | null;
  /** The server answers nobody who isn't signed in. */
  required: boolean;
}

export interface AccountInvite {
  id: string;
  note: string | null;
  expiresAt: string;
}

export interface AccountList {
  riders: (AccountUser & { blocked: boolean })[];
  invites: AccountInvite[];
}

/** The same rules as OwnHub. */
export const MIN_PASSWORD = 12;
const MAX_PASSWORD = 256;

export function passwordProblem(p: unknown): string | null {
  if (typeof p !== 'string' || p.length < MIN_PASSWORD) return `the password must be at least ${MIN_PASSWORD} characters`;
  return p.length > MAX_PASSWORD ? `the password must be at most ${MAX_PASSWORD} characters` : null;
}

export function usernameProblem(n: unknown): string | null {
  return typeof n === 'string' && /^[a-z0-9][a-z0-9._-]{1,31}$/.test(n) ? null : 'the username must be 2 to 32 characters: lower-case letters, digits, dot, dash or underscore, starting with a letter or digit';
}

/** Where a signed-in rider's data is asked for: /api/rides is /api/r/<id>/rides. A server without logins doesn't have these, so nothing can land in the wrong rider's data. */
export const riderPath = (id: string | null, path: string): string => (id ? path.replace(/^\/api\//, `/api/r/${id}/`) : path);
