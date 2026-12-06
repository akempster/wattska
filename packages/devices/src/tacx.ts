/**
 * Tacx trainer controlled through FE-C over Bluetooth (Tacx's proprietary
 * service). This is the fallback when FTMS behaves badly: it takes the same
 * TrainerCommand objects as the FTMS trainer.
 */
import type { TrainerCommand } from '@neutron/core';
import { BleDevice } from './ble.ts';
import {
  FEC_UUID,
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

  static async request(): Promise<TacxFecTrainer> {
    const dev = await navigator.bluetooth.requestDevice({
      // Tacx trainers advertise FTMS and/or their name; the FE-C service is often not advertised.
      filters: [{ services: [UUID.FTMS] }, { namePrefix: 'Tacx' }, { namePrefix: 'NEO' }, { namePrefix: 'Neo' }],
      optionalServices: [FEC_UUID.SERVICE, UUID.DEVICE_INFO, UUID.BATTERY],
    });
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
    await this.subscribe(svc, FEC_UUID.RX, (dv) => this.onPacket(dv));
    this.lastCw = null;
    if (this.rider) await this.write(fecUserConfig(this.rider.riderKg, this.rider.bikeKg));
    this.log('FE-C over BLE ready');
  }

  protected onReconnected(): void {
    if (this.lastCmd) void this.send(this.lastCmd).catch((e) => this.log(`resend failed: ${e.message}`));
  }

  private onPacket(dv: DataView): void {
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

  async send(cmd: TrainerCommand): Promise<void> {
    this.lastCmd = cmd;
    if (this.state !== 'connected') return;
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
