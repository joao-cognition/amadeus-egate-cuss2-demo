import { decode } from 'bcbp';

/** A boarding pass decoded from an IATA BCBP (Resolution 792) barcode. */
export interface BoardingPass {
  raw: string;
  passengerName: string;
  surname: string;
  givenName: string;
  pnr: string;
  from: string;
  to: string;
  carrier: string;
  flightNumber: string;
  flight: string;
  flightDate: string;
  seat: string;
  sequence: string;
  cabin: string;
}

export class BoardingPassError extends Error {
  constructor(message: string, readonly raw: string) {
    super(message);
  }
}

export function normaliseFlightNumber(num: string): string {
  const digits = num.trim().replace(/^0+(?=\d)/, '');
  return digits.padStart(4, '0');
}

export function decodeBoardingPass(raw: string, referenceYear: number): BoardingPass {
  const text = raw.replace(/[\r\n]+$/, '');
  if (!/^M[1-4]/.test(text) || text.length < 60) {
    throw new BoardingPassError('Not an IATA BCBP M-format barcode', raw);
  }
  const decoded = decode(text, referenceYear);
  const leg = decoded.data?.legs?.[0];
  const name = decoded.data?.passengerName?.trim();
  if (!leg || !name || !leg.operatingCarrierDesignator || !leg.flightNumber || !leg.flightDate || !leg.departureAirport) {
    throw new BoardingPassError('BCBP is missing mandatory leg data', raw);
  }
  const [surname, givenName = ''] = name.split('/');
  const carrier = leg.operatingCarrierDesignator.trim();
  const flightNumber = normaliseFlightNumber(leg.flightNumber);
  return {
    raw: text,
    passengerName: name,
    surname: surname.trim(),
    givenName: givenName.trim(),
    pnr: (leg.operatingCarrierPNR ?? '').trim(),
    from: leg.departureAirport.trim(),
    to: (leg.arrivalAirport ?? '').trim(),
    carrier,
    flightNumber,
    flight: `${carrier}${flightNumber}`,
    flightDate: new Date(leg.flightDate).toISOString().slice(0, 10),
    seat: (leg.seatNumber ?? '').trim(),
    sequence: (leg.checkInSequenceNumber ?? '').trim(),
    cabin: (leg.compartmentCode ?? '').trim(),
  };
}
