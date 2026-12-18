import './styles.css';
import './presentation.css';
import { apply, initialState, STEP_LABEL, STEPS, type TwinEvent, type TwinState } from './state';
import { LANE_SVG, LaneView } from './lane';
import { Terminal } from './terminal';
import { reasonsChart, throughputChart } from './charts';

interface Site {
  brand: { company: string; product: string; airportName: string; terminal: string; airline: { code: string; name: string } };
  gate: { gateId: string; airport: string };
  flights: Array<{ carrier: string; number: string; to: string; gate: string; std: string; status: string }>;
}
interface Config { mode: string; label: string; canSpawn: boolean; canInject: boolean; platformUrl: string | null }

const q = new URLSearchParams(location.search);
const embed = q.has('embed');
const app = document.getElementById('app')!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmtTime = (ts: number) => new Date(ts).toISOString().slice(11, 19);

const MODE_LABEL: Record<string, string> = { emulator: 'CUSS 2 EMULATOR', sandbox: 'ELEVATION CUSS 2 SANDBOX', pi: 'RASPBERRY PI LANE', replay: 'REPLAY', test: 'TEST RUN' };

let state: TwinState = initialState();
let site: Site;
let config: Config = { mode: 'emulator', label: 'emulator', canSpawn: false, canInject: false, platformUrl: null };
let lane: LaneView | Terminal;
let clock: () => number = () => Date.now();
let isReplay = false;

const icon = {
  bcbp: '<path d="M3 6h18v12H3z"/><path d="M7 10h6M7 14h9M17 8v8"/>',
  flight: '<path d="M2 14l9-2 5-7 2 1-3 7 6 1 1 2-7 1-3 5-2-1 1-5-8-1z"/>',
  boarded: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1-4 4-6 8-6s7 2 8 6"/>',
  passport: '<path d="M6 3h12v18H6z"/><circle cx="12" cy="10" r="3"/><path d="M9 16h6"/>',
  face: '<circle cx="12" cy="12" r="8"/><circle cx="9.5" cy="10" r=".8"/><circle cx="14.5" cy="10" r=".8"/><path d="M9 15c1.5 1.2 4.5 1.2 6 0"/>',
  doors: '<path d="M4 3h7v18H4zM13 3h7v18h-7z"/><path d="M9 12h0M15 12h0"/>',
} as Record<string, string>;

function skeleton() {
  app.className = embed ? 'embed' : '';
  app.innerHTML = `
  <header class="top">
    <div class="brand"><span class="logo">${esc(site.brand.company)}</span><span class="product">Gate simulation</span></div>
    <div class="gateinfo">
      <div class="gate-id">GATE <b>${esc(site.gate.gateId)}</b></div>
      <div class="flap" id="flap"></div>
    </div>
    <div class="badges">
      <span class="badge" id="b-mode"></span>
      <span class="badge" id="b-platform"></span>
      <span class="badge state" id="b-state"></span>
      <button id="inspect">Diagnostics</button>
    </div>
  </header>
  <section id="proof" hidden></section>
  <main class="grid">
    <section class="panel lane-panel">
      <div class="lane-wrap">${LANE_SVG}</div>
      <div class="caption"><span class="scenario" id="scenario"></span><div id="action"></div></div>
      <div class="controls" id="controls"></div>
    </section>
    <aside class="side">
      <div class="summary">
        <div class="eyebrow">Gate ${esc(site.gate.gateId)} &nbsp; / &nbsp; ${esc(site.brand.terminal)}</div>
        <h1>Boarding control</h1>
        <div class="readings"><div><strong id="authorised">0</strong>Accepted</div><div><strong id="observed">0</strong>Airside</div></div>
        <div class="banner" id="banner"></div>
      </div>
      <section class="panel">
        <div class="panel-title"><span>Decision pipeline</span><span class="txn" id="txn"></span></div>
        <ol class="pipeline" id="pipeline">${STEPS.map((s) => `<li id="step-${s}" class="step"><svg viewBox="0 0 24 24" class="step-icon">${icon[s]}</svg><div><div class="step-label">${STEP_LABEL[s]}</div><div class="step-detail"></div></div><span class="step-dot"></span></li>`).join('')}</ol>
      </section>
      <section class="panel docs">
        <div class="panel-title"><span>Documents read</span></div>
        <div class="doc-row"><span class="doc-k">BCBP</span><code id="raw-bcbp">-</code></div>
        <div class="doc-row"><span class="doc-k">MRZ</span><code id="raw-mrz">-</code></div>
      </section>
      <section class="panel log-panel">
        <div class="panel-title"><span>Event log</span><span class="legend"><i class="l-gate"></i>gate <i class="l-platform"></i>platform</span></div>
        <ul class="log" id="log"></ul>
      </section>
    </aside>
    <section class="panel kpis">
      <div class="kpi"><span class="kpi-v" id="k-proc">0</span><span class="kpi-l">Processed</span></div>
      <div class="kpi ok"><span class="kpi-v" id="k-ok">0</span><span class="kpi-l">Accepted</span></div>
      <div class="kpi"><span class="kpi-v" id="airside">–</span><span class="kpi-l">Airside</span></div>
      <div class="kpi ko"><span class="kpi-v" id="k-ko">0</span><span class="kpi-l">Refused</span></div>
      <div class="kpi"><span class="kpi-v" id="k-ms">-</span><span class="kpi-l">Avg decision</span></div>
      <div class="kpi"><span class="kpi-v" id="k-tp">0</span><span class="kpi-l">Pax / min</span></div>
      <div class="kpi alarm"><span class="kpi-v" id="k-al">0</span><span class="kpi-l">Alarms</span></div>
      <div class="chart-box"><div class="chart-title">Throughput <i class="sw ok"></i>boarded <i class="sw ko"></i>refused</div><div id="c-tp"></div></div>
      <div class="chart-box"><div class="chart-title">Refusals by reason</div><div id="c-rs" class="hbars"></div></div>
    </section>
  </main>
  <div class="replaybar" id="replaybar" hidden></div>`;
  lane = new LaneView(app.querySelector('svg.lane-svg') as SVGSVGElement);
  const inspect = app.querySelector<HTMLButtonElement>('#inspect')!;
  inspect.onclick = () => {
    const open = app.classList.toggle('inspect');
    inspect.textContent = open ? 'Close diagnostics' : 'Diagnostics';
  };
  const action = app.querySelector('#action')!;
  if(config.canSpawn && !q.has('replay')) {
    action.innerHTML = '<button id="incident">Run tailgating test</button>';
    action.querySelector('button')!.onclick = () => (app.querySelector('[data-spawn*="tailgater"]') as HTMLButtonElement)?.click();
  }
  app.querySelector('#controls')!.addEventListener('click', async (ev) => {
    const b = (ev.target as HTMLElement).closest('button');
    if (!b) return;
    if (b.dataset.spawn) await fetch('/api/spawn', { method: 'POST', headers: { 'content-type': 'application/json' }, body: b.dataset.spawn });
    if (b.dataset.inject) await fetch('/api/inject', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ componentID: 1, message_code: b.dataset.inject }) });
    if (b.id === 'jam') {
      const on = !b.classList.contains('on');
      b.classList.toggle('on', on);
      await fetch('/api/faults', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(on ? { exitDoor: 'jam' } : {}) });
    }
    if (b.id === 'reset') {
      await fetch('/api/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      app.querySelector('#jam')?.classList.remove('on');
    }
  });

  lane.setGateName(`GATE ${site.gate.gateId} · ${site.brand.terminal.toUpperCase()}`);
  lane.setBoard(boardSvg());
  const host = app.querySelector<HTMLElement>('.lane-wrap')!;
  const here=site.flights.find(f=>f.gate===site.gate.gateId)!;
  if (!q.has('flat')) {
    try {
      lane = new Terminal(host,site.gate.gateId,`${here.carrier}${here.number}   ${here.to}`);
      host.querySelector('svg')!.remove();
    } catch { console.warn('Using plan view'); }
  }
}

function boardSvg(): string {
  const rows = site.flights.slice(0, 3).map((f, i) => {
    const y = 34 + i * 22;
    const here = f.gate === site.gate.gateId;
    return `<text x="12" y="${y}" class="fb ${here ? 'fb-here' : ''}">${esc(f.carrier)} ${esc(f.number)}</text>
      <text x="92" y="${y}" class="fb ${here ? 'fb-here' : ''}">${esc(f.to)}</text>
      <text x="142" y="${y}" class="fb">${esc(f.std)}</text>
      <text x="200" y="${y}" class="fb">${esc(f.gate)}</text>
      <text x="250" y="${y}" class="fb ${here ? 'fb-blink' : ''}">${esc(f.status)}</text>`;
  }).join('');
  return `<rect width="350" height="${44 + Math.min(3, site.flights.length) * 22}" rx="8" class="fb-bg"/>
    <text x="12" y="16" class="fb-h">FLIGHT</text><text x="92" y="16" class="fb-h">TO</text><text x="142" y="16" class="fb-h">STD</text><text x="200" y="16" class="fb-h">GATE</text><text x="250" y="16" class="fb-h">REMARK</text>${rows}`;
}

function controls() {
  const c = app.querySelector('#controls')!;
  if (isReplay || !config.canSpawn) {
    c.innerHTML = config.canInject && !isReplay
      ? `<span class="ctl-note">Inject on ${esc(config.label)}:</span>
         <button data-inject="MEDIA_ABSENT">Scanner MEDIA_ABSENT</button><button data-inject="TIMEOUT">Scanner TIMEOUT</button>`
      : `<span class="ctl-note">${isReplay ? 'Replay mode' : `Live view of ${esc(MODE_LABEL[config.mode] ?? config.mode)}`}</span>`;
  } else {
    c.innerHTML = `
      <button class="go" data-spawn='{"generate":true}'>+ Passenger</button>
      <button class="go" data-spawn='[{"generate":true},{"generate":true},{"ref":"moreno"},{"generate":true},{"generate":true},{"ref":"dubois"},{"generate":true}]'>Boarding rush</button>
      <button data-spawn='{"ref":"moreno"}'>Wrong date</button>
      <button data-spawn='{"ref":"dubois"}'>Wrong gate</button>
      <button data-spawn='{"ref":"novak"}'>Expired passport</button>
      <button data-spawn='{"ref":"haddad"}'>Face mismatch</button>
      <button data-spawn='{"generate":true,"scan":["media_absent","ok"]}'>Scanner glitch</button>
      <button class="warn" data-spawn='{"generate":true,"tailgater":true}'>Tailgater</button>
      <button class="warn" id="jam">Door jam</button>
      <button class="ghost" id="reset">Reset</button>`;
  }

}

function setText(sel: string, text: string) {
  const el = app.querySelector(sel);
  if (el && el.textContent !== text) el.textContent = text;
}

function render() {
  const now = clock();
  const proof = app.querySelector<HTMLElement>('#proof')!;
  proof.hidden = !state.checks && config.mode !== 'test';
  if (!proof.hidden) {
    const verdict = state.scenario?.passed;
    const phases = [
      ['TypeScript', state.checks?.typecheck],
      ['Unit tests', state.checks?.test],
      ['Lane test', verdict],
    ];
    const html = phases.map(([label, ok]) => `<span class="${ok === false ? 'bad' : ok ? 'good' : ''}">${label} <b>${ok === undefined ? '···' : ok ? 'Passed' : 'Failed'}</b></span>`).join('');
    if (proof.innerHTML !== html) proof.innerHTML = html;
  }
  lane.render(state, now);
  const platform = state.platform === 'cuss2' ? 'IATA CUSS 2' : state.platform === 'skydev' ? 'SkyDev v1' : '';
  const mode = app.querySelector('#b-mode')!;
  mode.textContent = isReplay ? 'Replay' : config.mode === 'test' ? 'Live test' : config.mode==='emulator' ? 'Emulator' : config.mode;
  mode.className = `badge mode-${isReplay ? 'replay' : config.mode}`;
  const pb = app.querySelector('#b-platform')!;
  pb.textContent = platform;
  pb.className = `badge plat-${state.platform ?? 'none'}`;
  const sb = app.querySelector('#b-state')!;
  sb.textContent = state.gateState.replace(/_/g, ' ');
  sb.className = `badge state st-${state.gateState.toLowerCase()}`;
  setText('#clock', new Date(now).toISOString().slice(11, 19) + 'Z');
  const ours = site.flights.find((f) => f.gate === site.gate.gateId);
  setText('#flap', ours ? `${ours.carrier} ${ours.number}  →  ${ours.to}   ${ours.std}   ${ours.status}` : '');
  setText('#txn', state.txn ? `TXN #${state.txn}` : '');
  const sc = app.querySelector('#scenario')!;
  sc.textContent = state.scenario?.title ?? state.checks?.title ?? 'Waiting for a passenger';

  for (const s of STEPS) {
    const li = app.querySelector(`#step-${s}`)!;
    const st = state.steps[s];
    li.className = `step st-${st.status}`;
    const d = li.querySelector('.step-detail')!;
    if (d.textContent !== st.detail) d.textContent = st.detail;
  }
  setText('#raw-bcbp', state.current.raw ?? '-');
  setText('#raw-mrz', state.current.mrz ?? '-');

  const b = state.banner;
  const banner = app.querySelector('#banner') as HTMLElement;
  const ttl = b ? (b.sticky ? Infinity : b.kind === 'notice' ? 1800 : b.kind === 'breach' ? 5000 : 2600) : 0;
  if (state.breaches || state.alarms.TAILGATING || state.scenario?.passed === true) {
    const breach = Boolean(state.breaches);
    const alarm = state.alarms.TAILGATING;
    banner.className = `banner show ${breach?'b-breach':alarm?'b-alarm':'b-accept'}`;
    banner.textContent = breach ? 'Breach: unscanned traveller passed' : alarm ? 'Tailgating detected · Exit held' :
      state.scenario?.id === '07-tailgating' ? 'Follower stopped · Lane clear' : 'All lane checks passed';
    delete banner.dataset.k;
  } else if (b && now - b.at < ttl) {
    banner.className = `banner show b-${b.kind}`;
    const html = `<div class="b-title">${esc(b.title)}</div><div class="b-sub">${esc(b.subtitle)}</div>`;
    if (banner.dataset.k !== html) {
      banner.innerHTML = html;
      banner.dataset.k = html;
    }
  } else {
    banner.className = 'banner show';
    banner.textContent = state.presence>1 ? 'Two occupants detected' : state.presence===1 ? 'Checking passenger' : state.gateState === 'READY' ? 'Ready for next scan' : 'Waiting for lane';
    delete banner.dataset.k;
  }

  const logEl = app.querySelector('#log')!;
  const key = `${state.log.length}:${state.log[0]?.ts ?? 0}:${state.log[0]?.text ?? ''}`;
  if (logEl.getAttribute('data-k') !== key) {
    logEl.setAttribute('data-k', key);
    logEl.innerHTML = state.log.slice(0, 40).map((l) => `<li class="lv-${l.level} src-${l.src}"><time>${fmtTime(l.ts)}</time><i></i><span>${esc(l.text)}</span></li>`).join('');
  }

  const ok = state.decisions.filter((d) => d.result === 'ACCEPT').length;
  const ko = state.decisions.length - ok;
  const ms = state.decisions.filter((d) => d.ms).map((d) => d.ms!);
  const recent = state.decisions.filter((d) => d.ts > now - 60000 && d.result === 'ACCEPT').length;
  setText('#k-proc', String(state.decisions.length));
  setText('#k-ok', String(ok));
  const count = [...state.people.values()].filter(p=>p.phase==='passed').length;
  setText('#authorised',String(ok));
  setText('#observed',state.hasWorld || !state.txn ? String(count) : '–');
  app.querySelector('#observed')!.classList.toggle('over',count>ok);
  setText('#airside', state.hasWorld ? String(count) : '–');
  app.querySelector('#airside')!.classList.toggle('over',state.hasWorld && count > ok);
  setText('#k-ko', String(ko));
  setText('#k-ms', ms.length ? `${(ms.reduce((a, b) => a + b, 0) / ms.length / 1000).toFixed(1)}s` : '-');
  setText('#k-tp', String(recent));
  setText('#k-al', String(state.alarmCount));
  app.querySelector('#c-tp')!.innerHTML = throughputChart(state, now);
  const rs = reasonsChart(state);
  const rsEl = app.querySelector('#c-rs')!;
  if (rsEl.getAttribute('data-k') !== rs) {
    rsEl.innerHTML = rs;
    rsEl.setAttribute('data-k', rs);
  }
}

function loop() {
  render();
  setTimeout(() => requestAnimationFrame(loop), 80);
}

function connectLive() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`);
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.kind === 'hello') {
      config = msg.config;
      state = initialState();
      lane.reset();
      for (const e of msg.history as TwinEvent[]) apply(state, e);
      controls();
    } else if (msg.kind === 'event') {
      if (msg.event.type === 'lab.start') lane.reset();
      apply(state, msg.event);
    }
  };
  ws.onclose = () => setTimeout(connectLive, 1000);
}

/** Replays a recorded run; idle gaps longer than 2.5 s are compressed so recordings stay tight. */
async function startReplay(name: string) {
  isReplay = true;
  const replay = await (await fetch(`/api/replays/${encodeURIComponent(name)}`)).json();
  const raw = (replay.events as TwinEvent[]).slice().sort((a, b) => a.ts - b.ts);
  let shift = 0;
  const events = raw.map((e, i) => {
    if (i > 0) {
      const gap = e.ts - raw[i - 1].ts;
      if (gap > 2500) shift += gap - 1200;
    }
    return { ...e, ts: e.ts - shift };
  });
  const t0 = (events[0]?.ts ?? Date.now()) - 600;
  const tEnd = (events.at(-1)?.ts ?? t0) + 2500;
  let speed = Number(q.get('speed') ?? 1);
  let playhead = 0;
  let playing = q.has('autoplay');
  let idx = 0;
  let last = performance.now();
  const restart = () => {
    state = initialState();
    lane.reset();
    idx = 0;
    playhead = 0;
  };
  clock = () => t0 + playhead;
  const bar = app.querySelector('#replaybar') as HTMLElement;
  bar.hidden = false;
  const list = await (await fetch('/api/replays')).json().catch(() => []);
  const description = (r: {name:string;title:string}) => {
    const ticket = /^(SKY-\d+)-(before|after)/.exec(r.name);
    return ticket ? `${ticket[1]} · ${ticket[2]} · ${r.title.split(' (')[0]}` : r.title;
  };
  bar.innerHTML = `<button id="rp-play"></button><button id="rp-restart">⟲</button>
    <select id="rp-speed">${[0.5, 1, 2, 4].map((s) => `<option value="${s}" ${s === speed ? 'selected' : ''}>${s}x</option>`).join('')}</select>
    <div class="rp-track"><div class="rp-fill" id="rp-fill"></div></div>
    <select id="rp-pick" aria-label="Replay">${list.map((r: any) => `<option value="${esc(r.name)}" ${r.name === name ? 'selected' : ''}>${esc(description(r))}</option>`).join('')}</select>`;
  const playBtn = bar.querySelector('#rp-play') as HTMLButtonElement;
  const sync = () => (playBtn.textContent = playing ? '❚❚' : '▶');
  sync();
  playBtn.onclick = () => {
    if (playhead >= tEnd - t0) restart();
    playing = !playing;
    sync();
  };
  (bar.querySelector('#rp-restart') as HTMLButtonElement).onclick = restart;
  (bar.querySelector('#rp-speed') as HTMLSelectElement).onchange = (e) => (speed = Number((e.target as HTMLSelectElement).value));
  (bar.querySelector('#rp-pick') as HTMLSelectElement).onchange = (e) => {
    const u = new URL(location.href);
    u.searchParams.set('replay', (e.target as HTMLSelectElement).value);
    u.searchParams.set('autoplay', '1');
    location.href = u.toString();
  };
  const tick = () => {
    const nowP = performance.now();
    if (playing) playhead = Math.min(tEnd - t0, playhead + (nowP - last) * speed);
    last = nowP;
    while (idx < events.length && events[idx].ts <= t0 + playhead) apply(state, events[idx++]);
    (bar.querySelector('#rp-fill') as HTMLElement).style.width = `${(playhead / (tEnd - t0)) * 100}%`;
    if (playhead >= tEnd - t0 && playing) {
      playing = false;
      sync();
      document.body.dataset.replayDone = '1';
    }
    requestAnimationFrame(tick);
  };
  tick();
  controls();
}

async function boot() {
  site = await (await fetch('/api/site')).json();
  config = await (await fetch('/api/config')).json();
  document.title = `${site.brand.company} · E-Gate Digital Twin · Gate ${site.gate.gateId}`;
  skeleton();
  const replay = q.get('replay');
  if (replay) await startReplay(replay);
  else {
    controls();
    connectLive();
  }
  loop();
}

void boot();
