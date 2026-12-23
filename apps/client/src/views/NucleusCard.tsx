/** Settings → Nucleus: link this server to a Nucleus, see how it's going, unlink (docs/nucleus.md). */
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { NucleusStatus } from '@neutron/core';
import { api } from '../api.ts';
import { profile, refreshProfile, serverOnline } from '../store.ts';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function NucleusCard() {
  const status = useSignal<NucleusStatus | null>(null);
  const url = useSignal('');
  const token = useSignal('');
  const busy = useSignal(false);
  const err = useSignal<string | null>(null);

  const run = async (f: () => Promise<NucleusStatus>) => {
    busy.value = true;
    err.value = null;
    try {
      status.value = await f();
    } catch (e) {
      err.value = (e as Error).message;
    }
    busy.value = false;
  };
  useEffect(() => {
    void run(api.nucleus);
  }, [serverOnline.value, profile.value]);
  const s = status.value;
  const syncing = !!s?.linked && s.syncing;
  // While it's sending, follow along.
  useEffect(() => {
    if (!syncing) return void refreshProfile(); // it may have brought a new weight
    const t = setInterval(() => void api.nucleus().then((x) => (status.value = x), () => {}), 1500);
    return () => clearInterval(t);
  }, [syncing]);
  if (!s) return null;

  return (
    <section class="card" id="nucleus">
      <h3>Nucleus</h3>
      {s.linked ? (
        <>
          <p>
            Linked to{' '}
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              {new URL(s.url).host}
            </a>{' '}
            as <b>{s.user}</b>. Your finished rides are sent there, and weight, FTP and max heart rate are kept the same in both. The newest wins.
          </p>
          <p class="hint" aria-live="polite">
            {count(s.sent, 'ride')} sent{s.waiting > 0 && `, ${s.waiting} waiting`}
            {s.refused ? `, ${s.refused} turned down` : ''}.{' '}
            {s.syncing ? 'Syncing…' : s.lastSyncAt ? `Last synced ${new Date(s.lastSyncAt).toLocaleString()}.` : ''}
          </p>
          {s.signedOut ? <p class="hint">{count(s.signedOut, 'ride')} done signed out stay{s.signedOut === 1 ? 's' : ''} here, as they may not be yours.</p> : null}
          {s.error && !s.syncing && <p class="hint">{s.error}. It keeps trying, and nothing is lost meanwhile.</p>}
          <div class="btns">
            <button
              disabled={busy.value || s.syncing}
              onClick={() => run(api.syncNucleus)}
            >
              Sync now
            </button>
            <button
              disabled={busy.value}
              onClick={() => {
                if (confirm('Unlink Nucleus? Both keep what they have; nothing more is sent.')) void run(api.unlinkNucleus);
              }}
            >
              Unlink
            </button>
          </div>
        </>
      ) : s.signIn ? (
        <p class="hint">Sign in under Account to link to Nucleus, or to see how the link is doing.</p>
      ) : (
        <form
          class="nucleus-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await api.linkNucleus(url.value, token.value);
              token.value = '';
              await refreshProfile();
              return r;
            });
          }}
        >
          <p class="hint">
            Optional: neutron works fully without it. Nucleus is a separate app you host yourself for weight, training and other health data. Linked, it gets your
            finished rides, and weight, FTP and max heart rate stay the same in both. Where both have a value now, the one in Nucleus is used.
          </p>
          <div class="form-grid">
            <label>
              Address
              <input type="url" value={url.value} placeholder="https://nucleus.example.org" required onInput={(e) => (url.value = (e.target as HTMLInputElement).value)} />
            </label>
            <label>
              Token (in Nucleus: Account → Connected apps)
              <input type="password" value={token.value} autoComplete="off" required onInput={(e) => (token.value = (e.target as HTMLInputElement).value)} />
            </label>
          </div>
          <div class="btns">
            <button type="submit" disabled={busy.value}>
              {busy.value ? 'Linking…' : 'Link'}
            </button>
          </div>
        </form>
      )}
      {err.value && <p class="hint" role="alert">{err.value}</p>}
    </section>
  );
}
