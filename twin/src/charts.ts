import type { TwinState } from './state';

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export function throughputChart(s: TwinState, now: number): string {
  const bucketMs = 15000;
  const buckets = 16;
  const end = Math.ceil(now / bucketMs) * bucketMs;
  const data = Array.from({ length: buckets }, (_, i) => {
    const from = end - (buckets - i) * bucketMs;
    const inB = s.decisions.filter((d) => d.ts >= from && d.ts < from + bucketMs);
    return { ok: inB.filter((d) => d.result === 'ACCEPT').length, ko: inB.filter((d) => d.result !== 'ACCEPT').length };
  });
  const max = Math.max(3, ...data.map((d) => d.ok + d.ko));
  const w = 360;
  const h = 96;
  const bw = w / buckets;
  const bars = data.map((d, i) => {
    const okH = (d.ok / max) * (h - 8);
    const koH = (d.ko / max) * (h - 8);
    const x = i * bw + 3;
    return `<rect x="${x}" y="${h - okH}" width="${bw - 6}" height="${okH}" rx="2" class="bar-ok"/>` +
      `<rect x="${x}" y="${h - okH - koH}" width="${bw - 6}" height="${koH}" rx="2" class="bar-ko"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h + 16}" class="chart"><line x1="0" x2="${w}" y1="${h}" y2="${h}" class="axis"/>${bars}
    <text x="0" y="${h + 14}" class="tick">-4 min</text><text x="${w}" y="${h + 14}" class="tick" text-anchor="end">now</text></svg>`;
}

export function reasonsChart(s: TwinState): string {
  const counts = new Map<string, number>();
  for (const d of s.decisions) if (d.result !== 'ACCEPT') counts.set(d.reason ?? 'OTHER', (counts.get(d.reason ?? 'OTHER') ?? 0) + 1);
  if (s.alarmCount) counts.set('ALARMS', s.alarmCount);
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (!rows.length) return '<div class="empty">No rejections yet</div>';
  const max = Math.max(...rows.map((r) => r[1]));
  return rows.map(([k, v]) => `<div class="hbar"><span class="hbar-label">${esc(k.replace(/_/g, ' '))}</span><span class="hbar-track"><span class="hbar-fill ${k === 'ALARMS' ? 'alarm' : ''}" style="width:${(v / max) * 100}%"></span></span><span class="hbar-val">${v}</span></div>`).join('');
}
