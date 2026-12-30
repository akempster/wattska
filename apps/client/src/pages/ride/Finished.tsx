/** The finish screen: the ride saved, bests, career gains and what to do next. */
import { type CareerDelta, fmtCurrency, fmtDuration, fmtKm, testHeldBack, unlockedBetween } from '@wattska/core';
import { useSignal } from '@preact/signals';
import { downloadBytes, type PersonalBest } from '../../api.ts';
import { BUILD } from '../../build.ts';
import { exploration, finished, gelBalance, profile, saveProfile } from '../../store.ts';
import { AchievementBadge, LevelBar, recordValue } from '../../views/Career.tsx';
import { HrZones } from '../../views/HrZones.tsx';
import { JoinRides } from '../../views/JoinRides.tsx';
import { MaxHrOffer } from '../../views/MaxHrOffer.tsx';
import { SegmentResults } from '../../views/Segments.tsx';
import { TestRideMarkers } from '../../views/TestRide.tsx';

const DUR_LABEL = (s: number) => (s < 60 ? `${s} s` : s < 3600 ? `${s / 60} min` : `${s / 3600} h`);

function pbText(p: PersonalBest): string {
  switch (p.kind) {
    case 'power':
      return `${DUR_LABEL(p.durationS)} power: ${p.value} W${p.previous ? ` (was ${p.previous})` : ''}`;
    case 'distance':
      return `Longest ride: ${fmtKm(p.value, 1)} km`;
    case 'duration':
      return `Longest time: ${fmtDuration(p.value * 1000)}`;
    case 'climb':
      return `Most climbing: ${p.value} m`;
    case 'work':
      return `Most work: ${p.value} kJ`;
  }
}

export function Finished() {
  const f = finished.value;
  const savedFtp = useSignal(false);
  if (!f) return null;
  const s = f.record.stats;
  const name = `wattska-${new Date(f.record.startedAt).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.fit`;
  const powerPbs = (f.pbs ?? []).filter((p) => p.kind === 'power');
  // With the career summary below, distance/time/climb/work bests show there as records.
  const otherPbs = f.career ? [] : (f.pbs ?? []).filter((p) => p.kind !== 'power');
  const test = !!f.record.test;
  return (
    <section class="card finished">
      <h3>
        {test ? 'Test ride' : 'Last ride'} · {f.record.workout?.name ?? f.record.routeName}
      </h3>
      <div class="summary-grid">
        <div>
          <b>{fmtDuration(s.movingS * 1000)}</b>moving
        </div>
        <div>
          <b>{fmtKm(s.distanceM)}</b>km
        </div>
        <div>
          <b>{s.avgPowerW ?? '–'}</b>avg W
        </div>
        <div>
          <b>{s.normalizedPowerW ?? '–'}</b>NP
        </div>
        <div>
          <b>{s.avgHeartRate ?? '–'}</b>avg bpm
        </div>
        <div>
          <b>{s.ascentM}</b>m up
        </div>
        <div>
          <b>{s.workKj}</b>kJ
        </div>
        {f.record.standUp && (
          <div>
            <b>
              {f.record.standUp.completed}/{f.record.standUp.prompted}
            </b>
            stand-ups
          </div>
        )}
      </div>
      {otherPbs.length + powerPbs.length > 0 && (
        <div class="pbs">
          <b>🏆 New personal bests</b>
          <ul class="plain">
            {[...otherPbs, ...powerPbs.slice(-6)].map((p, i) => (
              <li key={i}>{pbText(p)}</li>
            ))}
            {powerPbs.length > 6 && <li class="hint">…and {powerPbs.length - 6} more power bests</li>}
          </ul>
        </div>
      )}
      <SegmentResults list={f.segments ?? []} />
      {test && <TestRideMarkers key={f.record.id} r={f.record} app={BUILD.version} />}
      {f.serverId && f.joins && (
        <JoinRides
          id={f.serverId}
          offer={f.joins}
          onJoined={(serverId) => (finished.value = { ...f, serverId, joins: null, joined: true })}
        />
      )}
      {f.joined && <p class="hint">Joined to the ride before ✓ The figures here are for the second part; Details has the whole ride.</p>}
      {f.career && <CareerGains d={f.career} />}
      {f.earned && !exploration.value?.openAll && (
        <div class="pbs">
          <b>+{fmtCurrency(f.earned.total)}</b>
          <span class="hint"> · you have {exploration.value ? fmtCurrency(gelBalance.value) : '…'}</span>
          <ul class="plain">
            {f.earned.firsts.map((x) => (
              <li key={x.course}>
                First time round {x.name}: {x.amount}
              </li>
            ))}
            {f.earned.bests.map((b) => (
              <li key={b.id}>
                {b.name}, {b.value} {b.unit}: {b.amount}
              </li>
            ))}
            <li>Distance and climbing: {f.earned.ride}</li>
          </ul>
        </div>
      )}
      {testHeldBack(f.record.workout) && (
        <p class="hint">No FTP from this test: the heart-rate cap held it back. To get one, tick “without the cap” when you start the test, if you can safely go all out.</p>
      )}
      {f.ftpEstimate != null && (
        <div class="pbs">
          <b>FTP test result: estimated FTP {f.ftpEstimate} W</b>
          {profile.value.ftpW && <span class="hint"> (current {profile.value.ftpW} W)</span>}
          <div class="btns">
            <button
              class="primary"
              disabled={savedFtp.value}
              onClick={async () => {
                await saveProfile({ ...profile.value, ftpW: f.ftpEstimate! });
                savedFtp.value = true;
              }}
            >
              {savedFtp.value ? 'Saved' : 'Use as my FTP'}
            </button>
          </div>
        </div>
      )}
      <MaxHrOffer bpm={f.hrPeak} where="This ride" />
      {!test && profile.value.maxHrBpm && f.record.samples.some((x) => x.heartRateBpm != null) && (
        <div class="pbs">
          <b>Time in heart-rate zones</b>
          <HrZones hr={f.record.samples.map((x) => x.heartRateBpm)} maxHrBpm={profile.value.maxHrBpm} />
        </div>
      )}
      <p class="hint">
        Server:{' '}
        {f.upload === 'ok' ? (test ? 'saved with the test rides ✓' : 'saved ✓') : f.upload === 'pending' ? 'uploading…' : f.unstored ? `not saved yet (${f.error}), and this device couldn’t store the ride: download the file below before leaving` : `not saved yet (${f.error}); it’s kept on this device and will be sent once the server answers`}
      </p>
      <div class="btns">
        <button class="primary" onClick={() => downloadBytes(f.fit, name, 'application/vnd.ant.fit')}>
          Download FIT
        </button>
        {f.serverId && <a class="button" href={`#rides/${encodeURIComponent(f.serverId)}`}>Details</a>}
        <button onClick={() => (finished.value = null)}>Dismiss</button>
      </div>
    </section>
  );
}

/** XP, level, achievements and records this ride earned. */
function CareerGains({ d }: { d: CareerDelta }) {
  const levelUp = d.level.n > d.levelBefore;
  const stock = unlockedBetween(d.levelBefore, d.level.n);
  const records = [...d.newRecords.map((r) => ({ ...r, scope: 'all time' })), ...d.newYearRecords.map((r) => ({ ...r, scope: 'past 12 months' }))];
  return (
    <div class="career-gains">
      {levelUp && <div class="level-up">⬆ Level {d.level.n}!</div>}
      {stock.length > 0 && <p class="hint">New at the bike shops: {stock.map((i) => i.name.toLowerCase()).join(', ')}</p>}
      <LevelBar
        level={d.level}
        gained={d.xpGained}
        parts={[
          `${d.xp.base} riding`,
          d.xp.effort ? `${d.xp.effort} hard effort` : '',
          d.xp.achievements ? `${d.xp.achievements} achievements` : '',
        ]
          .filter(Boolean)
          .join(' + ')}
      />
      {d.newAchievements.length > 0 && (
        <div class="badges">
          {d.newAchievements.map((a) => (
            <AchievementBadge key={a.id} a={a} />
          ))}
        </div>
      )}
      {records.length > 0 && (
        <ul class="plain">
          {records.map((r) => (
            <li key={`${r.id}-${r.scope}`}>
              ⭐ {r.label}: <b>{recordValue(r)}</b> <span class="hint">({r.scope}{r.previous != null ? `, was ${recordValue({ kind: r.kind, value: r.previous })}` : ''})</span>
            </li>
          ))}
        </ul>
      )}
      <a href="#career">Career →</a>
    </div>
  );
}
