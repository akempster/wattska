import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { heading, LICENCES_FILE, shipped } from '../../../scripts/licences.ts';

it('lists the licence of every library that ships (if not: npm run licences)', () => {
  const rule = '='.repeat(80);
  const listed = [...readFileSync(LICENCES_FILE, 'utf8').matchAll(new RegExp(`^${rule}\\n(.+)\\nLicence: `, 'gm'))].map((m) => m[1]);
  expect(listed).toEqual(shipped().map(heading));
});
