import { SOURCE_URL } from '@wattska/core';

/**
 * A setting from the environment: WATTSKA_<name>. The app used to be called Neutron, so a server
 * set up then has NEUTRON_<name>, which still works. An empty one counts as not set.
 */
export function setting(name: string, env: Record<string, string | undefined> = process.env): string | undefined {
  return env[`WATTSKA_${name}`] || env[`NEUTRON_${name}`] || undefined;
}

/**
 * WATTSKA_LOGINS: 0 or nothing, 1 (optional) or required. Anything else stops the server: a slip in
 * `required` must not leave it open to everyone.
 */
export function loginsSetting(env?: Record<string, string | undefined>): 'off' | 'optional' | 'required' {
  const v = setting('LOGINS', env)?.trim().toLowerCase() || '0';
  if (v === '0') return 'off';
  if (v === '1') return 'optional';
  if (v === 'required') return v;
  throw new Error(`WATTSKA_LOGINS is "${v}", but must be 0 (off), 1 (optional) or required`);
}

/**
 * WATTSKA_SOURCE_URL: where the source code of the version running here is. The licence (AGPL, section 13)
 * has anyone who changes Wattska offer the changed source to the people using it.
 */
export function sourceSetting(env?: Record<string, string | undefined>): string {
  const v = setting('SOURCE_URL', env)?.trim() || SOURCE_URL;
  if (!/^https?:$/.test(URL.parse(v)?.protocol ?? '')) throw new Error(`WATTSKA_SOURCE_URL is "${v}", but must be a web address, starting with https://`);
  return v;
}
