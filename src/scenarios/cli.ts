import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../shared/data';
import { loadPendingTickets, loadScenarios, runScenario, type GatePlatform, type ScenarioResult } from './runner';

const args = process.argv.slice(2);
const opt = (name: string, def?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};

const platform = (opt('platform', process.env.GATE_PLATFORM ?? 'skydev') as GatePlatform);
const speed = Number(opt('speed', process.env.SIM_SPEED ?? '2'));
const only = opt('only')?.split(',');
const outDir = opt('out', join(ROOT, 'artifacts', 'scenarios', platform))!;
const replayTo = opt('save-replays');
const replayTag = opt('replay-tag', '');

const pending = loadPendingTickets();
const scenarios = loadScenarios(only);
mkdirSync(outDir, { recursive: true });
console.log(`\nE-gate scenario suite - platform=${platform} speed=${speed}x - pending tickets: ${pending.join(', ') || 'none'}\n`);

const results: ScenarioResult[] = [];
for (const s of scenarios) {
  const r = await runScenario(s, platform, { speed, pending });
  results.push(r);
  const icon = r.status === 'PASS' ? 'PASS   ' : r.status === 'FAIL' ? 'FAIL   ' : r.passed ? 'PENDING (passes)' : 'PENDING';
  console.log(`  ${icon.padEnd(8)} ${s.id.padEnd(28)} ${(r.durationMs / 1000).toFixed(1)}s${r.pendingTickets.length ? `  [${r.pendingTickets.join(',')}]` : ''}`);
  if (r.fatal) console.log(`           ${r.fatal}`);
  for (const c of r.checks.filter((c) => !c.ok)) console.log(`           x ${c.name}: expected ${c.expected}, got ${c.actual}`);
  writeFileSync(join(outDir, `${s.id}.replay.json`), JSON.stringify(r.replay));
  if (replayTo) {
    mkdirSync(replayTo, { recursive: true });
    writeFileSync(join(replayTo, `${replayTag ? replayTag + '--' : ''}${s.id}--${platform}.replay.json`), JSON.stringify(r.replay));
  }
}

const count = (st: string) => results.filter((r) => r.status === st).length;
const summary = { platform, speed, pending, pass: count('PASS'), fail: count('FAIL'), pendingCount: count('PENDING'), results: results.map(({ replay: _r, ...rest }) => rest) };
writeFileSync(join(outDir, 'report.json'), JSON.stringify(summary, null, 2));

const md = [
  `### E-gate scenarios - \`${platform}\``,
  '',
  `${summary.pass} passed, ${summary.fail} failed, ${summary.pendingCount} pending (open tickets: ${pending.join(', ') || 'none'})`,
  '',
  '| Scenario | Result | Tickets | Failed checks |',
  '|---|---|---|---|',
  ...results.map((r) => `| ${r.title} | ${r.status === 'PENDING' ? (r.passed ? 'pending (passes)' : 'pending (fails)') : r.status} | ${r.tickets.join(', ')} | ${r.fatal ? r.fatal : r.checks.filter((c) => !c.ok).map((c) => `${c.name}: expected ${c.expected}, got ${c.actual}`).join('<br>')} |`),
  '',
].join('\n');
writeFileSync(join(outDir, 'report.md'), md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');

console.log(`\n${summary.pass} passed, ${summary.fail} failed, ${summary.pendingCount} pending. Replays: ${outDir}\n`);
process.exit(summary.fail ? 1 : 0);
