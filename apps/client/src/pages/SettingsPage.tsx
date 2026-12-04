import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { BUILD } from '../build.ts';
import { effectiveCdA, estimateCdA, steadySpeed, DEFAULT_PHYSICS, totalMassKg, type RiderProfile } from '@neutron/core';
import {
  checkServer,
  compatibility,
  feel,
  lastInput,
  profile,
  reloadApp,
  saveFeel,
  saveProfile,
  saveStandUp,
  serverBuild,
  serverOnline,
  standUpSettings,
} from '../store.ts';

function Num({
  label,
  value,
  step = 1,
  onChange,
  placeholder,
}: {
  label: string;
  value: number | undefined;
  step?: number;
  onChange: (v: number | undefined) => void;
  placeholder?: string;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        step={step}
        value={value ?? ''}
        placeholder={placeholder}
        onInput={(e) => {
          const raw = (e.target as HTMLInputElement).value;
          onChange(raw === '' ? undefined : Number(raw));
        }}
      />
    </label>
  );
}

export function SettingsPage({ section }: { section?: string | null }) {
  const draft = useSignal<RiderProfile>({ ...profile.value });
  const saved = useSignal<string | null>(null);
  const p = draft.value;
  const set = (patch: Partial<RiderProfile>) => (draft.value = { ...draft.value, ...patch });
  const phys = { ...DEFAULT_PHYSICS, massKg: totalMassKg(p), cdaM2: effectiveCdA(p), crr: p.crr };
  const v200 = steadySpeed(200, 0, phys) * 3.6;
  const v300at5 = steadySpeed(300, 0.05, phys) * 3.6;
  const f = feel.value;

  return (
    <div class="page">
      <section class="card">
        <h3>Rider</h3>
        <p class="hint">
          Stored on your server{serverOnline.value ? '' : ' (offline: saved on this device for now)'}, never in the code
          repository.
        </p>
        <div class="form-grid">
          <Num label="Rider weight (kg)" value={p.riderMassKg} step={0.1} onChange={(v) => set({ riderMassKg: v ?? 0 })} />
          <Num label="Bike weight (kg)" value={p.bikeMassKg} step={0.1} onChange={(v) => set({ bikeMassKg: v ?? 0 })} />
          <Num label="Height (cm)" value={p.heightCm} onChange={(v) => set({ heightCm: v ?? 0 })} />
          <Num label="FTP (W), if known" value={p.ftpW} onChange={(v) => set({ ftpW: v })} placeholder="unknown" />
          <Num
            label="Drag area CdA (m²)"
            value={p.cdaM2}
            step={0.005}
            onChange={(v) => set({ cdaM2: v })}
            placeholder={`auto: ${estimateCdA(p.heightCm, p.riderMassKg)}`}
          />
          <Num label="Rolling resistance Crr" value={p.crr} step={0.0005} onChange={(v) => set({ crr: v ?? 0.004 })} />
        </div>
        <label>
          Chainrings (teeth, comma separated)
          <input value={p.chainrings.join(', ')} onChange={(e) => set({ chainrings: parseTeeth((e.target as HTMLInputElement).value) ?? p.chainrings })} />
        </label>
        <label>
          Cassette (teeth, smallest first)
          <input value={p.cassette.join(', ')} onChange={(e) => set({ cassette: parseTeeth((e.target as HTMLInputElement).value) ?? p.cassette })} />
        </label>
        <p class="hint">
          With these settings: 200 W on the flat ≈ {v200.toFixed(1)} km/h; 300 W up 5% ≈ {v300at5.toFixed(1)} km/h.
        </p>
        <div class="btns">
          <button
            class="primary"
            onClick={async () => {
              await saveProfile(draft.value);
              draft.value = { ...profile.value };
              saved.value = 'Saved.';
            }}
          >
            Save rider
          </button>
          {saved.value && <span class="hint">{saved.value}</span>}
        </div>
      </section>
      <section class="card">
        <h3>Trainer feel</h3>
        <label class="slider">
          Difficulty (share of real gradient) <b>{f.difficultyPct}%</b>
          <input type="range" min={0} max={100} step={5} value={f.difficultyPct} onInput={(e) => saveFeel({ ...f, difficultyPct: +(e.target as HTMLInputElement).value })} />
        </label>
        <label class="slider">
          Steepest descent sent to trainer <b>{(f.minGrade * 100).toFixed(0)}%</b>
          <input type="range" min={-15} max={0} step={1} value={f.minGrade * 100} onInput={(e) => saveFeel({ ...f, minGrade: +(e.target as HTMLInputElement).value / 100 })} />
        </label>
        <label class="slider">
          Steepest climb sent to trainer <b>{(f.maxGrade * 100).toFixed(0)}%</b>
          <input type="range" min={5} max={25} step={1} value={f.maxGrade * 100} onInput={(e) => saveFeel({ ...f, maxGrade: +(e.target as HTMLInputElement).value / 100 })} />
        </label>
        <p class="hint">Saved on this device. Game speed always uses the full real gradient; this only changes what your legs feel.</p>
      </section>
      <StandUpSettingsCard />
      <ControlsCard />
      <AboutCard focus={section === 'about'} />
    </div>
  );
}

function parseTeeth(s: string): number[] | undefined {
  const t = s
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
  return t.length && t.every((n) => Number.isInteger(n) && n >= 9 && n <= 60) ? t : undefined;
}

function StandUpSettingsCard() {
  const s = standUpSettings.value;
  return (
    <section class="card">
      <h3>Stand-up prompts</h3>
      <p class="hint">
        Short out-of-the-saddle efforts for comfort, scored as a mini-challenge. A prompt counts as done unless you skip it.
      </p>
      <label class="check">
        <input type="checkbox" checked={s.enabled} onChange={(e) => saveStandUp({ ...s, enabled: (e.target as HTMLInputElement).checked })} />{' '}
        Enable stand-up prompts
      </label>
      {s.enabled && (
        <>
          <label class="slider">
            Every <b>{s.everyMin ? `${s.everyMin} min` : 'off (climbs only)'}</b>
            <input type="range" min={0} max={30} step={1} value={s.everyMin} onInput={(e) => saveStandUp({ ...s, everyMin: +(e.target as HTMLInputElement).value })} />
          </label>
          <label class="slider">
            For <b>{s.durationS} s</b>
            <input type="range" min={10} max={90} step={5} value={s.durationS} onInput={(e) => saveStandUp({ ...s, durationS: +(e.target as HTMLInputElement).value })} />
          </label>
          <label class="check">
            <input type="checkbox" checked={s.onClimbs} onChange={(e) => saveStandUp({ ...s, onClimbs: (e.target as HTMLInputElement).checked })} />{' '}
            Also prompt at the foot of climbs steeper than {(s.climbGrade * 100).toFixed(0)}%
          </label>
        </>
      )}
    </section>
  );
}

function ControlsCard() {
  const li = lastInput.value;
  return (
    <section class="card">
      <h3>Controls &amp; remotes</h3>
      <p class="hint">
        Bluetooth media/page-turner remotes pair with the phone or laptop as keyboards; game controllers work through the
        browser's gamepad support. "Up/down" change ERG watts, workout intensity, or trainer difficulty depending on the ride
        mode.
      </p>
      <table class="laps">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>Action</th>
            <th style={{ textAlign: 'left' }}>Keyboard / remote</th>
            <th style={{ textAlign: 'left' }}>Gamepad</th>
          </tr>
        </thead>
        <tbody>
          {[
            ['Up', '↑ → PgUp + Vol+ Next', 'RB, d-pad ↑/→'],
            ['Down', '↓ ← PgDn − Vol− Prev', 'LB, d-pad ↓/←'],
            ['Start / pause', 'Space, Enter, Play/Pause', 'A'],
            ['Lap', 'L', 'B'],
            ['Skip workout step', 'S', 'X'],
            ['Skip stand-up prompt', 'X', 'Y'],
          ].map(([a, k, g]) => (
            <tr key={a}>
              <td style={{ textAlign: 'left' }}>{a}</td>
              <td style={{ textAlign: 'left' }}>{k}</td>
              <td style={{ textAlign: 'left' }}>{g}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Press a button to test:{' '}
        {li ? (
          <>
            <span class="kbd">{li.code}</span> from {li.source} → {li.action ?? <i>not mapped</i>}
          </>
        ) : (
          <span class="hint">nothing yet</span>
        )}
      </p>
      <p class="hint">
        Android may keep the volume keys for itself; the other keys work on every platform. Zwift Click support comes with
        virtual shifting.
      </p>
    </section>
  );
}

const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown';

/** Text for bug reports: versions and platform, nothing personal. */
export function bugReportText(): string {
  const s = serverBuild.value;
  return [
    `Neutron app: ${BUILD.version} (built ${BUILD.builtAt})`,
    `Neutron server: ${s ? `${s.version} (built ${s.builtAt || 'unknown'})` : 'not reachable'}`,
    `Browser: ${navigator.userAgent}`,
    `Screen: ${screen.width}×${screen.height} @${devicePixelRatio}x, viewport ${innerWidth}×${innerHeight}`,
  ].join('\n');
}

function AboutCard({ focus }: { focus: boolean }) {
  const s = serverBuild.value;
  const c = compatibility.value;
  const copied = useSignal(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    void checkServer();
  }, []);
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView({ block: 'start' });
  }, [focus]);
  return (
    <section class="card" id="about" ref={ref}>
      <h3>About this version</h3>
      <dl class="about">
        <dt>App</dt>
        <dd>{BUILD.version}</dd>
        <dt>App built</dt>
        <dd>{when(BUILD.builtAt)}</dd>
        <dt>Server</dt>
        <dd>{s ? s.version : serverOnline.value === false ? 'offline' : '…'}</dd>
        {s?.builtAt && (
          <>
            <dt>Server built</dt>
            <dd>{when(s.builtAt)}</dd>
          </>
        )}
        <dt>Compatible</dt>
        <dd>{!c ? '–' : c.ok ? (c.exact ? 'yes (same version)' : 'yes') : `no: ${c.reason}`}</dd>
      </dl>
      <div class="btns">
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(bugReportText());
            copied.value = true;
          }}
        >
          Copy details for a bug report
        </button>
        <button onClick={() => void reloadApp()}>Check for app update</button>
        {copied.value && <span class="hint">Copied.</span>}
      </div>
      <p class="hint">
        Versions follow semantic versioning. A build marked <code>-dev</code> is newer than the last release; <code>.dirty</code>{' '}
        means it was built with uncommitted changes. The app and server work together when they share the same release line
        (for 0.x, the same minor version).
      </p>
    </section>
  );
}
