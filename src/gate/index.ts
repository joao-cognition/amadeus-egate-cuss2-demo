import { Telemetry } from '../shared/telemetry';
import { loadGateConfig } from '../shared/data';
import * as controller from './controller';
import { skydevLane } from './legacy/skydev';
import { cuss2Lane } from './cuss2/lane';

const telemetry = new Telemetry('gate', process.env.TWIN_HUB, process.env.TELEMETRY_ECHO !== '0');
const platform = process.env.GATE_PLATFORM ?? 'skydev';
const gate = loadGateConfig();

try {
  if (platform !== 'skydev' && platform !== 'cuss2') throw new Error('Unsupported GATE_PLATFORM');
  const lane = platform === 'cuss2' ? cuss2Lane(gate, telemetry) : skydevLane(gate.gateId, telemetry);
  await controller.start(telemetry, lane);
} catch (cause) {
  const error = cause instanceof Error ? cause.message : 'Gate startup failed';
  telemetry.emit('gate.fatal', { platform, error });
  console.error(`[gate] FATAL ${error}`);
  await telemetry.flush();
  process.exit(78);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    controller.stop();
    await telemetry.flush(500);
    process.exit(0);
  });
}
