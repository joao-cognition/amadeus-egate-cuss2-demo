import { join } from 'node:path';
import { ROOT } from '../shared/data';
import { TwinHub, type TwinMode } from './hub';
import { DEFAULT_CLIENT_SECRET } from '../platform/platform';

const mode = (process.env.TWIN_MODE ?? 'emulator') as TwinMode;
const hub = new TwinHub({
  port: Number(process.env.TWIN_PORT ?? 7800),
  mode,
  label: process.env.TWIN_LABEL,
  platformUrl: process.env.CUSS2_URL ?? (mode === 'emulator' ? 'http://127.0.0.1:7700' : undefined),
  platformSecret: process.env.CUSS2_CLIENT_SECRET ?? (mode === 'emulator' ? DEFAULT_CLIENT_SECRET : undefined),
  staticDir: join(ROOT, 'twin', 'dist'),
  replayDirs: [join(ROOT, 'demo', 'replays'), join(ROOT, 'artifacts'), join(ROOT, 'artifacts', 'scenarios', 'skydev'), join(ROOT, 'artifacts', 'scenarios', 'cuss2')],
});
const port = await hub.listen();
console.log(`[twin] digital twin on http://localhost:${port}  (mode: ${mode})`);
