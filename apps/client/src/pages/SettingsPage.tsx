import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { BUILD } from '../build.ts';
import {
  effectiveCdA,
  estimateCdA,
  steadySpeed,
  DEFAULT_PHYSICS,
  HUD_TILES,
  setupIdFromName,
  totalMassKg,
  VIEWS,
  type RiderProfile,
  type Setup,
  type TrainerLink,
} from '@neutron/core';
import {
  activateSetup,
  activeSetup,
  deleteSetup,
  saveSetup,
  setups,
  setupsSync,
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
      <SetupsCard focus={section === 'setups'} />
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
        <label>
          Shifting
          <select value={p.shifting} onChange={(e) => set({ shifting: (e.target as HTMLSelectElement).value as 'virtual' | 'real' })}>
            <option value="real">Real gears (the bike's cassette on the trainer)</option>
            <option value="virtual">Virtual (one fixed cog, e.g. Zwift Cog): shift with the Click, ↑/↓ or on screen</option>
          </select>
        </label>
        {p.shifting === 'virtual' && (
          <div class="form-grid">
            <Num label="Cog teeth (fixed gear)" value={p.cogTeeth} onChange={(v) => set({ cogTeeth: v ?? 14 })} />
            <p class="hint">
              Physical gear {p.chainrings[0]}×{p.cogTeeth}. Use the chainring you ride on (first in the list above). 24 virtual
              gears; you start in gear 14.
            </p>
          </div>
        )}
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
        <h3>Trainer feel · {activeSetup.value.name}</h3>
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
        <p class="hint">
          Part of the active setup. Game speed always uses the full real gradient; this only changes what your legs feel.
          Difficulty scales climbs only: descents are sent in full so the trainer can spin you downhill.
        </p>
      </section>
      <StandUpSettingsCard />
      <ControlsCard />
      <AboutCard focus={section === 'about'} />
    </div>
  );
}

const TRAINER_LINKS: { id: TrainerLink; label: string }[] = [
  { id: 'ftms', label: 'Bluetooth (FTMS)' },
  { id: 'fec', label: 'Tacx FE-C over Bluetooth' },
  { id: 'sim', label: 'Simulator' },
];

function SetupsCard({ focus }: { focus: boolean }) {
  const editingId = useSignal(activeSetup.value.id);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView({ block: 'start' });
  }, [focus]);
  const list = setups.value;
  const s = list.find((x) => x.id === editingId.value) ?? activeSetup.value;
  const active = activeSetup.value.id;
  const save = (patch: Partial<Setup>) => saveSetup({ ...s, ...patch });
  const sync = setupsSync.value;
  return (
    <section class="card" id="setups" ref={ref}>
      <h3>Setups</h3>
      <p class="hint">
        A setup is a preset for a kind of session: the view, which devices to pair, the ride screen tiles, trainer feel,
        stand-up prompts and the ride you last chose with it. Each phone or laptop picks its own setup; the setups are stored
        on your server{sync === 'local' ? ' (offline: kept on this device for now)' : ''}.
      </p>
      <div class="seg wrap">
        {list.map((x) => (
          <button key={x.id} class={x.id === s.id ? 'on' : ''} onClick={() => (editingId.value = x.id)}>
            {x.name}
            {x.id === active ? ' ✓' : ''}
          </button>
        ))}
        <button
          onClick={() => {
            const name = `${s.name} copy`;
            const id = setupIdFromName(name, list.map((x) => x.id));
            saveSetup({ ...structuredClone(s), id, name });
            editingId.value = id;
          }}
        >
          + New (copy)
        </button>
      </div>
      <label>
        Name
        <input value={s.name} onChange={(e) => save({ name: (e.target as HTMLInputElement).value })} />
      </label>
      <label>
        View
        <select value={s.view} onChange={(e) => save({ view: (e.target as HTMLSelectElement).value as Setup['view'] })}>
          {VIEWS.map((v) => (
            <option key={v.id} value={v.id} disabled={!v.available}>
              {v.label}
              {v.available ? '' : ' (coming later)'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Trainer connection
        <select
          value={s.devices.trainer}
          onChange={(e) => save({ devices: { ...s.devices, trainer: (e.target as HTMLSelectElement).value as TrainerLink } })}
        >
          {TRAINER_LINKS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <div class="checks">
        Also pair:
        {(
          [
            ['hr', 'Heart rate'],
            ['cadence', 'Cadence sensor'],
            ['controller', 'Zwift Click'],
          ] as const
        ).map(([k, label]) => (
          <label class="check" key={k}>
            <input
              type="checkbox"
              checked={s.devices[k]}
              onChange={(e) => save({ devices: { ...s.devices, [k]: (e.target as HTMLInputElement).checked } })}
            />{' '}
            {label}
          </label>
        ))}
      </div>
      <div class="checks">
        Ride screen tiles:
        {HUD_TILES.map((t) => (
          <label class="check" key={t.id}>
            <input
              type="checkbox"
              checked={s.hud.includes(t.id)}
              disabled={s.hud.length === 1 && s.hud.includes(t.id)}
              onChange={(e) => {
                const on = (e.target as HTMLInputElement).checked;
                save({ hud: on ? [...s.hud, t.id] : s.hud.filter((h) => h !== t.id) });
              }}
            />{' '}
            {t.label}
          </label>
        ))}
      </div>
      <div class="btns">
        {s.id !== active ? (
          <button class="primary" onClick={() => activateSetup(s.id)}>
            Use on this device
          </button>
        ) : (
          <span class="hint">In use on this device.</span>
        )}
        {list.length > 1 && (
          <button
            class="danger"
            onClick={() => {
              if (!confirm(`Delete the setup "${s.name}"?`)) return;
              deleteSetup(s.id);
              editingId.value = activeSetup.value.id;
            }}
          >
            Delete
          </button>
        )}
        <span class="hint">{sync === 'saving' ? 'Saving…' : sync === 'saved' ? 'Saved.' : 'Saved on this device.'}</span>
      </div>
    </section>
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
      <h3>Stand-up prompts · {activeSetup.value.name}</h3>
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
        browser's gamepad support. "Up/down" change ERG watts or workout intensity; on a route they shift gear when virtual
        shifting is on (Rider settings), otherwise they change trainer difficulty.
      </p>
      <table class="laps">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>Action</th>
            <th style={{ textAlign: 'left' }}>Keyboard / remote</th>
            <th style={{ textAlign: 'left' }}>Gamepad</th>
            <th style={{ textAlign: 'left' }}>Zwift Click / Play</th>
          </tr>
        </thead>
        <tbody>
          {[
            ['Up', '↑ → PgUp + Vol+ Next', 'RB, d-pad ↑/→', '+, shift up'],
            ['Down', '↓ ← PgDn − Vol− Prev', 'LB, d-pad ↓/←', '−, shift down'],
            ['Start / pause', 'Space, Enter, Play/Pause', 'A', 'A'],
            ['Lap', 'L', 'B', 'B'],
            ['Skip workout step', 'S', 'X', 'Z'],
            ['Skip stand-up prompt', 'X', 'Y', 'Y'],
          ].map(([a, k, g, z]) => (
            <tr key={a}>
              <td style={{ textAlign: 'left' }}>{a}</td>
              <td style={{ textAlign: 'left' }}>{k}</td>
              <td style={{ textAlign: 'left' }}>{g}</td>
              <td style={{ textAlign: 'left' }}>{z}</td>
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
        Android may keep the volume keys for itself; the other keys work on every platform. Pair a Zwift Click on the Devices
        page. Its + and − act like Up and Down here, so with virtual shifting they change gear.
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
