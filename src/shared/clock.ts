/**
 * Gate clock. GATE_CLOCK pins "now" to a fixed instant (used by the scenario tests so BCBP
 * dates are deterministic); time still advances from the moment it was first read.
 */
let base: { spec: string; pinned: number; at: number } | undefined;

export function now(): Date {
  const spec = process.env.GATE_CLOCK;
  if (!spec) return new Date();
  if (base?.spec !== spec) base = { spec, pinned: Date.parse(spec), at: Date.now() };
  return new Date(base.pinned + (Date.now() - base.at));
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Resolves "today", "+1d", "-45d", "+6y" or an ISO date against a reference date. */
export function resolveDate(spec: string, ref: Date = now()): string {
  if (spec === 'today') return isoDate(ref);
  const rel = /^([+-]\d+)([dy])$/.exec(spec);
  if (!rel) return spec;
  const d = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), ref.getUTCDate()));
  const n = Number(rel[1]);
  if (rel[2] === 'd') d.setUTCDate(d.getUTCDate() + n);
  else d.setUTCFullYear(d.getUTCFullYear() + n);
  return isoDate(d);
}
