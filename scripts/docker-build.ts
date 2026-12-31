/**
 * Build the Docker image with the version baked in.
 *
 * .git is not part of the Docker build context, so the build information is
 * worked out here first (build-info.json), then the image is built and tagged
 * with its version as well as wattska:local.
 *
 *   npm run docker:build [-- extra docker build args]
 *
 * To run it, set WATTSKA_IMAGE=wattska:local in .env. The published images are made by
 * .github/workflows/images.yml.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildInfo, ROOT } from './build-info.ts';

const info = buildInfo();
writeFileSync(join(ROOT, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
console.log(`Building wattska ${info.version}`);
if (info.dirty) console.warn('warning: uncommitted changes; this build is marked .dirty');

// Docker tags allow [A-Za-z0-9_.-]; semver build metadata uses "+".
const tag = info.version.replace(/\+/g, '-');
const args = [`WATTSKA_VERSION=${info.version}`, `WATTSKA_REVISION=${info.commit ?? ''}`].flatMap((a) => ['--build-arg', a]);
execFileSync('docker', ['build', '--file', 'docker/Dockerfile', ...args, '--tag', 'wattska:local', '--tag', `wattska:${tag}`, ...process.argv.slice(2), '.'], { cwd: ROOT, stdio: 'inherit' });
console.log(`Tagged wattska:${tag} and wattska:local`);
