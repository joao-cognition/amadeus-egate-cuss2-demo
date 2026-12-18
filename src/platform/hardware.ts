import { EventEmitter } from 'node:events';
import type { DoorName, DoorState, LightColor } from '../shared/events';

/** The physical devices of one e-gate lane, independent of the protocol used to reach them. */
export type DeviceName = 'scanner' | 'docreader' | 'camera' | 'light' | 'entryDoor' | 'exitDoor' | 'presence';
export const DEVICES: DeviceName[] = ['scanner', 'docreader', 'camera', 'light', 'entryDoor', 'exitDoor', 'presence'];

export interface RecordLite {
  dsTypes: string[];
  data: string;
  dataStatus?: string;
  encoding?: 'TEXT' | 'BASE64';
}

export type HardwareEvent =
  | { kind: 'read'; device: DeviceName; records: RecordLite[] }
  | { kind: 'status'; device: DeviceName; code: string }
  | { kind: 'door'; door: DoorName; state: DoorState }
  | { kind: 'presence'; count: number }
  | { kind: 'light'; color: LightColor; blink: boolean }
  | { kind: 'enabled'; device: DeviceName; enabled: boolean };

export type DoorResult = 'OK' | 'JAMMED' | 'BUSY';

export interface HardwareSnapshot {
  backend: string;
  model: string;
  doors: Record<DoorName, DoorState>;
  presence: number;
  light: { color: LightColor; blink: boolean };
  enabled: DeviceName[];
  status: Partial<Record<DeviceName, string>>;
}

export abstract class GateHardware {
  abstract readonly backend: 'virtual' | 'rpi';
  abstract readonly model: string;
  /** Devices fitted to this lane; the CUSS 2 component list only advertises these. */
  readonly devices: DeviceName[] = DEVICES;
  protected readonly bus = new EventEmitter();
  protected readonly enabledDevices = new Set<DeviceName>();
  protected readonly status: Partial<Record<DeviceName, string>> = {};
  protected doors: Record<DoorName, DoorState> = { entry: 'CLOSED', exit: 'CLOSED' };
  protected light: { color: LightColor; blink: boolean } = { color: 'off', blink: false };
  protected presence = 0;

  constructor() {
    this.bus.setMaxListeners(0);
  }

  on(listener: (e: HardwareEvent) => void): () => void {
    this.bus.on('event', listener);
    return () => this.bus.off('event', listener);
  }

  protected emit(e: HardwareEvent): void {
    this.bus.emit('event', e);
  }

  enable(device: DeviceName): void {
    this.enabledDevices.add(device);
    this.emit({ kind: 'enabled', device, enabled: true });
  }

  disable(device: DeviceName): void {
    this.enabledDevices.delete(device);
    this.emit({ kind: 'enabled', device, enabled: false });
  }

  isEnabled(device: DeviceName): boolean {
    return this.enabledDevices.has(device);
  }

  deviceStatus(device: DeviceName): string {
    return this.status[device] ?? 'OK';
  }

  doorState(door: DoorName): DoorState {
    return this.doors[door];
  }

  presenceCount(): number {
    return this.presence;
  }

  lightState(): { color: LightColor; blink: boolean } {
    return this.light;
  }

  setLight(color: LightColor, blink = false): void {
    this.light = { color, blink };
    this.applyLight(color, blink);
    this.emit({ kind: 'light', color, blink });
  }

  /** Simulates a device read (sandbox-style payload injection). */
  injectRead(device: DeviceName, records: RecordLite[]): void {
    this.emit({ kind: 'read', device, records });
  }

  /** Simulates a device status event such as MEDIA_ABSENT or TIMEOUT. */
  injectStatus(device: DeviceName, code: string): void {
    this.status[device] = code === 'MEDIA_ABSENT' || code === 'TIMEOUT' || code === 'DATA_PRESENT' ? 'OK' : code;
    this.emit({ kind: 'status', device, code });
  }

  snapshot(): HardwareSnapshot {
    return {
      backend: this.backend,
      model: this.model,
      doors: { ...this.doors },
      presence: this.presence,
      light: { ...this.light },
      enabled: [...this.enabledDevices],
      status: { ...this.status },
    };
  }

  protected setDoor(door: DoorName, state: DoorState): void {
    this.doors[door] = state;
    this.emit({ kind: 'door', door, state });
  }

  protected setPresence(count: number): void {
    if (count === this.presence) return;
    this.presence = count;
    this.emit({ kind: 'presence', count });
  }

  abstract doorCommand(door: DoorName, cmd: 'OPEN' | 'CLOSE'): Promise<DoorResult>;
  protected abstract applyLight(color: LightColor, blink: boolean): void;
  async close(): Promise<void> {}
}
