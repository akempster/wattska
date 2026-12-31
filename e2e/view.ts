import type { APIRequestContext } from '@playwright/test';

/**
 * Which view the ride screen opens in is kept with the setup, on the server all the tests share. For a
 * file that rides in 3D: `test.afterEach(backTo2D)`, or every test after it draws 3D too, which without a
 * graphics card (as on GitHub) is about a frame a second.
 */
export async function backTo2D({ request }: { request: APIRequestContext }): Promise<void> {
  const { setups } = await (await request.get('/api/setups')).json();
  await request.put('/api/setups', { data: { setups: setups.map((s: object) => ({ ...s, view: 'profile' })) } });
}
