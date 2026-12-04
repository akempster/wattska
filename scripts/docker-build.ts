/**
 * Build the Docker image with the version baked in.
 *
 * .git is not part of the Docker build context, so the build information is
 * worked out here first (build-info.json), then the image is built and tagged
 * with its version as well as neutron:local.
 *
 *   npm run docker:build [-- extra docker compose build args]
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildInfo, ROOT } from './build-info.ts';

const info = buildInfo();
writeFileSync(join(ROOT, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
console.log(`Building neutron ${info.version}`);
if (info.dirty) console.warn('warning: uncommitted changes; this build is marked .dirty');

const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env) =>
  execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env });

run('docker', ['compose', 'build', ...process.argv.slice(2), 'neutron'], { ...process.env, NEUTRON_VERSION: info.version });
// Docker tags allow [A-Za-z0-9_.-]; semver build metadata uses "+".
const tag = info.version.replace(/\+/g, '-');
run('docker', ['tag', 'neutron:local', `neutron:${tag}`]);
console.log(`Tagged neutron:${tag} and neutron:local`);
