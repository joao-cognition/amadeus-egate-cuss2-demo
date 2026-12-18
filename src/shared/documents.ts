import { encode } from 'bcbp';
import { resolveDate } from './clock';
import type { PassengerSeed } from './data';
import { buildTd3 } from '../gate/domain/mrz';
import { FACE_TOKEN_PREFIX } from '../gate/domain/face';

/** Builds the travel documents a synthetic passenger presents to the gate. */
export function boardingPassFor(p: PassengerSeed, today: Date): string {
  const carrier = p.flight.slice(0, 2);
  const number = p.flight.slice(2);
  return encode({
    data: {
      passengerName: p.name,
      legs: [{
        operatingCarrierPNR: p.pnr,
        departureAirport: 'LHR',
        arrivalAirport: p.flight === 'ZZ0417' ? 'OSL' : 'NCE',
        operatingCarrierDesignator: carrier,
        flightNumber: number,
        flightDate: new Date(`${resolveDate(p.date, today)}T00:00:00Z`),
        compartmentCode: p.cabin,
        seatNumber: p.seat,
        checkInSequenceNumber: p.seq,
        passengerStatus: '1',
      }],
    },
  });
}

export function mrzFor(p: PassengerSeed, today: Date): string | undefined {
  if (!p.passport) return undefined;
  const [surname, given = ''] = p.name.split('/');
  return buildTd3({
    issuingState: p.passport.nationality,
    surname,
    givenNames: given,
    documentNumber: p.passport.number,
    nationality: p.passport.nationality,
    dateOfBirth: p.passport.dob,
    sex: p.passport.sex,
    expiryDate: resolveDate(p.passport.expiry, today),
  });
}

export function faceCaptureFor(p: PassengerSeed): string {
  const subject = p.face === 'mismatch' ? 'UNKNOWN-SUBJECT' : p.passport?.number ?? 'NO-DOCUMENT';
  return Buffer.from(`${FACE_TOKEN_PREFIX}${subject}`).toString('base64');
}
