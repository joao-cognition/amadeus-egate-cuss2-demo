import { expect, it } from 'vitest';
import { loadScenarios, runScenario } from '../src/scenarios/runner';

it('SKY-102: holds the exit on a second occupant until the follower steps back (SkyDev, scenario 07)', async () => {
  const [scenario] = loadScenarios(['07']);
  const run = await runScenario(scenario, 'skydev', { speed: 2, pending: [] });
  expect(run.checks.filter((c) => !c.ok)).toEqual([]);

  let occupants = 0;
  let alarmRaised = false;
  for (const e of run.replay.events) {
    if (e.type === 'presence') occupants = e.count as number;
    if (e.type === 'gate.alarm' && e.kind === 'TAILGATING' && e.active) alarmRaised = true;
    if (e.type === 'door.state' && e.door === 'exit' && (e.state === 'OPENING' || e.state === 'OPEN')) {
      expect(alarmRaised).toBe(true);
      expect(occupants).toBe(1);
    }
  }
  const tailgater = run.replay.events.filter((e) => e.type === 'world.passenger' && e.tailgater).at(-1);
  expect(tailgater?.phase).toBe('stepped_back');
}, 60000);
