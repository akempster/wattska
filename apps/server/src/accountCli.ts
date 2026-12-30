/**
 * Accounts from the command line, for setting up and for an owner who has forgotten their password:
 *   npm run account                      who has an account
 *   npm run account -- setup             a one-time code to make the first account with, instead of the one in the log
 *   npm run account -- reset <username>  a one-time code to set a new password with
 */
import { fileURLToPath } from 'node:url';
import { Accounts } from './accounts.ts';
import { setting } from './setting.ts';
import { Store } from './store.ts';

const accounts = new Accounts(new Store(setting('DATA_DIR') ?? fileURLToPath(new URL('../../../data', import.meta.url))));
const [cmd, name] = process.argv.slice(2);
if (!cmd) {
  const { riders } = await accounts.list();
  console.log(riders.map((r) => `${r.username}${r.owner ? ' (owner)' : ''}${r.blocked ? ' (blocked)' : ''}`).join('\n') || 'No accounts yet.');
} else if (cmd === 'setup') {
  const code = await accounts.setupInvite();
  console.log(code ? `Code for the first account: ${code}` : 'There is already an account.');
  if (!code) process.exitCode = 1;
} else if (cmd === 'reset' && name) {
  const code = await accounts.resetCode((u) => u.username === name);
  console.log(code ? `Code for ${name}: ${code}\nUse it within 7 days: Settings, Account, "Forgotten your password?".` : `No account called ${name}.`);
  if (!code) process.exitCode = 1;
} else {
  console.error('usage: account [setup | reset <username>]');
  process.exitCode = 1;
}
