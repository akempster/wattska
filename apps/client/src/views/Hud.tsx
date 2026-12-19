import { fmtDuration, fmtGrade, fmtKm, fmtKmh, type HudTileId, type RideSnapshot } from '@neutron/core';

function Tile({
  label,
  value,
  unit,
  big,
  tone,
  chip,
}: {
  label: string;
  value: string;
  unit?: string;
  big?: boolean;
  tone?: string;
  /** A short coloured badge after the value (the heart-rate zone). */
  chip?: { text: string; colour: string; title: string };
}) {
  return (
    <div class={`tile${big ? ' big' : ''}`} style={tone ? { color: tone } : undefined}>
      <div class="tile-label">{label}</div>
      <div class="tile-value">
        {value}
        {unit && <span class="tile-unit">{unit}</span>}
        {chip && (
          <span class="tile-chip" style={{ background: chip.colour }} title={chip.title}>
            {chip.text}
          </span>
        )}
      </div>
    </div>
  );
}

/** Gear number with a bar showing where it sits between easiest (left) and hardest (right). */
function GearTile({ n, of }: { n: number; of: number }) {
  return (
    <div class="tile gear-tile" aria-label={`Gear ${n} of ${of}`}>
      <div class="tile-label">Gear</div>
      <div class="tile-value">{n}</div>
      <div class="gear-bar" aria-hidden="true">
        {Array.from({ length: of }, (_, i) => (
          <span key={i} class={i + 1 === n ? 'on' : i + 1 < n ? 'below' : ''} />
        ))}
      </div>
    </div>
  );
}

/** The bike's own gear as worked out from cadence and trainer speed; only its ratio while it could be one of several. */
function RealGearTile({ g }: { g: NonNullable<RideSnapshot['realGear']> | null }) {
  return <Tile label="Gear" value={!g ? '–' : g.ring ? `${g.ring}×${g.cog}` : `≈${g.ratio.toFixed(1)}`} unit={g && !g.ring ? ': 1' : undefined} />;
}

const dash = (v: number | null | undefined, digits = 0) => (v == null ? '–' : v.toFixed(digits));

function gradeTone(raw: number): string | undefined {
  const g = Math.round(raw * 1000) / 1000; // steady at colour boundaries (e.g. exactly 5 %)
  if (g >= 0.08) return '#ff6b8b';
  if (g >= 0.05) return '#ffa94d';
  if (g >= 0.02) return '#ffd43b';
  if (g <= -0.01) return '#74c0fc';
  return undefined;
}

/** Zone 1–5 colours, as for power. */
const HR_TONES = ['#adb5bd', '#74c0fc', '#8ce99a', '#ffa94d', '#ff6b8b'];

/** Virtual shifting is on and the trainer simulates the road (so gears mean something). */
export const shifting = (s: RideSnapshot) => !!s.gear && (s.mode === 'sim' || (s.mode === 'workout' && s.workout?.targetW == null));

/** `gear`: show the gear tile (the ride page hides it when on-screen shift buttons show the gear instead). */
export function Hud({ s, ftp, tiles, gear = true }: { s: RideSnapshot; ftp?: number; tiles?: HudTileId[]; gear?: boolean }) {
  const show = (id: HudTileId) => !tiles || tiles.includes(id);
  const zone = ftp && s.power3sW != null ? s.power3sW / ftp : null;
  const powerTone = zone == null ? undefined : zone < 0.56 ? '#adb5bd' : zone < 0.76 ? '#74c0fc' : zone < 0.91 ? '#8ce99a' : zone < 1.06 ? '#ffd43b' : zone < 1.21 ? '#ffa94d' : '#ff6b8b';
  return (
    <div class="hud">
      {show('power') && <Tile
        label={
          s.mode === 'erg'
            ? `Power · ERG ${s.ergWatts}`
            : s.workout?.targetW != null && !s.workout.done
              ? `Power · target ${s.workout.targetW}`
              : 'Power 3s'
        } value={dash(s.power3sW)} unit="W" big tone={powerTone} />}
      {/* The gear is how virtual shifting talks back, so it always shows while shifting with a remote. */}
      {gear && shifting(s) && <GearTile n={s.gear!.n} of={s.gear!.of} />}
      {s.realGear !== undefined && <RealGearTile g={s.realGear} />}
      {show('hr') && (
        <Tile
          label="Heart rate"
          value={dash(s.heartRateBpm)}
          unit="bpm"
          tone={s.hrZone == null ? undefined : HR_TONES[Math.floor(s.hrZone) - 1]}
          // The zone as a badge: in the label it was cut off on a phone.
          chip={
            s.hrZone == null
              ? undefined
              : { text: `Z${s.hrZone.toFixed(1)}`, colour: HR_TONES[Math.floor(s.hrZone) - 1]!, title: `Heart-rate zone ${s.hrZone.toFixed(1)}` }
          }
        />
      )}
      {show('cadence') && <Tile label="Cadence" value={dash(s.cadenceRpm)} unit="rpm" />}
      {show('speed') && <Tile label="Speed" value={fmtKmh(s.speedMs)} unit="km/h" />}
      {show('grade') && <Tile label="Grade" value={fmtGrade(s.grade)} unit="%" tone={gradeTone(s.grade)} />}
      {show('distance') && <Tile label="Distance" value={fmtKm(s.distanceM)} unit="km" />}
      {show('time') && <Tile label={s.autoPaused ? 'Time · auto-paused' : s.state === 'paused' ? 'Time · paused' : 'Time'} value={fmtDuration(s.movingMs)} />}
      {show('lap') && <Tile label={`Lap ${s.lapCount}`} value={fmtKm(s.lapDistanceM)} unit="km" />}
    </div>
  );
}
