/**
 * Tacx trainer controlled through FE-C over Bluetooth (Tacx's proprietary
 * service). This is the fallback when FTMS behaves badly: it takes the same
 * TrainerCommand objects as the FTMS trainer.
 */
import type { TrainerCommand } from '@neutron/core';
import { BleDevice, NotifyStallError } from './ble.ts';
import { requestDevice } from './bluetooth.ts';

/** After an unconfirmed notification request, how long to wait for the first FE-C packet. */
export const DATA_WAIT_MS = 6000;
/** A command not taken for this long is worth a line in the log and the trace. */
export const STALLED_MS = 5000;
import {
  FEC_UUID,
  FEC_WHEEL_DIAMETER_M,
  fecBasicResistance,
  fecCommandStatus,
  fecDecode,
  fecTargetPower,
  fecTrackResistance,
  fecUnwrap,
  fecUserConfig,
  fecWindResistance,
} from './fec.ts';
import { UUID } from './protocol.ts';
import { tracer } from './trace.ts';
import type { DeviceData, Trainer, TrainerCapabilities } from './types.ts';

export class TacxFecTrainer extends BleDevice implements Trainer {
  readonly kind = 'trainer' as const;
  readonly capabilities: TrainerCapabilities = { erg: true, sim: true, resistance: true };
  private tx: BluetoothRemoteGATTCharacteristic | null = null;
  private lastCmd: TrainerCommand | null = null;
  private lastCw: number | null = null;
  private rider: { riderKg: number; bikeKg: number } | null = null;
  private merged: DeviceData = {};
  private lastStatus = '';
  private sending: Promise<void> | null = null;
  stalled = false;
  private packets = 0;
  // The Neo connected first time on Dec 6 with no pause after link-up; every stall since had the 1 s pause.
  protected override settleMs = 0;

  static async request(): Promise<TacxFecTrainer> {
    const dev = await requestDevice(
      {
      // Tacx trainers advertise FTMS and/or their name; the FE-C service is often not advertised.
      filters: [{ services: [UUID.FTMS] }, { namePrefix: 'Tacx' }, { namePrefix: 'NEO' }, { namePrefix: 'Neo' }],
      // FTMS and cycling power are listed only so the trace shows whether the trainer offers them.
        optionalServices: [FEC_UUID.SERVICE, UUID.FTMS, UUID.CYCLING_POWER, UUID.DEVICE_INFO, UUID.BATTERY],
      },
      // The native picker takes one filter: the name covers "Tacx Neo 2T …" (spike, Dec 2026).
      { namePrefix: 'Tacx' },
    );
    return new TacxFecTrainer(dev);
  }

  /** Rider and bike weight are sent to the trainer for its own physics. */
  configure(riderKg: number, bikeKg: number): void {
    this.rider = { riderKg, bikeKg };
    if (this.state === 'connected') void this.write(fecUserConfig(riderKg, bikeKg)).catch(() => {});
  }

  protected async setup(server: BluetoothRemoteGATTServer): Promise<void> {
    const svc = await this.step('FE-C service', () => server.getPrimaryService(FEC_UUID.SERVICE));
    this.tx = await this.q.run(() => svc.getCharacteristic(FEC_UUID.TX));
    this.unconfirmed = false;
    this.packets = 0;
    await this.subscribe(svc, FEC_UUID.RX, (dv) => this.onPacket(dv), { unconfirmedOk: true });
    this.lastCw = null;
    this.sending = null;
    this.stalled = false;
    if (this.unconfirmed) {
      // The Neo sends a status page every couple of seconds even before the first command, so a few seconds
      // of silence means notifications really are off.
      const t0 = Date.now();
      while (!this.packets && Date.now() - t0 < DATA_WAIT_MS) await new Promise((r) => setTimeout(r, 250));
      if (!this.packets) throw new NotifyStallError(`no data from the trainer ${DATA_WAIT_MS / 1000} s after asking for it`);
      this.log('data is arriving even though Chrome never confirmed notifications');
    }
    // Only write once data flows: after a stalled request Android queues writes behind it and they hang too.
    if (this.rider) await this.write(fecUserConfig(this.rider.riderKg, this.rider.bikeKg));
    this.log('FE-C over BLE ready');
  }

  protected onReconnected(): void {
    if (this.lastCmd) void this.send(this.lastCmd).catch((e) => this.log(`resend failed: ${e.message}`));
  }

  private onPacket(dv: DataView): void {
    this.packets++;
    const p = fecUnwrap(dv);
    if (!p) return;
    const st = fecCommandStatus(p);
    if (st) {
      // 0xff = no command received yet: the trainer reports that every couple of seconds until the first one.
      const key = `${st.lastCommand}:${st.status}`;
      if (st.lastCommand !== 0xff && st.status !== 'pass' && key !== this.lastStatus)
        this.log(`command 0x${st.lastCommand.toString(16)}: ${st.status}`);
      this.lastStatus = key;
      return;
    }
    const d = fecDecode(p);
    if (Object.keys(d).length === 0) return;
    if (d.speedKmh != null && this.rider) d.wheelM = Math.PI * FEC_WHEEL_DIAMETER_M;
    this.merged = { ...this.merged, ...d };
    this.emit('data', d);
  }

  private write(bytes: Uint8Array): Promise<void> {
    return this.q.run(async () => {
      const tx = this.tx;
      if (!tx) throw new Error('not connected');
      tracer.tx(this.kind, FEC_UUID.TX, bytes);
      const buf = bytes as Uint8Array<ArrayBuffer>;
      try {
        await tx.writeValueWithResponse(buf);
      } catch {
        await tx.writeValueWithoutResponse(buf);
      }
    });
  }

  /** Only the newest command matters: ones that come while a write is under way replace each other, not queue up. */
  async send(cmd: TrainerCommand): Promise<void> {
    this.lastCmd = cmd;
    if (this.state !== 'connected') return;
    if (this.sending) return this.sending;
    const p: Promise<void> = this.sendLatest().finally(() => {
      if (this.sending === p) this.sending = null;
    });
    this.sending = p;
    return p;
  }

  private async sendLatest(): Promise<void> {
    const t0 = Date.now();
    const watch = setTimeout(() => {
      this.stalled = true;
      this.log(`the trainer hasn't taken a command for ${STALLED_MS / 1000} s: hills and power targets aren't reaching it`);
    }, STALLED_MS);
    try {
      for (let sent: TrainerCommand | null = null; sent !== this.lastCmd && this.state === 'connected'; ) {
        sent = this.lastCmd!;
        await this.apply(sent);
      }
    } finally {
      clearTimeout(watch);
      if (this.stalled) this.log(`the trainer is taking commands again after ${Math.round((Date.now() - t0) / 1000)} s`);
      this.stalled = false;
    }
  }

  private async apply(cmd: TrainerCommand): Promise<void> {
    switch (cmd.kind) {
      case 'sim': {
        const cw = +cmd.params.cw.toFixed(2);
        if (this.lastCw !== cw) {
          await this.write(fecWindResistance(cw, cmd.params.windMs));
          this.lastCw = cw;
        }
        await this.write(fecTrackResistance(cmd.params.grade, cmd.params.crr));
        break;
      }
      case 'erg':
        await this.write(fecTargetPower(cmd.watts));
        break;
      case 'resistance':
        await this.write(fecBasicResistance(cmd.pct));
        break;
    }
  }
}
