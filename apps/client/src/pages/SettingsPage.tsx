import { useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { BUILD } from '../build.ts';
import { api } from '../api.ts';
import { AccountCard } from '../views/Account.tsx';
import { MaxHrOffer } from '../views/MaxHrOffer.tsx';
import { OwnHubCard } from '../views/OwnHubCard.tsx';
import { SourceLink } from '../views/SourceLink.tsx';
import { QUALITY_PREFS, qualityPref, setQualityPref, type QualityPref } from '../views/chase/quality.ts';
import { SKY_PREFS, setSkyPref, skyPref, type SkyPref } from '../views/chase/sky.ts';
import { shell } from '@wattska/devices';
import {
  CURRENCY,
  fmtCurrency,
  DEFAULT_JERSEY_COLOUR,
  effectiveCdA,
  estimateCdA,
  steadySpeed,
  DEFAULT_PHYSICS,
  bindingsFor,
  CONTROL_ACTIONS,
  DEFAULT_BINDINGS,
  HUD_TILES,
  normaliseBindings,
  setupIdFromName,
  type ControlActionId,
  type InputSource,
  totalMassKg,
  VIEWS,
  type RiderProfile,
  type Setup,
  type TrainerLink,
} from '@wattska/core';
import {
  activateSetup,
  activeSetup,
  exploration,
  gelBalance,
  setOpenAll,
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
  rideUnderWay,
  saveFeel,
  saveProfile,
  saveStandUp,
  serverBuild,
  serverOnline,
  standUpSettings,
  updateActiveSetup,
} from '../store.ts';

/** The highest heart rate in your stored rides, offered as max HR when it beats it. */
function RideMaxHr() {
  const best = useSignal<{ bpm: number; date?: string } | null>(null);
  useEffect(() => {
    api.maxHr().then((r) => (best.value = r.best), () => {});
  }, []);
  const b = best.value;
  if (!b) return null;
  const when = b.date ? ` (${new Date(b.date).toLocaleDateString()})` : '';
  return <MaxHrOffer bpm={b.bpm} where={`Your rides${when}`} />;
}

/** 3D detail: kept on this device, since setups are shared between devices. */
function QualityChoice() {
  const q = useSignal<QualityPref>(qualityPref());
  return (
    <label>
      3D quality on this device
      <select
        value={q.value}
        onChange={(e) => {
          q.value = (e.target as HTMLSelectElement).value as QualityPref;
          setQualityPref(q.value);
        }}
      >
        {QUALITY_PREFS.filter((o) => o.id !== 'tour' || !matchMedia('(pointer: coarse)').matches).map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Time of day and weather in the 3D view: kept on this device, like 3D quality. Applies within a minute during a ride. */
function SkyChoice() {
  const s = useSignal<SkyPref>(skyPref());
  return (
    <label>
      3D sky
      <select
        value={s.value}
        onChange={(e) => {
          s.value = (e.target as HTMLSelectElement).value as SkyPref;
          setSkyPref(s.value);
        }}
      >
        {SKY_PREFS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * A text box that leaves what's being typed alone ("70." on the way to 70.5) and shows the stored
 * value again on leaving it.
 */
function TypedInput({ value, onText, ...rest }: { value: string; onText: (raw: string) => void; placeholder?: string; inputMode?: 'decimal' | 'numeric' }) {
  const typing = useSignal<string | null>(null);
  return (
    <input
      {...rest}
      type="text"
      autocomplete="off"
      value={typing.value ?? value}
      onInput={(e) => {
        typing.value = (e.target as HTMLInputElement).value;
        onText(typing.value);
      }}
      onBlur={() => (typing.value = null)}
    />
  );
}

/** A number box. `required`: emptied, it keeps the last number; otherwise empty means not known. */
function Num({
  label,
  value,
  decimals = 0,
  required,
  onChange,
  placeholder,
}: {
  label: string;
  value: number | undefined;
  decimals?: number;
  placeholder?: string;
} & ({ required: true; onChange: (v: number) => void } | { required?: false; onChange: (v: number | undefined) => void })) {
  return (
    <label>
      {label}
      <TypedInput
        inputMode={decimals ? 'decimal' : 'numeric'}
        value={value == null ? '' : String(value)}
        placeholder={placeholder}
        onText={(raw) => {
          const t = raw.trim().replace(',', '.');
          if (/^(\d+\.?\d*|\.\d+)$/.test(t)) onChange(+Number(t).toFixed(decimals));
          else if (!t && !required) onChange(undefined);
        }}
      />
    </label>
  );
}

/** Locked roads on or off. */
function ExploringCard({ focus }: { focus: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const err = useSignal<string | null>(null);
  useEffect(() => {
    if (focus) ref.current?.scrollIntoView();
  }, [focus]);
  const v = exploration.value;
  if (!v) return null;
  return (
    <section class="card" id="exploring" ref={ref}>
      <h3>Exploring</h3>
      <p class="hint">
        Most roads start locked, under mist. Riding earns {CURRENCY.many}, above all the first time you finish a course, and they unlock more roads. You have{' '}
        {fmtCurrency(gelBalance.value)}.
      </p>
      <label class="check">
        <input
          type="checkbox"
          checked={v.openAll}
          onChange={async (e) => {
            const box = e.target as HTMLInputElement;
            err.value = null;
            try {
              await setOpenAll(box.checked);
            } catch (er) {
              box.checked = v.openAll;
              err.value = `Not changed: ${(er as Error).message}`;
            }
          }}
        />
        Unlock everything <span class="hint">(no locked roads and no mist; switch it off to carry on exploring where you were)</span>
      </label>
      {err.value && <p class="hint">{err.value}</p>}
    </section>
  );
}

export function SettingsPage({ section }: { section?: string | null }) {
  // Only what is changed here is kept apart: the rest follows the profile, which OwnHub or another device may update.
  const edits = useSignal<Partial<RiderProfile>>({});
  const saved = useSignal<string | null>(null);
  const p: RiderProfile = { ...profile.value, ...edits.value };
  const set = (patch: Partial<RiderProfile>) => (edits.value = { ...edits.value, ...patch });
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
          <Num label="Rider weight (kg)" value={p.riderMassKg} decimals={1} required onChange={(v) => set({ riderMassKg: v })} />
          <Num label="Bike weight (kg)" value={p.bikeMassKg} decimals={1} required onChange={(v) => set({ bikeMassKg: v })} />
          <Num label="Height (cm)" value={p.heightCm} decimals={1} required onChange={(v) => set({ heightCm: v })} />
          <Num label="FTP (W), if known" value={p.ftpW} onChange={(v) => set({ ftpW: v })} placeholder="unknown" />
          <Num label="Max heart rate (bpm), for HR zones" value={p.maxHrBpm} onChange={(v) => set({ maxHrBpm: v })} placeholder="unknown" />
          <RideMaxHr />
          <label>
            Jersey colour (3D view)
            <span class="jersey-pick">
              <input type="color" value={p.jerseyColour ?? DEFAULT_JERSEY_COLOUR} onChange={(e) => set({ jerseyColour: (e.target as HTMLInputElement).value })} />
              {p.jerseyColour && (
                <button type="button" onClick={() => set({ jerseyColour: undefined })}>
                  Default
                </button>
              )}
            </span>
          </label>
          <Num
            label="Drag area CdA (m²)"
            value={p.cdaM2}
            decimals={3}
            onChange={(v) => set({ cdaM2: v })}
            placeholder={`auto: ${estimateCdA(p.heightCm, p.riderMassKg)}`}
          />
          <Num label="Rolling resistance Crr" value={p.crr} decimals={4} required onChange={(v) => set({ crr: v })} />
        </div>
        <label>
          Chainrings (teeth, comma separated)
          <TypedInput value={p.chainrings.join(', ')} onText={(t) => set({ chainrings: parseTeeth(t) ?? p.chainrings })} />
        </label>
        <label>
          Cassette (teeth, smallest first)
          <TypedInput value={p.cassette.join(', ')} onText={(t) => set({ cassette: parseTeeth(t) ?? p.cassette })} />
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
            <Num label="Cog teeth (fixed gear)" value={p.cogTeeth} required onChange={(v) => set({ cogTeeth: v })} />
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
              await saveProfile({ ...profile.value, ...edits.value });
              edits.value = {};
              saved.value = 'Saved.';
            }}
          >
            Save rider
          </button>
          {saved.value && <span class="hint">{saved.value}</span>}
        </div>
      </section>
      <ExploringCard focus={section === 'exploring'} />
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
          100% is the real road: with real gears, climbs feel as they would outside. Difficulty scales climbs only: descents are sent in full so the trainer can spin you downhill.
        </p>
      </section>
      <StandUpSettingsCard />
      <ControlsCard />
      <AccountCard focus={section === 'account'} />
      <OwnHubCard />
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
      {s.view === 'chase' && (
        <>
          <QualityChoice />
          <SkyChoice />
        </>
      )}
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
      {s.devices.trainer === 'ftms' && (
        <p class="hint">
          Standard Bluetooth (FTMS) has no way to tell the trainer your weight, so hills may feel a little light or heavy. A Tacx can use FE-C, which does. Your speed on
          the road always uses your own weight.
        </p>
      )}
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

const SOURCES: { id: InputSource; label: string }[] = [
  { id: 'click', label: 'Zwift Click / Play / Ride' },
  { id: 'key', label: 'Keyboard & remotes' },
  { id: 'pad', label: 'Gamepad' },
];

/** Friendlier names for input codes. */
function inputLabel(input: string): string {
  const [src, code = ''] = input.split(/:(.*)/s);
  if (src === 'pad') {
    const names: Record<string, string> = {
      '0': 'A / ✕', '1': 'B / ○', '2': 'X / □', '3': 'Y / △', '4': 'LB', '5': 'RB', '6': 'LT', '7': 'RT',
      '12': 'D-pad ↑', '13': 'D-pad ↓', '14': 'D-pad ←', '15': 'D-pad →',
    };
    return names[code] ?? `Button ${code}`;
  }
  if (src === 'click') {
    const names: Record<string, string> = {
      up: 'Up', down: 'Down', left: 'Left', right: 'Right', a: 'A', b: 'B', y: 'Y', z: 'Z', plus: '+ (Click v1)',
      minus: '− (Click v1)', shiftUpLeft: 'Shift up (left)', shiftUpRight: 'Shift up (right)',
      shiftDownLeft: 'Shift down (left)', shiftDownRight: 'Shift down (right)',
    };
    return names[code] ?? code;
  }
  const keys: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space' };
  return keys[code] ?? code;
}

function ControlsCard() {
  const li = lastInput.value;
  const source = useSignal<InputSource>('click');
  const learning = useSignal<number | null>(null);
  const overrides = activeSetup.value.controls;
  const setBinding = (input: string, action: ControlActionId) =>
    updateActiveSetup({ controls: normaliseBindings({ ...overrides, [input]: action }) });

  // "Add a button": the next input pressed that has no row yet gets one (set to Nothing until you pick an action).
  useEffect(() => {
    if (learning.value == null || !li || li.at <= learning.value) return;
    learning.value = null;
    if (!(li.input in DEFAULT_BINDINGS) && !(li.input in overrides)) setBinding(li.input, 'none');
    source.value = li.input.split(':')[0] as InputSource;
  }, [li?.at]);

  const rows = bindingsFor(overrides, source.value);
  const changed = Object.keys(overrides).length;
  return (
    <section class="card" id="controls">
      <h3>Controls &amp; remotes · {activeSetup.value.name}</h3>
      <p class="hint">
        What each button or key does. Part of the active setup. "Up/down" change ERG watts or workout intensity; on a
        route they shift gear when virtual shifting is on (Rider settings), otherwise they change trainer difficulty.
        Left and right turn at junctions and change lanes.
      </p>
      <label class="check">
        <input
          type="checkbox"
          checked={activeSetup.value.ride.gearButtons}
          onChange={(e) => updateActiveSetup({ ride: { ...activeSetup.value.ride, gearButtons: (e.target as HTMLInputElement).checked } })}
        />
        Gear buttons on the ride screen even with a remote connected
      </label>
      <div class="seg wrap">
        {SOURCES.map((src) => (
          <button key={src.id} class={source.value === src.id ? 'on' : ''} onClick={() => (source.value = src.id)}>
            {src.label}
          </button>
        ))}
      </div>
      <table class="laps bindings">
        <thead>
          <tr>
            <th style={{ textAlign: 'left' }}>Button</th>
            <th style={{ textAlign: 'left' }}>Does</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([input, action]) => {
            const custom = input in overrides;
            const lit = li && li.input === input && Date.now() - li.at < 2000;
            return (
              <tr key={input} class={lit ? 'lit' : ''}>
                <td style={{ textAlign: 'left' }}>
                  <span class="kbd">{inputLabel(input)}</span>
                  {custom && <span class="hint"> · changed</span>}
                </td>
                <td style={{ textAlign: 'left' }}>
                  <select
                    value={action}
                    aria-label={`Action for ${inputLabel(input)}`}
                    onChange={(e) => setBinding(input, (e.target as HTMLSelectElement).value as ControlActionId)}
                  >
                    {CONTROL_ACTIONS.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div class="btns">
        <button onClick={() => (learning.value = Date.now())} disabled={learning.value != null}>
          {learning.value != null ? 'Press the button now…' : 'Add a button (press it)'}
        </button>
        <button
          disabled={!changed}
          onClick={() => {
            if (confirm('Reset all buttons and keys to the defaults for this setup?')) updateActiveSetup({ controls: {} });
          }}
        >
          Reset to defaults{changed ? ` (${changed} changed)` : ''}
        </button>
      </div>
      <p>
        Press a button to test:{' '}
        {li ? (
          <>
            <span class="kbd">{inputLabel(li.input)}</span> from {li.source} →{' '}
            {li.action ? CONTROL_ACTIONS.find((a) => a.id === li.action)?.label ?? li.action : <i>nothing</i>}
          </>
        ) : (
          <span class="hint">nothing yet</span>
        )}
      </p>
      <p class="hint">
        Android may keep the volume keys for itself. Pair a Zwift Click on the Devices page; its buttons show up in the
        test line above when pressed.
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
    `Wattska app: ${BUILD.version} (built ${BUILD.builtAt})`,
    `Wattska server: ${s ? `${s.version} (built ${s.builtAt || 'unknown'})` : 'not reachable'}`,
    `Browser: ${navigator.userAgent}`,
    `Bluetooth: ${shell() === 'native' ? 'Android app (native)' : 'Web Bluetooth'}`,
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
        <button disabled={rideUnderWay.value} title={rideUnderWay.value ? 'After the ride: updating reloads the app' : undefined} onClick={() => void reloadApp()}>Check for app update</button>
        {copied.value && <span class="hint">Copied.</span>}
      </div>
      <p class="hint">
        Versions follow semantic versioning. A build marked <code>-dev</code> is newer than the last release; <code>.dirty</code>{' '}
        means it was built with uncommitted changes. The app and server work together when they share the same release line
        (for 0.x, the same minor version).
      </p>
      <SourceLink />
    </section>
  );
}
