import { expect, it } from 'vitest';
import { apply, initialState } from '../twin/src/state';

it('isolates observations and alarm banners across consecutive runs in one monitor', () => {
  const state = initialState();
  apply(state, { ts: 1, src: 'platform', type: 'world.passenger', id: 'follower', phase: 'passed', breach: true });
  expect(state.breaches).toBe(1);
  apply(state, { ts: 2, src: 'runner', type: 'lab.start', platform: 'skydev', title: 'Repeat' });
  expect(state.breaches).toBe(0);
  expect(state.people.size).toBe(0);
  expect(state.banner).toBeUndefined();
  apply(state, { ts: 3, src: 'gate', type: 'gate.alarm', kind: 'TAILGATING', active: true });
  expect(state.banner?.kind).toBe('alarm');
});
