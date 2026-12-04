import { useSignal } from '@preact/signals';
import { effectiveCdA, estimateCdA, steadySpeed, DEFAULT_PHYSICS, totalMassKg, type RiderProfile } from '@neutron/core';
import { feel, profile, saveFeel, saveProfile, serverOnline } from '../store.ts';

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

export function SettingsPage() {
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
