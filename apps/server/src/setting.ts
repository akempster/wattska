/**
 * A setting from the environment: WATTSKA_<name>. The app used to be called Neutron, so a server
 * set up then has NEUTRON_<name>, which still works. An empty one counts as not set.
 */
export function setting(name: string, env: Record<string, string | undefined> = process.env): string | undefined {
  return env[`WATTSKA_${name}`] || env[`NEUTRON_${name}`] || undefined;
}
