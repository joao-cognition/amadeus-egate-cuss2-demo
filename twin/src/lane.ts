import type { Person, TwinState } from './state';

const NS = 'http://www.w3.org/2000/svg';
const LANE_Y = 330;
const ENTRY_X = 470;
const EXIT_X = 770;

export const LANE_SVG = `
<svg viewBox="0 70 1200 510" class="lane-svg" xmlns="${NS}">
  <defs>
    <pattern id="tiles" width="40" height="40" patternUnits="userSpaceOnUse">
      <rect width="40" height="40" fill="#0d1424"/>
      <path d="M40 0H0V40" fill="none" stroke="#16203a" stroke-width="1"/>
    </pattern>
    <linearGradient id="airside" x1="0" x2="1">
      <stop offset="0" stop-color="#0d1424" stop-opacity="0"/>
      <stop offset="1" stop-color="#12305a" stop-opacity=".55"/>
    </linearGradient>
    <linearGradient id="cabinet" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stop-color="#2a3550"/><stop offset="1" stop-color="#1a2238"/>
    </linearGradient>
    <linearGradient id="glass" x1="0" x2="1">
      <stop offset="0" stop-color="#9fd8ff" stop-opacity=".55"/><stop offset="1" stop-color="#5aa9e6" stop-opacity=".25"/>
    </linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter>
    <radialGradient id="shadow"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1200" height="600" fill="url(#tiles)"/>
  <rect x="860" width="340" height="600" fill="url(#airside)"/>
  <text x="40" y="104" class="zone-label">LANDSIDE · BOARDING QUEUE</text>
  <text x="1160" y="104" class="zone-label" text-anchor="end">AIRSIDE · TO AIRCRAFT ✈</text>
  <g class="stanchions">
    ${[110, 190, 270, 350].map((x) => `<circle cx="${x}" cy="270" r="5"/><circle cx="${x}" cy="390" r="5"/>`).join('')}
    <path d="M110 270H350M110 390H350" />
  </g>
  <g id="board" transform="translate(40 455)"></g>

  <!-- cabinets -->
  <rect x="380" y="196" width="480" height="64" rx="10" fill="url(#cabinet)" stroke="#3a4868"/>
  <rect x="380" y="400" width="480" height="64" rx="10" fill="url(#cabinet)" stroke="#3a4868"/>
  <rect id="led-top" x="388" y="254" width="464" height="5" rx="2.5" class="led"/>
  <rect id="led-bottom" x="388" y="401" width="464" height="5" rx="2.5" class="led"/>
  <text x="620" y="440" class="cab-label" text-anchor="middle" id="gate-name">GATE</text>

  <!-- scanner pedestal -->
  <g id="scanner" transform="translate(412 214)">
    <rect x="-24" y="-16" width="48" height="34" rx="6" class="device"/>
    <rect x="-16" y="-9" width="32" height="18" rx="3" class="device-window"/>
    <path id="scan-beam" d="M-14 0H14M-10 -5H10M-10 5H10" class="scan-beam"/>
    <text y="34" class="dev-label" text-anchor="middle">BCBP</text>
  </g>
  <!-- status arrow -->
  <g id="lamp" transform="translate(412 430)">
    <circle r="20" class="lamp"/>
    <path id="lamp-glyph" d="M-8 0H8M2 -7L9 0L2 7" class="lamp-glyph"/>
  </g>
  <!-- passport reader + camera -->
  <g id="docreader" transform="translate(600 216)">
    <rect x="-30" y="-16" width="60" height="34" rx="6" class="device"/>
    <rect x="-22" y="-9" width="44" height="18" rx="2" class="device-window"/>
    <text y="34" class="dev-label" text-anchor="middle">MRZ</text>
  </g>
  <g id="camera" transform="translate(690 216)">
    <rect x="-20" y="-16" width="40" height="34" rx="8" class="device"/>
    <circle r="9" class="lens"/>
    <circle id="cam-flash" r="9" class="cam-flash"/>
    <text y="34" class="dev-label" text-anchor="middle">FACE</text>
  </g>
  <!-- presence sensors -->
  <g id="zones">
    <rect id="zone-a" x="${ENTRY_X + 14}" y="264" width="140" height="132" class="zone"/>
    <rect id="zone-b" x="${ENTRY_X + 156}" y="264" width="140" height="132" class="zone"/>
    <line x1="${ENTRY_X + 84}" y1="264" x2="${ENTRY_X + 84}" y2="396" class="beam" id="beam-a"/>
    <line x1="${ENTRY_X + 226}" y1="264" x2="${ENTRY_X + 226}" y2="396" class="beam" id="beam-b"/>
    <circle cx="${ENTRY_X + 84}" cy="412" r="5" class="emitter"/><circle cx="${ENTRY_X + 226}" cy="412" r="5" class="emitter"/>
  </g>
  <text id="presence-count" x="${(ENTRY_X + EXIT_X) / 2}" y="${LANE_Y + 6}" class="presence-count" text-anchor="middle"></text>

  <!-- doors -->
  ${door('entry', ENTRY_X)}
  ${door('exit', EXIT_X)}

  <g id="people"></g>
</svg>`;

function door(id: string, x: number): string {
  return `<g id="door-${id}" class="door">
    <rect class="leaf leaf-top" x="${x - 7}" y="262" width="14" height="66" rx="5" fill="url(#glass)"/>
    <rect class="leaf leaf-bottom" x="${x - 7}" y="332" width="14" height="66" rx="5" fill="url(#glass)"/>
    <text x="${x}" y="488" class="door-label" text-anchor="middle">${id === 'entry' ? 'ENTRY' : 'EXIT'}</text>
    <text x="${x}" y="506" class="door-state" text-anchor="middle" id="door-${id}-state"></text>
  </g>`;
}

const ORDER = ['queue', 'scanning', 'entering', 'mantrap', 'exiting', 'returning', 'passed', 'turned_away', 'returned', 'stepped_back', 'held', 'gave_up'];

function position(p: Person, queueIndex: number, now: number): { x: number; y: number; o: number } {
  const age = now - p.changed;
  const fade = (ms: number) => Math.max(0, 1 - Math.max(0, age - ms) / 900);
  const lane = LANE_Y + (p.tailgater ? 8 : 0);
  switch (p.phase) {
    case 'queue': return { x: 320 - queueIndex * 62, y: LANE_Y, o: queueIndex > 5 ? 0 : 1 };
    case 'scanning': return p.tailgater ? { x: 360, y: LANE_Y + 26, o: 1 } : { x: 420, y: LANE_Y, o: 1 };
    case 'entering': return { x: ENTRY_X + 62, y: lane, o: 1 };
    case 'mantrap': return p.tailgater ? { x: ENTRY_X + 80, y: LANE_Y + 6, o: 1 } : { x: ENTRY_X + 205, y: LANE_Y, o: 1 };
    case 'exiting': return { x: EXIT_X + 70, y: lane, o: 1 };
    case 'passed': return { x: 1060 + (p.tailgater ? 20 : 0), y: LANE_Y + (p.tailgater ? 80 : 0), o: p.tailgater ? 1 : fade(2200) };
    case 'returning': return { x: ENTRY_X - 50, y: lane, o: 1 };
    case 'turned_away': return { x: 230, y: 545, o: fade(1400) };
    case 'returned':
    case 'stepped_back': return { x: 300, y: 555, o: fade(1600) };
    case 'gave_up': return { x: 150, y: 560, o: fade(1200) };
    case 'held': return { x: ENTRY_X + 150, y: LANE_Y, o: 1 };
    default: return { x: 40, y: LANE_Y, o: 0 };
  }
}

function initials(name: string): string {
  const [sur, given = ''] = name.split('/');
  return ((given[0] ?? '') + (sur[0] ?? '')).toUpperCase();
}

function personEl(p: Person): SVGGElement {
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', 'person');
  g.innerHTML = `
    <ellipse class="shadow" rx="30" ry="22" cx="3" cy="5" fill="url(#shadow)"/>
    <ellipse class="shoulders" rx="24" ry="15"/>
    <circle class="head" r="11.5"/>
    <text class="initials" y="4" text-anchor="middle">${p.tailgater ? '?' : initials(p.name)}</text>
    <g class="tag" transform="translate(0 -32)"><rect x="-46" y="-11" width="92" height="18" rx="9"/><text y="2" text-anchor="middle"></text></g>
    <g class="doc" transform="translate(26 -18)"></g>`;
  return g;
}

const DOC_ICON: Record<string, string> = {
  'boarding-pass': '<rect x="-12" y="-8" width="24" height="16" rx="2" class="doc-bp"/><path d="M-8 -3H4M-8 1H8M6 -5V5" class="doc-lines"/>',
  passport: '<rect x="-9" y="-12" width="18" height="24" rx="2" class="doc-pp"/><circle r="4" cy="-2" class="doc-lines"/><path d="M-5 6H5" class="doc-lines"/>',
  face: '<circle r="11" class="doc-face"/><circle r="4.5" cy="-2" class="doc-lines"/><path d="M-7 8Q0 2 7 8" class="doc-lines"/>',
};

export class LaneView {
  private els = new Map<string, SVGGElement>();
  constructor(private readonly root: SVGSVGElement) {}

  setBoard(html: string) {
    this.root.querySelector('#board')!.innerHTML = html;
  }

  setGateName(name: string) {
    this.root.querySelector('#gate-name')!.textContent = name;
  }

  render(s: TwinState, now: number): void {
    const r = this.root;
    const lightCls = `led led-${s.light.color}${s.light.blink ? ' blink' : ''}`;
    r.querySelector('#led-top')!.setAttribute('class', lightCls);
    r.querySelector('#led-bottom')!.setAttribute('class', lightCls);
    r.querySelector('#lamp')!.setAttribute('class', `lamp-wrap lamp-${s.light.color}${s.light.blink ? ' blink' : ''}`);
    r.querySelector('#lamp-glyph')!.setAttribute('d', s.light.color === 'red' ? 'M-7 -7L7 7M7 -7L-7 7' : s.light.color === 'amber' ? 'M0 -8V3M0 7V8' : 'M-8 0H8M2 -7L9 0L2 7');

    for (const d of ['entry', 'exit'] as const) {
      const st = s.doors[d];
      const g = r.querySelector(`#door-${d}`)!;
      g.setAttribute('class', `door door-${st.toLowerCase()}`);
      r.querySelector(`#door-${d}-state`)!.textContent = st;
    }
    for (const dev of ['scanner', 'docreader', 'camera'] as const) {
      const el = r.querySelector(`#${dev}`)!;
      const flash = s.flash[dev] && now - s.flash[dev]! < 700;
      el.setAttribute('class', `dev ${s.enabled.has(dev) ? 'dev-on' : ''} ${flash ? 'dev-flash' : ''}`);
    }
    r.querySelector('#zone-a')!.setAttribute('class', `zone ${s.presence >= 1 ? 'zone-on' : ''} ${s.presence >= 2 ? 'zone-alarm' : ''}`);
    r.querySelector('#zone-b')!.setAttribute('class', `zone ${s.presence >= 2 ? 'zone-on zone-alarm' : ''}`);
    r.querySelector('#beam-a')!.setAttribute('class', `beam ${s.presence >= 1 ? 'beam-on' : ''} ${s.presence >= 2 ? 'beam-alarm' : ''}`);
    r.querySelector('#beam-b')!.setAttribute('class', `beam ${s.presence >= 2 ? 'beam-on beam-alarm' : ''}`);
    r.querySelector('#presence-count')!.textContent = s.presence >= 2 ? `${s.presence} PEOPLE IN LANE` : '';

    const layer = r.querySelector('#people')!;
    const people = [...s.people.values()].sort((a, b) => ORDER.indexOf(a.phase) - ORDER.indexOf(b.phase) || a.arrived - b.arrived);
    const queue = people.filter((p) => p.phase === 'queue').sort((a, b) => a.arrived - b.arrived);
    const live = new Set<string>();
    for (const p of people) {
      const pos = position(p, queue.indexOf(p), now);
      if (pos.o <= 0 && this.els.has(p.id) === false) continue;
      live.add(p.id);
      let el = this.els.get(p.id);
      if (!el) {
        el = personEl(p);
        el.style.transform = `translate(${p.phase === 'queue' ? -60 : pos.x}px, ${pos.y}px)`;
        layer.appendChild(el);
        this.els.set(p.id, el);
        void el.getBoundingClientRect();
      }
      el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
      el.style.opacity = String(pos.o);
      const status = p.breach ? 'breach' : p.tailgater ? 'tailgater' : ['passed'].includes(p.phase) ? 'ok' : ['turned_away', 'returned', 'returning'].includes(p.phase) ? 'rejected' : ['scanning', 'entering', 'mantrap', 'exiting'].includes(p.phase) ? 'active' : p.phase === 'held' ? 'held' : 'idle';
      el.setAttribute('class', `person p-${status}`);
      const tag = el.querySelector('.tag text')!;
      const label = p.tailgater ? (p.breach ? 'BREACH' : 'TAILGATER') : p.name.split('/')[0];
      if (tag.textContent !== label) tag.textContent = label;
      const showTag = p.tailgater || !['queue'].includes(p.phase) || queue.indexOf(p) === 0;
      (el.querySelector('.tag') as SVGGElement).style.opacity = showTag ? '1' : '0';
      const doc = el.querySelector('.doc')!;
      const docOn = p.present && p.presentAt && now - p.presentAt < 1500 && !p.tailgater;
      const want = docOn ? DOC_ICON[p.present!] ?? '' : '';
      if (doc.getAttribute('data-k') !== (docOn ? p.present! : '')) {
        doc.innerHTML = want;
        doc.setAttribute('data-k', docOn ? p.present! : '');
      }
    }
    for (const [id, el] of this.els) {
      if (!live.has(id)) {
        el.remove();
        this.els.delete(id);
      }
    }
  }

  reset(): void {
    for (const el of this.els.values()) el.remove();
    this.els.clear();
  }
}
