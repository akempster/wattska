/**
 * Versioning: one semantic version for the whole app (root package.json),
 * plus build metadata so every build can be traced back to a commit.
 *
 * Release builds:   0.2.0+3f9c2ab
 * Builds after it:  0.2.1-dev.4+9e1d0c7        (4 commits past v0.2.0)
 * Uncommitted work: 0.2.1-dev.4+9e1d0c7.dirty
 *
 * Compatibility between a client and a server follows semver: the same major
 * version, and while still in 0.x, the same minor version too. Anything that
 * breaks the HTTP API, the RideSnapshot protocol or the stored data bumps the
 * minor (0.x) or major (1.x+) version.
 */

/** Where Wattska's source code is. A server running a changed version gives its own (WATTSKA_SOURCE_URL). */
export const SOURCE_URL = 'https://github.com/akempster/wattska';

export interface BuildInfo {
  /** Full semver, including any pre-release and build metadata. */
  version: string;
  /** The release line in package.json, e.g. "0.2.0". */
  base: string;
  /** Short commit hash, or null when built without git. */
  commit: string | null;
  /** Built from a working tree with uncommitted changes. */
  dirty: boolean;
  /** ISO time the build (or dev server start) happened. */
  builtAt: string;
}

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
  build: string[];
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

export function parseSemver(v: string): SemVer | null {
  const m = SEMVER.exec(v.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split('.') : [],
    build: m[5] ? m[5].split('.') : [],
  };
}

/** Semver precedence: negative if a < b, 0 if equal (build metadata ignored), positive if a > b. */
export function compareSemver(a: string, b: string): number {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) throw new Error(`not a semantic version: ${!x ? a : b}`);
  for (const k of ['major', 'minor', 'patch'] as const) if (x[k] !== y[k]) return x[k] - y[k];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length; // release > pre-release
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export type Compatibility =
  | { ok: true; exact: boolean }
  | { ok: false; newer: 'client' | 'server'; reason: string };

/** Can this client talk to this server? */
export function checkCompatibility(client: string, server: string): Compatibility {
  const c = parseSemver(client);
  const s = parseSemver(server);
  if (!c || !s) return { ok: false, newer: 'server', reason: `unrecognised version (${!c ? client : server})` };
  const line = (v: SemVer) => (v.major === 0 ? `0.${v.minor}` : `${v.major}`);
  if (line(c) === line(s)) return { ok: true, exact: client === server };
  const newer = compareSemver(client, server) > 0 ? 'client' : 'server';
  return {
    ok: false,
    newer,
    reason: `app ${line(c)}.x and server ${line(s)}.x are not compatible; ${newer === 'server' ? 'reload the app' : 'update the server'}`,
  };
}

/**
 * Work out the build's version from package.json and `git describe --tags
 * --long --dirty --match "v[0-9]*"` output (null when there is no tag yet).
 */
export function versionFromGit(
  base: string,
  describe: string | null,
  commit: string | null,
  commitCount: number,
  dirty: boolean,
): string {
  const meta = commit ? `+${commit}${dirty ? '.dirty' : ''}` : dirty ? '+dirty' : '';
  const m = describe ? /^v(.+)-(\d+)-g[0-9a-f]+(?:-dirty)?$/.exec(describe) : null;
  if (!m) return `${base}-dev.${commitCount}${meta}`;
  const tag = m[1]!;
  const since = Number(m[2]);
  if (tag === base && since === 0 && !dirty) return `${base}${meta}`;
  if (parseSemver(tag) && compareSemver(base, tag) > 0) return `${base}-dev.${since}${meta}`;
  const b = parseSemver(base);
  const next = b ? `${b.major}.${b.minor}.${b.patch + 1}` : base;
  return `${next}-dev.${since}${meta}`;
}

/** Short one-line form for logs and bug reports. */
export function describeBuild(b: BuildInfo): string {
  return `${b.version} (built ${b.builtAt.slice(0, 16).replace('T', ' ')} UTC)`;
}
