import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import WebSocket from 'ws';
import { loadScenarios, runScenario } from '../src/scenarios/runner';
import type { TwinEvent } from '../src/shared/events';

const [platform = 'cuss2', id = '11'] = process.argv.slice(2);
const [scenario] = loadScenarios([id]);
if (!scenario || !['skydev', 'cuss2'].includes(platform)) throw Error('Expected skydev|cuss2 and a scenario number');
const port = Number(process.env.TWIN_PORT ?? 7800);
const config = await fetch(`http://127.0.0.1:${port}/api/config`).catch(() => null);
if ((await config?.json())?.mode !== 'test') throw Error('Start the monitor with npm run lab first');
const socket = new WebSocket(`ws://127.0.0.1:${port}/ingest`);
await once(socket, 'open');
const trace: TwinEvent[] = [];
function publish(event: TwinEvent) {
  trace.push(event);
  socket.send(JSON.stringify(event));
  if (['gate.notice', 'gate.decision', 'gate.alarm', 'gate.fatal'].includes(event.type))
    console.log(event.type, event.code ?? event.reason ?? event.result ?? event.kind ?? event.error);
  if (event.type === 'world.passenger' && ['gave_up', 'passed', 'turned_away', 'returned', 'stepped_back'].includes(String(event.phase)))
    console.log('Lane observation:', event.name, event.phase);
}

publish({ ts: Date.now(), type: 'lab.start', src: 'runner', platform, title: scenario.title });
for (const script of ['typecheck', 'test']) {
  const check = spawnSync('npm', ['run', script], { stdio: 'inherit' });
  publish({ ts: Date.now(), type: 'lab.check', src: 'runner', script, passed: check.status === 0 });
  if (check.status !== 0) {
    socket.close();
    await once(socket, 'close');
    process.exit(1);
  }
}

console.log('Code checks passed. Starting isolated virtual lane:', platform, scenario.title);
const run = await runScenario(scenario, platform === 'cuss2' ? 'cuss2' : 'skydev', { speed: 1, pending: [], publish });
console.table(run.checks);
mkdirSync('artifacts', { recursive: true });
const output = `artifacts/${platform}-${scenario.id}.replay.json`;
writeFileSync(output, JSON.stringify({ ...run.replay, events: trace }));
console.log(run.status, output);
socket.close();
await once(socket, 'close');
process.exit(run.passed ? 0 : 1);
