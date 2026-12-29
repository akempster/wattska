/**
 * Cut a release, in two steps with the checks in between. See docs/releasing.md.
 *
 *   npm run release -- patch|minor|major   on develop: starts release/X.Y.Z; on hotfix/...: gets it ready there
 *   npm run release -- 0.4.0               the same, with the version spelled out
 *   npm run release -- finish              on release/... or hotfix/...: merges into main, tags it, and merges back into develop
 *
 * Getting ready bumps the version everywhere, dates the changelog and commits. It never pushes.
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
if (!arg) fail('usage: npm run release -- patch|minor|major|X.Y.Z, then: npm run release -- finish');

const branch = sh('git', 'rev-parse', '--abbrev-ref', 'HEAD');
const preparing = /^(release|hotfix)\/./.test(branch);
if (sh('git', 'status', '--porcelain')) fail('the working tree has uncommitted changes');

const current = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
if (arg === 'finish') {
  finish(current);
  process.exit(0);
}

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

if (branch !== 'develop' && !branch.startsWith('hotfix/')) fail('start a release on develop, or on a hotfix/... branch made from main');
if (sh('git', 'tag', '--list', `v${next}`)) fail(`tag v${next} already exists`);

const changelog = join(ROOT, 'CHANGELOG.md');
const log = readFileSync(changelog, 'utf8');
const marker = '## [Unreleased]';
if (!log.includes(marker)) fail(`CHANGELOG.md has no "${marker}" section`);
const notes = log.split(marker)[1]!.split(/\n## /)[0]!.trim();
if (!notes) fail('the Unreleased section of CHANGELOG.md is empty; describe the release first');
if (branch === 'develop') sh('git', 'switch', '-c', `release/${next}`);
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
sh('git', 'commit', '-m', `Get v${next} ready`);
const here = sh('git', 'rev-parse', '--abbrev-ref', 'HEAD');
console.log(`${here} is ready. Push it, and once its checks pass, finish it:\n  git push -u origin ${here}\n  npm run release -- finish`);

function finish(version: string): void {
  if (!preparing) fail('finish a release on its release/... or hotfix/... branch');
  const tag = `v${version}`;
  if (sh('git', 'tag', '--list', tag)) fail(`tag ${tag} already exists; get the next version ready first`);
  const section = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8').split(`## [${version}]`)[1];
  if (!section) fail(`CHANGELOG.md has no section for ${version}; get the release ready first`);
  const notes = section!.split(/\n## /)[0]!.replace(/^.*\n/, '').trim();

  // Both branches must hold what the server has, or the push would be refused with the tag already made.
  sh('git', 'fetch', '--quiet', '--tags', 'origin');
  for (const b of ['main', 'develop']) if (sh('git', 'rev-list', '--count', `${b}..origin/${b}`) !== '0') fail(`${b} is behind origin/${b}; update it first`);

  sh('git', 'switch', '--quiet', 'main');
  merge(branch, `Release ${tag}`, branch);
  // The changelog's headings start with #, which git would drop as comments.
  sh('git', 'tag', '-a', tag, '--cleanup=whitespace', '-m', `Neutron ${version}\n\n${notes}`);
  sh('git', 'switch', '--quiet', 'develop');
  const push = `git push origin main develop ${tag}`;
  try {
    sh('git', 'merge', '--no-ff', '-m', `Merge ${tag} back into develop`, 'main');
  } catch {
    fail(`${tag} is tagged on main, but merging it back into develop needs a hand. Settle the conflicts, commit, then:\n  ${push}`);
  }
  console.log(`Tagged ${tag} on main, and develop has it too. Push with:\n  ${push}\nThen delete the branch:\n  git branch -d ${branch} && git push origin --delete ${branch}`);
}

function merge(from: string, message: string, back: string): void {
  try {
    sh('git', 'merge', '--no-ff', '-m', message, from);
  } catch {
    sh('git', 'merge', '--abort');
    sh('git', 'switch', '--quiet', back);
    fail(`main has changes that ${from} hasn't. Merge main into it, let the checks pass, and finish again`);
  }
}
