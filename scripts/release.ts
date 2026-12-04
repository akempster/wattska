/**
 * Cut a release: bump the version everywhere, date the changelog, commit and tag.
 *
 *   npm run release -- patch|minor|major
 *   npm run release -- 0.4.0          (an explicit version; may equal the current one if it is not tagged yet)
 *
 * It never pushes. Afterwards: git push origin main --follow-tags
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareSemver, parseSemver } from '../packages/core/src/version.ts';
import { ROOT } from './build-info.ts';

const PACKAGES = ['package.json', 'packages/core/package.json', 'packages/devices/package.json', 'apps/server/package.json', 'apps/client/package.json'];

const sh = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8' }).trim();
const fail = (msg: string): never => {
  console.error(`release: ${msg}`);
  process.exit(1);
};

const arg = process.argv[2];
if (!arg) fail('usage: npm run release -- patch|minor|major|X.Y.Z');

const current = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
const cur = parseSemver(current) ?? fail(`package.json version "${current}" is not semver`);
let next: string;
if (arg === 'major') next = `${cur.major + 1}.0.0`;
else if (arg === 'minor') next = `${cur.major}.${cur.minor + 1}.0`;
else if (arg === 'patch') next = `${cur.major}.${cur.minor}.${cur.patch + 1}`;
else {
  const v = parseSemver(arg!);
  if (!v || v.build.length) fail(`"${arg}" is not a release version (X.Y.Z, optional -pre)`);
  next = arg!.replace(/^v/, '');
  if (compareSemver(next, current) < 0) fail(`${next} is older than the current ${current}`);
}

if (sh('git', 'status', '--porcelain')) fail('the working tree has uncommitted changes');
if (sh('git', 'rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('releases are cut from main');
if (sh('git', 'tag', '--list', `v${next}`)) fail(`tag v${next} already exists`);

const changelog = join(ROOT, 'CHANGELOG.md');
const log = readFileSync(changelog, 'utf8');
const marker = '## [Unreleased]';
if (!log.includes(marker)) fail(`CHANGELOG.md has no "${marker}" section`);
const notes = log.split(marker)[1]!.split(/\n## /)[0]!.trim();
if (!notes) fail('the Unreleased section of CHANGELOG.md is empty; describe the release first');
const date = new Date().toISOString().slice(0, 10);
writeFileSync(changelog, log.replace(marker, `${marker}\n\n## [${next}] - ${date}`));

if (next !== current) {
  for (const p of PACKAGES) {
    const file = join(ROOT, p);
    const json = JSON.parse(readFileSync(file, 'utf8')) as { version: string };
    json.version = next;
    writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  }
  sh('npm', 'install', '--package-lock-only', '--no-audit', '--no-fund');
}

sh('git', 'add', 'CHANGELOG.md', 'package-lock.json', ...PACKAGES);
sh('git', 'commit', '-m', `Release v${next}`);
sh('git', 'tag', '-a', `v${next}`, '-m', `Neutron ${next}\n\n${notes}`);
console.log(`Tagged v${next}. Push with:\n  git push origin main --follow-tags`);
