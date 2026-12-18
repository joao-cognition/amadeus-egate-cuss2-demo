/**
 * Face match stub. A production gate would call the biometric provider; here a capture
 * token "EGATE-FACE-v1:<document number>" scores high only against the same passport.
 */
export interface FaceMatch {
  score: number;
  matched: boolean;
}

export const FACE_TOKEN_PREFIX = 'EGATE-FACE-v1:';

export function decodeCapture(data: string): string {
  const text = /^[A-Za-z0-9+/=]+$/.test(data) && !data.startsWith('EGATE') ? Buffer.from(data, 'base64').toString('utf8') : data;
  return text.startsWith(FACE_TOKEN_PREFIX) ? text.slice(FACE_TOKEN_PREFIX.length) : '';
}

export function matchFace(captureData: string, documentNumber: string, threshold: number): FaceMatch {
  const subject = decodeCapture(captureData);
  const score = subject && subject === documentNumber ? 0.96 : subject ? 0.23 : 0;
  return { score, matched: score >= threshold };
}
