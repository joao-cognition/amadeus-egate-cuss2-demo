import type { DoorResult } from '../platform/hardware';
import type { DoorName, LightColor } from '../shared/events';

export interface GateEvents {
  ready(): void;
  offline(error: string): void;
  barcode(raw: string): void;
  scannerError(code: string): void;
  passport(data: string): void;
  camera(data: string): void;
  presence(count: number): void;
}

export type Reader = 'scanner' | 'docreader' | 'camera';

export interface GateLane {
  readonly platform: 'skydev' | 'cuss2';
  readonly sdk: string;
  start(events: GateEvents): Promise<void> | void;
  enable(reader: Reader, enabled: boolean): void;
  light(color: LightColor, blink: boolean): void;
  door(name: DoorName, cmd: 'OPEN' | 'CLOSE', complete: (result: DoorResult) => void): void;
  stop(): void;
}
