import type { Flight, GateConfig } from '../../shared/data';
import { resolveDate } from '../../shared/clock';
import { type BoardingPass, normaliseFlightNumber } from './boarding-pass';
import type { PassportMrz } from './mrz';
import { matchFace } from './face';

export type RejectReason =
  | 'BCBP_INVALID' | 'WRONG_AIRPORT' | 'WRONG_FLIGHT' | 'WRONG_GATE' | 'WRONG_DATE' | 'ALREADY_BOARDED'
  | 'PASSPORT_INVALID' | 'PASSPORT_EXPIRED' | 'NAME_MISMATCH' | 'PASSPORT_NOT_PRESENTED'
  | 'FACE_MISMATCH' | 'FACE_NOT_CAPTURED';

export interface CheckResult {
  ok: boolean;
  reason?: RejectReason;
  detail: string;
}

const pass = (detail: string): CheckResult => ({ ok: true, detail });
const fail = (reason: RejectReason, detail: string): CheckResult => ({ ok: false, reason, detail });

export function checkFlight(bp: BoardingPass, gate: GateConfig, flights: Flight[], today: Date): CheckResult {
  if (bp.from !== gate.airport) return fail('WRONG_AIRPORT', `Departs ${bp.from}, this gate is at ${gate.airport}`);
  const flight = flights.find((f) => f.carrier === bp.carrier && normaliseFlightNumber(f.number) === bp.flightNumber);
  if (!flight) return fail('WRONG_FLIGHT', `${bp.flight} is not departing from ${gate.airport} today`);
  if (flight.gate !== gate.gateId) return fail('WRONG_GATE', `${bp.flight} boards at gate ${flight.gate}`);
  const date = resolveDate(flight.date, today);
  if (bp.flightDate !== date) return fail('WRONG_DATE', `Boarding pass is for ${bp.flightDate}, flight departs ${date}`);
  return pass(`${bp.flight} ${flight.from}-${flight.to} ${date} gate ${flight.gate}`);
}

export function checkPassport(mrz: PassportMrz, bp: BoardingPass, today: Date): CheckResult {
  if (!mrz.valid) return fail('PASSPORT_INVALID', `MRZ rejected: ${mrz.errors.join(', ')}`);
  const todayIso = today.toISOString().slice(0, 10);
  if (mrz.expiryDate < todayIso) return fail('PASSPORT_EXPIRED', `Passport ${mrz.documentNumber} expired ${mrz.expiryDate}`);
  if (mrz.surname.replace(/\s+/g, '') !== bp.surname.replace(/\s+/g, '')) {
    return fail('NAME_MISMATCH', `Passport surname ${mrz.surname} does not match boarding pass ${bp.surname}`);
  }
  return pass(`${mrz.issuingState} passport ${mrz.documentNumber} valid to ${mrz.expiryDate}`);
}

export function checkFace(captureData: string | undefined, mrz: PassportMrz, threshold: number): CheckResult {
  if (!captureData) return fail('FACE_NOT_CAPTURED', 'No live capture received');
  const m = matchFace(captureData, mrz.documentNumber, threshold);
  return m.matched ? pass(`Match score ${m.score.toFixed(2)}`) : fail('FACE_MISMATCH', `Match score ${m.score.toFixed(2)} below ${threshold}`);
}

/** Boarded passengers for the current flight date (in-memory; the DCS is the source of truth in production). */
export class BoardedRegistry {
  private readonly boarded = new Map<string, number>();

  private key(bp: BoardingPass): string {
    return `${bp.flight}|${bp.flightDate}|${bp.sequence}|${bp.surname}`;
  }

  has(bp: BoardingPass): boolean {
    return this.boarded.has(this.key(bp));
  }

  add(bp: BoardingPass): void {
    this.boarded.set(this.key(bp), Date.now());
  }

  get size(): number {
    return this.boarded.size;
  }
}

export function checkNotBoarded(bp: BoardingPass, registry: BoardedRegistry): CheckResult {
  return registry.has(bp)
    ? fail('ALREADY_BOARDED', `${bp.passengerName} seq ${bp.sequence} already boarded ${bp.flight}`)
    : pass('Not yet boarded');
}

export const REASON_TEXT: Record<RejectReason, string> = {
  BCBP_INVALID: 'Boarding pass not recognised',
  WRONG_AIRPORT: 'Wrong departure airport',
  WRONG_FLIGHT: 'Flight not found',
  WRONG_GATE: 'Wrong gate',
  WRONG_DATE: 'Wrong date',
  ALREADY_BOARDED: 'Already boarded',
  PASSPORT_INVALID: 'Passport not readable',
  PASSPORT_EXPIRED: 'Passport expired',
  NAME_MISMATCH: 'Name mismatch',
  PASSPORT_NOT_PRESENTED: 'Passport not presented',
  FACE_MISMATCH: 'Face does not match',
  FACE_NOT_CAPTURED: 'Face not captured',
};
