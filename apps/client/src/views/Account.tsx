/** Settings, Account: optional logins. Not shown unless the server has them switched on. */
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { type AccountList, type AccountStatus, type AccountUser, MIN_PASSWORD, passwordProblem, usernameProblem } from '@wattska/core';
import { accountApi, signInAgain } from '../api.ts';
import { becomeRider, rider } from '../rider.ts';
import { recovery, ride } from '../store.ts';
import { SourceLink } from './SourceLink.tsx';

type Mode = 'sign-in' | 'create' | 'reset';

/** Runs `f`, showing what went wrong. */
function useAction() {
  const error = useSignal<string | null>(null);
  const busy = useSignal(false);
  const run = async (f: () => Promise<unknown>) => {
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try {
      await f();
    } catch (e) {
      error.value = e instanceof TypeError ? 'Not connected to the server.' : `${(e as Error).message[0]!.toUpperCase()}${(e as Error).message.slice(1)}.`;
    } finally {
      busy.value = false;
    }
  };
  return { run, busy, error: error.value && <p class="pill error" role="alert">{error.value}</p> };
}

function Field({ label, ...rest }: { label: string; name: string; type?: string; autocomplete: string; value?: string; readOnly?: boolean }) {
  return (
    <label>
      {label}
      <input required autocapitalize="none" spellcheck={false} type="text" {...rest} />
    </label>
  );
}

function Form({ onSend, children }: { onSend: (v: Record<string, string>) => void; children: ComponentChildren }) {
  return (
    <form
      class="account-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSend(Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)])));
      }}
    >
      {children}
    </form>
  );
}

const check = (problem: string | null) => {
  if (problem) throw new Error(problem);
};

function SignIn({ setup, required }: { setup: boolean; required: boolean }) {
  const mode = useSignal<Mode>(setup ? 'create' : 'sign-in');
  const { run, busy, error } = useAction();
  const m = mode.value;
  const send = (v: Record<string, string>) =>
    void run(async () => {
      const name = (v.username ?? '').trim().toLowerCase();
      let user: AccountUser;
      if (m === 'sign-in') user = (await accountApi.signIn(name, v.password!)).user;
      else {
        if (m === 'create') check(usernameProblem(name));
        check(passwordProblem(v.password));
        user = (m === 'create' ? await accountApi.create(v.code!, name, v.password!) : await accountApi.reset(v.code!, v.password!)).user;
      }
      becomeRider(user);
    });
  const swap = (to: Mode, label: string) => (
    <button type="button" onClick={() => (mode.value = to)}>
      {label}
    </button>
  );
  return (
    <>
      {setup ? (
        <p class="hint">
          No one has an account yet. The first one is the owner's: it has all the rides and settings already here, and can invite other riders. The code is in the
          server's log.
        </p>
      ) : (
        !rider && (
          <p class="hint">
            {required ? 'You need an account to use this server. Its owner can give you an invite.' : 'Signing in is optional. Without it, this device carries on with the rides and settings it uses now.'}
          </p>
        )
      )}
      <Form onSend={send} key={m}>
        {m !== 'sign-in' && <Field label={setup ? 'Code from the server log' : 'Code'} name="code" autocomplete="one-time-code" />}
        {m !== 'reset' && <Field label="Username" name="username" autocomplete="username" value={rider && m === 'sign-in' ? rider.username : undefined} />}
        <Field label={m === 'sign-in' ? 'Password' : `New password (at least ${MIN_PASSWORD} characters)`} name="password" type="password" autocomplete={m === 'sign-in' ? 'current-password' : 'new-password'} />
        <button class="primary" disabled={busy.value}>
          {m === 'sign-in' ? 'Sign in' : m === 'create' ? 'Create account' : 'Set password'}
        </button>
      </Form>
      {error}
      {!setup && (
        <p class="row">
          {m !== 'sign-in' && swap('sign-in', 'Sign in')}
          {m !== 'create' && swap('create', 'I have an invite')}
          {m !== 'reset' && swap('reset', 'Forgotten your password?')}
        </p>
      )}
      {m === 'reset' && <p class="hint">Ask the owner for a code. The owner can make their own on the server.</p>}
    </>
  );
}

function ChangePassword() {
  const done = useSignal(false);
  const { run, busy, error } = useAction();
  return (
    <details>
      <summary>Change password</summary>
      <Form
        onSend={(v) =>
          void run(async () => {
            done.value = false;
            check(passwordProblem(v.next));
            await accountApi.changePassword(v.current!, v.next!);
            done.value = true;
          })
        }
      >
        <Field label="Current password" name="current" type="password" autocomplete="current-password" />
        <Field label={`New password (at least ${MIN_PASSWORD} characters)`} name="next" type="password" autocomplete="new-password" />
        <button disabled={busy.value}>Change password</button>
      </Form>
      {error}
      {done.value && <p class="hint" role="status">Password changed. Other devices need to sign in again.</p>}
    </details>
  );
}

/** The owner: who has an account, invites, and codes for forgotten passwords. */
function Riders() {
  const list = useSignal<AccountList | null>(null);
  const code = useSignal<{ code: string; what: string } | null>(null);
  const { run, busy, error } = useAction();
  const load = async () => (list.value = await accountApi.riders());
  useEffect(() => void run(load), []);
  const l = list.value;
  return (
    <details>
      <summary>Riders and invites</summary>
      {l?.riders.map((r) => (
        <div class="row" key={r.id}>
          <span>
            {r.username}
            {r.owner && ' (owner)'}
            {r.blocked && ' (blocked)'}
          </span>
          {!r.owner && (
            <>
              <button disabled={busy.value} onClick={() => void run(async () => (code.value = { ...(await accountApi.resetCode(r.id)), what: `for ${r.username} to set a new password with` }))}>
                Password code
              </button>
              <button disabled={busy.value} onClick={() => void run(async () => (await accountApi.setBlocked(r.id, !r.blocked), await load()))}>
                {r.blocked ? 'Unblock' : 'Block'}
              </button>
            </>
          )}
        </div>
      ))}
      {l?.invites.map((i) => (
        <div class="row" key={i.id}>
          <span>
            Invite{i.note ? ` for ${i.note}` : ''}, until {new Date(i.expiresAt).toLocaleDateString()}
          </span>
          <button disabled={busy.value} onClick={() => void run(async () => (await accountApi.cancelInvite(i.id), await load()))}>
            Cancel invite
          </button>
        </div>
      ))}
      <Form onSend={(v) => void run(async () => ((code.value = { ...(await accountApi.invite(v.note!)), what: `for ${v.note} to create an account with` }), await load()))}>
        <Field label="Invite someone" name="note" autocomplete="off" />
        <button disabled={busy.value}>Make an invite code</button>
      </Form>
      {code.value && (
        <p role="status">
          <b class="code">{code.value.code}</b> {code.value.what}. It works once, within 7 days, and isn't shown again.
        </p>
      )}
      {error}
      <p class="hint">Each rider has their own rides, career, Gels and settings. Blocking someone stops them signing in and keeps their data.</p>
    </details>
  );
}

/** In place of the app, where the server requires signing in. */
export function SignInPage() {
  return (
    <main class="sign-in">
      <h1>Wattska</h1>
      <AccountCard focus={false} />
      <SourceLink />
    </main>
  );
}

export function AccountCard({ focus }: { focus: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const status = useSignal<AccountStatus | null>(null);
  const { run, busy, error } = useAction();
  useEffect(() => void accountApi.status().then((s) => (status.value = s), () => {}), []);
  const s = status.value;
  useEffect(() => {
    if (focus && s) ref.current?.scrollIntoView();
  }, [focus, !!s]);
  // Signed in to a server that has since had its logins switched off: there must still be a way out.
  if (!s && !rider) return null;
  const signedIn = !!rider && s?.user?.id === rider.id;
  if (signedIn) signInAgain.value = false;
  // Whose ride it is is settled when it starts; one waiting to be recovered is still this rider's.
  const midRide = !!ride.value && ride.value.state !== 'finished';
  return (
    <section class="card" id="account" ref={ref}>
      <h3>Account</h3>
      {rider && (
        <p>
          {s && !signedIn ? 'This device was signed in as' : 'Signed in as'} <b>{rider.username}</b>
          {rider.owner && (s?.required ? ', the owner' : ', the owner: the same rides and settings as without signing in')}.
        </p>
      )}
      {midRide ? (
        <p class="hint">Finish your ride before signing in or out.</p>
      ) : (
        <>
          {s && !signedIn && <SignIn setup={s.setupNeeded} required={s.required} />}
          {signedIn && <ChangePassword />}
          {signedIn && rider?.owner && <Riders />}
          {rider && (
            <button
              disabled={busy.value}
              onClick={() =>
                void run(async () => {
                  // A server without logins has nothing to end.
                  if (await accountApi.status()) await accountApi.signOut();
                  becomeRider(null);
                })
              }
            >
              Sign out
            </button>
          )}
          {rider && !rider.owner && <p class="hint">Rides not yet sent stay on this device for {rider.username} and are sent when they next sign in{recovery.value ? ', as does the unfinished ride' : ''}.</p>}
          {error}
        </>
      )}
    </section>
  );
}
