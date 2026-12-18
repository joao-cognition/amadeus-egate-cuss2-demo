/** ICAO Doc 9303 TD3 (passport) machine readable zone: parsing, check digits and generation. */
export interface PassportMrz {
  documentType: string;
  issuingState: string;
  surname: string;
  givenNames: string;
  documentNumber: string;
  nationality: string;
  dateOfBirth: string;
  sex: string;
  expiryDate: string;
  valid: boolean;
  errors: string[];
}

const WEIGHTS = [7, 3, 1];

export function checkDigit(field: string): number {
  let sum = 0;
  for (let i = 0; i < field.length; i++) {
    const c = field[i];
    let v = 0;
    if (c >= '0' && c <= '9') v = c.charCodeAt(0) - 48;
    else if (c >= 'A' && c <= 'Z') v = c.charCodeAt(0) - 55;
    sum += v * WEIGHTS[i % 3];
  }
  return sum % 10;
}

function yymmddToIso(yymmdd: string, kind: 'birth' | 'expiry', refYear: number): string {
  const yy = Number(yymmdd.slice(0, 2));
  const century = kind === 'expiry' ? 2000 : yy > refYear % 100 ? 1900 : 2000;
  return `${century + yy}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
}

export function parseTd3(input: string, refYear = new Date().getUTCFullYear()): PassportMrz {
  const lines = input.trim().split(/\r?\n|\r/).map((l) => l.trim());
  const errors: string[] = [];
  if (lines.length !== 2 || lines.some((l) => l.length !== 44)) {
    return { documentType: '', issuingState: '', surname: '', givenNames: '', documentNumber: '', nationality: '', dateOfBirth: '', sex: '', expiryDate: '', valid: false, errors: ['MRZ is not TD3 (2 x 44 characters)'] };
  }
  const [l1, l2] = lines;
  const [surname, given = ''] = l1.slice(5).split('<<');
  const docNum = l2.slice(0, 9);
  const dob = l2.slice(13, 19);
  const expiry = l2.slice(21, 27);
  const personal = l2.slice(28, 42);
  if (checkDigit(docNum) !== Number(l2[9])) errors.push('document number check digit');
  if (checkDigit(dob) !== Number(l2[19])) errors.push('date of birth check digit');
  if (checkDigit(expiry) !== Number(l2[27])) errors.push('expiry date check digit');
  const personalCd = l2[42] === '<' ? 0 : Number(l2[42]);
  if (checkDigit(personal) !== personalCd) errors.push('personal number check digit');
  const composite = l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43);
  if (checkDigit(composite) !== Number(l2[43])) errors.push('composite check digit');
  return {
    documentType: l1.slice(0, 2).replace(/</g, ''),
    issuingState: l1.slice(2, 5).replace(/</g, ''),
    surname: surname.replace(/</g, ' ').trim(),
    givenNames: given.replace(/</g, ' ').trim(),
    documentNumber: docNum.replace(/</g, ''),
    nationality: l2.slice(10, 13).replace(/</g, ''),
    dateOfBirth: yymmddToIso(dob, 'birth', refYear),
    sex: l2[20],
    expiryDate: yymmddToIso(expiry, 'expiry', refYear),
    valid: errors.length === 0,
    errors,
  };
}

export interface Td3Fields {
  issuingState: string;
  surname: string;
  givenNames: string;
  documentNumber: string;
  nationality: string;
  dateOfBirth: string;
  sex: string;
  expiryDate: string;
}

const pad = (s: string, n: number) => (s + '<'.repeat(n)).slice(0, n);
const mrzName = (s: string) => s.toUpperCase().replace(/[^A-Z]+/g, '<');
const isoToYymmdd = (iso: string) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);

export function buildTd3(f: Td3Fields): string {
  const l1 = pad(`P<${pad(f.issuingState, 3)}${mrzName(f.surname)}<<${mrzName(f.givenNames)}`, 44);
  const doc = pad(f.documentNumber, 9);
  const dob = isoToYymmdd(f.dateOfBirth);
  const exp = isoToYymmdd(f.expiryDate);
  const personal = pad('', 14);
  const body = `${doc}${checkDigit(doc)}${pad(f.nationality, 3)}${dob}${checkDigit(dob)}${f.sex}${exp}${checkDigit(exp)}${personal}${checkDigit(personal)}`;
  const composite = body.slice(0, 10) + body.slice(13, 20) + body.slice(21, 43);
  return `${l1}\n${body}${checkDigit(composite)}`;
}
