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
