/**
 * One-command demo: virtual lane (CUSS 2 platform + legacy SkyDev agent), the gate app and
 * the digital twin. GATE_PLATFORM selects how the gate talks to the lane (default: skydev).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../src/shared/data';
import { startPlatform, DEFAULT_CLIENT_ID, DEFAULT_CLIENT_SECRET } from '../src/platform/platform';
import { TwinHub } from '../src/twin-server/hub';

const twinPort = Number(process.env.TWIN_PORT ?? 7800);
const gatePlatform = process.env.GATE_PLATFORM ?? 'skydev';

if (!existsSync(join(ROOT, 'twin', 'dist', 'index.html'))) {
  console.error('[demo] dashboard not built - run: npm run twin:build');
  process.exit(1);
}

const hub = new TwinHub({
  port: twinPort,
  mode: 'emulator',
  platformUrl: `http://127.0.0.1:${process.env.CUSS2_PORT ?? 7700}`,
  platformSecret: DEFAULT_CLIENT_SECRET,
  staticDir: join(ROOT, 'twin', 'dist'),
  replayDirs: [join(ROOT, 'demo', 'replays'), join(ROOT, 'artifacts', 'scenarios', 'skydev'), join(ROOT, 'artifacts', 'scenarios', 'cuss2')],
});
await hub.listen();
const platform = await startPlatform({
  cuss2Port: Number(process.env.CUSS2_PORT ?? 7700),
  skydevPort: Number(process.env.SKYDEV_PORT ?? 7701),
  telemetrySink: (e) => hub.ingest(e),
});

let gate: ChildProcess | undefined;
function startGate() {
  gate = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'gate', 'index.ts')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      GATE_PLATFORM: gatePlatform,
      SKYDEV_AGENT: `127.0.0.1:${platform.skydevPort}`,
      CUSS2_URL: `http://127.0.0.1:${platform.cuss2Port}`,
      CUSS2_CLIENT_ID: process.env.CUSS2_CLIENT_ID ?? DEFAULT_CLIENT_ID,
      CUSS2_CLIENT_SECRET: process.env.CUSS2_CLIENT_SECRET ?? DEFAULT_CLIENT_SECRET,
      TWIN_HUB: `ws://127.0.0.1:${twinPort}/ingest`,
      TELEMETRY_ECHO: process.env.TELEMETRY_ECHO ?? '0',
    },
  });
  gate.on('exit', (code) => {
    if (code !== null && code !== 0) console.error(`[demo] gate exited with code ${code} (the twin shows why)`);
  });
}
startGate();

console.log(`
  E-gate demo running
    Digital twin   http://localhost:${twinPort}
    CUSS 2 lane    http://localhost:${platform.cuss2Port}  (emulator)
    Gate platform  ${gatePlatform}
  Ctrl+C to stop.
`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    gate?.kill('SIGTERM');
    await platform.close();
    await hub.close();
    process.exit(0);
  });
}
