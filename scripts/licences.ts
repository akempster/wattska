/**
 * The licences of the libraries Wattska ships, in the app and in the Docker image.
 *
 *   npm run licences     write apps/client/public/third-party-licences.txt
 *
 * The server serves that file at /third-party-licences.txt. Run it again after
 * adding or updating a library; a test fails until the file matches package-lock.json.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT } from './build-info.ts';

export const LICENCES_FILE = join(ROOT, 'apps/client/public/third-party-licences.txt');

interface Locked {
  version?: string;
  dev?: boolean;
  link?: boolean;
}

/** Every library in package-lock.json that isn't only for development, by folder. */
export function shipped(): { dir: string; name: string; version: string }[] {
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, Locked> };
  return Object.entries(lock.packages)
    .filter(([dir, p]) => dir.includes('node_modules/') && !p.dev && !p.link)
    .map(([dir, p]) => ({ dir, name: dir.split('node_modules/').at(-1)!, version: p.version! }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));
}

/** The line that starts a library's part of the file. */
export const heading = (p: { name: string; version: string }) => `${p.name} ${p.version}`;

function write(): void {
  const rule = '='.repeat(80);
  const parts = shipped().map((p) => {
    const dir = join(ROOT, p.dir);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { license?: string; author?: string | { name?: string }; homepage?: string };
    if (!pkg.license) throw new Error(`${p.name} doesn't say what its licence is; look it up before shipping it`);
    const texts = readdirSync(dir)
      .filter((f) => /^(licen[cs]e|copying|notice)/i.test(f))
      .sort()
      .map((f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim());
    const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
    if (!texts.length) texts.push(`No licence text is included in the package.${author ? ` Author: ${author.replace(/ *<[^>]*>/, '')}.` : ''}`);
    return `${rule}\n${heading(p)}\nLicence: ${pkg.license}\n${rule}\n\n${texts.join('\n\n')}\n`;
  });
  writeFileSync(LICENCES_FILE, `Wattska is made with these libraries. Each has its own licence, given below.\nMade by "npm run licences"; don't edit it by hand.\n\n${parts.join('\n')}`);
  console.log(`${parts.length} libraries written to ${LICENCES_FILE}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) write();
