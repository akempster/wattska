/**
 * Build information for the server and the client bundle.
 *
 * With git available it is worked out from the repository; otherwise (the
 * Docker build, where .git is not in the context) it comes from build-info.json,
 * which `npm run docker:build` writes before building the image.
 *
 *   node scripts/build-info.ts           print it
 *   node scripts/build-info.ts --write   write build-info.json (git-ignored)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { versionFromGit, type BuildInfo } from '../packages/core/src/version.ts';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = 'build-info.json';

function git(root: string, ...args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export function buildInfo(root = ROOT): BuildInfo {
  const base = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
  const commit = existsSync(join(root, '.git')) ? git(root, 'rev-parse', '--short=7', 'HEAD') : null;
  if (commit) {
    const dirty = (git(root, 'status', '--porcelain', '--untracked-files=no') ?? '') !== '';
    const describe = git(root, 'describe', '--tags', '--long', '--dirty', '--abbrev=7', '--match', 'v[0-9]*');
    const count = Number(git(root, 'rev-list', '--count', 'HEAD') ?? 0);
    return { version: versionFromGit(base, describe, commit, count, dirty), base, commit, dirty, builtAt: new Date().toISOString() };
  }
  const file = join(root, FILE);
  if (existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as BuildInfo;
    if (saved.base === base) return saved;
  }
  return { version: `${base}+unknown`, base, commit: null, dirty: false, builtAt: new Date().toISOString() };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const info = buildInfo();
  if (process.argv.includes('--write')) writeFileSync(join(ROOT, FILE), `${JSON.stringify(info, null, 2)}\n`);
  if (process.argv.includes('--version')) console.log(info.version);
  else console.log(JSON.stringify(info, null, 2));
}
