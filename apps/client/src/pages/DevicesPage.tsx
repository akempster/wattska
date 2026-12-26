/**
 * Device test page: pair, see raw live numbers, send commands by hand and
 * capture a trace. This is the page for the first hardware session.
 */
import { useSignal } from '@preact/signals';
import { bluetoothAvailable, secureContextOk, type DeviceKind } from '@neutron/devices';
import { api, downloadBytes } from '../api.ts';
import {
  connectBle,
  connectController,
  connectReplay,
  connectSimulator,
  connectTacxFec,
  describe,
  devices,
  deviceStates,
  disconnect,
  lastCommand,
  lastInput,
  live,
  log,
  logLines,
  profile,
  realRideUnderWay,
  sendManual,
  simulator,
  startTrace,
  autoTrace,
  setAutoTrace,
  stopTrace,
  traceSize,
  tracing,
} from '../store.ts';

const LABELS: Record<DeviceKind, string> = {
  trainer: 'Trainer',
  hr: 'Heart rate',
  cadence: 'Cadence sensor',
  controller: 'Zwift Click / Play',
};

/** Last controller button, with the raw bytes so the button tables can be checked on real hardware. */
function ClickPanel() {
  const dev = devices.value.controller;
  if (!dev) return null;
  const li = lastInput.value;
  const fromClick = li && li.raw != null ? li : null;
  const { battery, puck } = dev as { battery?: number | null; puck?: 'left' | 'right' | 'both' | null };
  return (
    <div class="click-panel">
      Press a button on the controller:{' '}
      {fromClick ? (
        <>
          <span class="kbd">{fromClick.code}</span> → {fromClick.action ?? <i>not mapped</i>} <code>{fromClick.raw}</code>
        </>
      ) : (
        <span class="hint">nothing yet</span>
      )}
      {puck && (
        <span>
          {' '}
          · <b>{puck === 'both' ? 'both pucks' : `${puck} puck`}</b>
        </span>
      )}
      {battery != null && <span class="hint"> · battery {battery}%</span>}
    </div>
  );
}

function DeviceRow({ kind }: { kind: DeviceKind }) {
  const dev = devices.value[kind];
  const state = deviceStates.value[kind];
  return (
    <div class="device-row">
      <div>
        <div class="device-kind">{LABELS[kind]}</div>
        <div class="device-name">
          {dev ? dev.name : 'Not connected'} <span class={`pill ${state}`}>{state}</span>
        </div>
      </div>
      <div class="btns">
        {dev ? (
          <button onClick={() => disconnect(kind)}>Disconnect</button>
        ) : (
          <>
            <button
              class="primary"
              onClick={() => (kind === 'controller' ? connectController() : connectBle(kind))}
              disabled={!bluetoothAvailable()}
            >
              Pair (Bluetooth)
            </button>
            {kind === 'trainer' && (
              <button onClick={() => connectTacxFec()} disabled={!bluetoothAvailable()} title="For Tacx trainers: also tells the trainer your weight, which standard Bluetooth (FTMS) can't">
                Pair (Tacx FE-C)
              </button>
            )}
            {kind === 'trainer' && (
              <button onClick={() => connectSimulator()} disabled={realRideUnderWay.value} title={realRideUnderWay.value ? 'Not during a ride: it would become a test ride' : undefined}>
                Simulator
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function SimControls() {
  const sim = simulator.value;
  const power = useSignal(sim?.rider.powerW ?? 150);
  const cadence = useSignal(sim?.rider.cadenceRpm ?? 85);
  if (!sim) return null;
  return (
    <section class="card">
      <h3>Simulated rider</h3>
      <label class="slider">
        Power <b>{power.value} W</b>
        <input
          type="range"
          min={0}
          max={1200}
          step={5}
          value={power.value}
          onInput={(e) => {
            power.value = +(e.target as HTMLInputElement).value;
            sim.rider.powerW = power.value;
          }}
        />
      </label>
      <label class="slider">
        Cadence <b>{cadence.value} rpm</b>
        <input
          type="range"
          min={0}
          max={140}
          value={cadence.value}
          onInput={(e) => {
            cadence.value = +(e.target as HTMLInputElement).value;
            sim.rider.cadenceRpm = cadence.value;
          }}
        />
      </label>
      <div class="btns">
        <button onClick={() => sim.dropout(5000)}>Inject 5 s dropout</button>
      </div>
      <p class="hint">In ERG mode the simulated trainer holds the target power whenever cadence is above 0.</p>
    </section>
  );
}

function ManualCommands() {
  const erg = useSignal(150);
  const grade = useSignal(0);
  const res = useSignal(20);
  return (
    <section class="card">
      <h3>Manual trainer commands</h3>
      <div class="cmd-row">
        <label>
          ERG target (W)
          <input type="number" min={0} max={2000} step={10} value={erg.value} onInput={(e) => (erg.value = +(e.target as HTMLInputElement).value)} />
        </label>
        <button onClick={() => sendManual({ kind: 'erg', watts: erg.value })}>Set ERG</button>
      </div>
      <div class="cmd-row">
        <label>
          Sim grade (%)
          <input type="number" min={-10} max={25} step={0.5} value={grade.value} onInput={(e) => (grade.value = +(e.target as HTMLInputElement).value)} />
        </label>
        <button
          onClick={() =>
            sendManual({ kind: 'sim', params: { grade: grade.value / 100, crr: profile.value.crr, cw: 0.22, windMs: 0 } })
          }
        >
          Set grade
        </button>
      </div>
      <div class="cmd-row">
        <label>
          Resistance (%)
          <input type="number" min={0} max={100} step={5} value={res.value} onInput={(e) => (res.value = +(e.target as HTMLInputElement).value)} />
        </label>
        <button onClick={() => sendManual({ kind: 'resistance', pct: res.value })}>Set resistance</button>
      </div>
      <p class="hint">Last command: {lastCommand.value ? describe(lastCommand.value) : 'none'}</p>
    </section>
  );
}

function TracePanel() {
  const traces = useSignal<{ name: string; size: number }[] | null>(null);
  const busy = useSignal(false);
  const finish = async (upload: boolean) => {
    const t = stopTrace();
    if (upload) {
      busy.value = true;
      try {
        const r = await api.uploadTrace(t);
        log(`trace uploaded as ${r.name} (${r.entries} entries)`);
      } catch (e) {
        log(`trace upload failed: ${(e as Error).message}; downloading instead`);
        downloadBytes(JSON.stringify(t), `neutron-trace-${Date.now()}.json`, 'application/json');
      } finally {
        busy.value = false;
      }
    } else {
      downloadBytes(JSON.stringify(t), `neutron-trace-${Date.now()}.json`, 'application/json');
    }
  };
  return (
    <section class="card">
      <h3>Trace recorder</h3>
      <p class="hint">
        Records every Bluetooth packet in and out. Start it <i>before</i> pairing, run the hardware checklist, then send it
        to the server.
      </p>
      <label class="check">
        <input type="checkbox" checked={autoTrace.value} onChange={(e) => setAutoTrace((e.target as HTMLInputElement).checked)} />
        Record from start-up and send with each ride (this device)
      </label>
      <div class="btns">
        {!tracing.value ? (
          <button class="primary" onClick={startTrace}>
            Start trace
          </button>
        ) : (
          <>
            <button class="primary" disabled={busy.value} onClick={() => finish(true)}>
              Stop &amp; send to server
            </button>
            <button onClick={() => finish(false)}>Stop &amp; download</button>
          </>
        )}
        <span class="hint">{tracing.value ? `${traceSize.value} entries` : ''}</span>
      </div>
      <details
        onToggle={async (e) => {
          if ((e.target as HTMLDetailsElement).open) traces.value = (await api.listTraces().catch(() => ({ traces: [] }))).traces;
        }}
      >
        <summary>Replay a stored trace</summary>
        {traces.value?.length === 0 && <p class="hint">No traces on the server yet.</p>}
        <ul class="plain">
          {traces.value?.map((t) => (
            <li key={t.name}>
              <button
                disabled={realRideUnderWay.value}
                onClick={async () => {
                  const tr = await api.getTrace(t.name);
                  await connectReplay(tr, t.name);
                }}
              >
                Replay
              </button>{' '}
              {t.name} <span class="hint">({Math.round(t.size / 1024)} KB)</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function DevicesPage() {
  const l = live.value;
  const stale = Date.now() - l.at > 3000;
  return (
    <div class="page">
      {!secureContextOk() && (
        <div class="warn">
          This page is not a secure context, so Bluetooth is blocked. Use HTTPS, <code>localhost</code>, or set Chrome's{' '}
          <code>#unsafely-treat-insecure-origin-as-secure</code> flag to this address. See docs/hardware-checklist.md.
        </div>
      )}
      {secureContextOk() && !bluetoothAvailable() && (
        <div class="warn">Web Bluetooth isn't available in this browser. Use Chrome or Edge.</div>
      )}
      <section class="card">
        <h3>Devices</h3>
        <DeviceRow kind="trainer" />
        <DeviceRow kind="hr" />
        <DeviceRow kind="cadence" />
        <DeviceRow kind="controller" />
        <ClickPanel />
      </section>
      <section class="card live">
        <h3>Live {stale && l.at > 0 && <span class="pill error">stale</span>}</h3>
        <div class="live-grid">
          <div>
            <b>{l.powerW ?? '–'}</b> W
          </div>
          <div>
            <b>{l.cadenceRpm != null ? Math.round(l.cadenceRpm) : '–'}</b> rpm
          </div>
          <div>
            <b>{l.heartRateBpm ?? '–'}</b> bpm
          </div>
          <div>
            <b>{l.speedKmh != null ? l.speedKmh.toFixed(1) : '–'}</b> km/h (trainer)
          </div>
        </div>
      </section>
      <SimControls />
      <ManualCommands />
      <TracePanel />
      <section class="card">
        <h3>Log</h3>
        <pre class="log">{logLines.value.slice(-60).join('\n')}</pre>
      </section>
    </div>
  );
}
