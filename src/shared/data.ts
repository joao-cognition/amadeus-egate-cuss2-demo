import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DATA_DIR = process.env.EGATE_DATA_DIR ?? join(ROOT, 'data');

export interface GateConfig {
  gateId: string;
  airport: string;
  terminal: string;
  deviceId: string;
  requirePassport: boolean;
  requireFace: boolean;
  faceMatchThreshold: number;
  timings: {
    rejectDisplayMs: number;
    passportWaitMs: number;
    faceWaitMs: number;
    mantrapEntryWaitMs: number;
    exitClearWaitMs: number;
  };
}

export interface Flight {
  carrier: string;
  number: string;
  from: string;
  to: string;
  date: string;
  gate: string;
  std: string;
  status: string;
}

export interface PassportSpec {
  number: string;
  nationality: string;
  dob: string;
  sex: 'M' | 'F' | 'X';
  expiry: string;
}

export interface PassengerSeed {
  ref: string;
  name: string;
  pnr: string;
  flight: string;
  date: string;
  seat: string;
  seq: string;
  cabin: string;
  passport?: PassportSpec;
  face?: 'match' | 'mismatch' | 'none';
}

function load<T>(file: string): T {
  return JSON.parse(readFileSync(join(DATA_DIR, file), 'utf8')) as T;
}

export const loadGateConfig = (): GateConfig => load<GateConfig>('gate.json');
export const loadFlights = (): Flight[] => load<{ flights: Flight[] }>('flights.json').flights;
export const loadPassengers = (): PassengerSeed[] => load<{ passengers: PassengerSeed[] }>('passengers.json').passengers;
export const loadCrowd = (): { names: string[]; nationalities: string[] } => load<{ crowd: { names: string[]; nationalities: string[] } }>('passengers.json').crowd;
export const loadJson = <T>(file: string): T => load<T>(file);
