import { describe, expect, it } from 'vitest';
import { decodeBoardingPass, BoardingPassError } from '../src/gate/domain/boarding-pass';
import { buildTd3, checkDigit, parseTd3 } from '../src/gate/domain/mrz';
import { BoardedRegistry, checkFace, checkFlight, checkNotBoarded, checkPassport } from '../src/gate/domain/rules';
import { boardingPassFor, faceCaptureFor, mrzFor } from '../src/shared/documents';
import { loadFlights, loadGateConfig, loadPassengers } from '../src/shared/data';

const today = new Date('2026-03-14T09:30:00Z');
const seed = (ref: string) => loadPassengers().find((p) => p.ref === ref)!;
const gate = loadGateConfig();
const flights = loadFlights();

describe('BCBP', () => {
  it('round-trips a boarding pass through the bcbp library', () => {
    const bp = decodeBoardingPass(boardingPassFor(seed('okafor'), today), 2026);
    expect(bp).toMatchObject({ surname: 'OKAFOR', flight: 'ZZ1042', flightDate: '2026-03-14', seat: '014C', from: 'LHR' });
  });
  it('rejects non-BCBP data', () => {
    expect(() => decodeBoardingPass('hello world', 2026)).toThrow(BoardingPassError);
  });
});

describe('ICAO 9303 MRZ', () => {
  it('computes check digits (ICAO worked example)', () => {
    expect(checkDigit('L898902C3')).toBe(6);
    expect(checkDigit('740812')).toBe(2);
  });
  it('parses generated TD3 MRZ and detects tampering', () => {
    const mrz = mrzFor(seed('okafor'), today)!;
    const parsed = parseTd3(mrz, 2026);
    expect(parsed).toMatchObject({ valid: true, surname: 'OKAFOR', documentNumber: 'S1K4P0RT1', expiryDate: '2032-03-14' });
    const tampered = mrz.replace('S1K4P0RT1', 'S1K4P0RT2');
    expect(parseTd3(tampered, 2026).valid).toBe(false);
  });
  it('builds 2 x 44 character lines', () => {
    const mrz = buildTd3({ issuingState: 'GBR', surname: 'A', givenNames: 'B', documentNumber: '1', nationality: 'GBR', dateOfBirth: '1990-01-01', sex: 'F', expiryDate: '2030-01-01' });
    expect(mrz.split('\n').map((l) => l.length)).toEqual([44, 44]);
  });
});

describe('gate rules', () => {
  const bp = (ref: string) => decodeBoardingPass(boardingPassFor(seed(ref), today), 2026);
  it('accepts the right flight, date and gate', () => expect(checkFlight(bp('okafor'), gate, flights, today).ok).toBe(true));
  it('rejects wrong date', () => expect(checkFlight(bp('moreno'), gate, flights, today).reason).toBe('WRONG_DATE'));
  it('rejects wrong gate', () => expect(checkFlight(bp('dubois'), gate, flights, today).reason).toBe('WRONG_GATE'));
  it('rejects unknown flight', () => expect(checkFlight(bp('singh'), gate, flights, today).reason).toBe('WRONG_FLIGHT'));
  it('rejects a second use of the same boarding pass', () => {
    const reg = new BoardedRegistry();
    expect(checkNotBoarded(bp('okafor'), reg).ok).toBe(true);
    reg.add(bp('okafor'));
    expect(checkNotBoarded(bp('okafor'), reg).reason).toBe('ALREADY_BOARDED');
  });
  it('rejects expired passports', () => {
    expect(checkPassport(parseTd3(mrzFor(seed('novak'), today)!, 2026), bp('novak'), today).reason).toBe('PASSPORT_EXPIRED');
  });
  it('matches faces only against the passport holder', () => {
    const okafor = parseTd3(mrzFor(seed('okafor'), today)!, 2026);
    expect(checkFace(faceCaptureFor(seed('okafor')), okafor, 0.8).ok).toBe(true);
    expect(checkFace(faceCaptureFor(seed('haddad')), parseTd3(mrzFor(seed('haddad'), today)!, 2026), 0.8).reason).toBe('FACE_MISMATCH');
  });
});
