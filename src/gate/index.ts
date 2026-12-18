import { Telemetry } from '../shared/telemetry';
import { loadGateConfig } from '../shared/data';
import * as legacy from './legacy/gate-skydev';

const telemetry = new Telemetry('gate', process.env.TWIN_HUB, process.env.TELEMETRY_ECHO !== '0');
const platform = process.env.GATE_PLATFORM ?? 'skydev';
const gate = loadGateConfig();

if (platform !== 'skydev') {
  const error = `GATE_PLATFORM=${platform} is not supported by this build: device access is hard-wired to the SkyDev SDK v1 (src/vendor/skydev-sdk).`;
  telemetry.emit('gate.state', { state: 'STARTING', platform, gateId: gate.gateId });
  telemetry.emit('gate.fatal', { platform, error });
  console.error(`[gate] FATAL ${error}`);
  await telemetry.flush();
  process.exit(78);
}

legacy.start(telemetry);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    legacy.stop();
    await telemetry.flush(500);
    process.exit(0);
  });
}
