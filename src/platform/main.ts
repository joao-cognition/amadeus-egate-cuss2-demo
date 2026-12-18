import { startPlatform } from './platform';

const backend = (process.argv.includes('--backend') ? process.argv[process.argv.indexOf('--backend') + 1] : process.env.PLATFORM_BACKEND) === 'rpi' ? 'rpi' : 'virtual';

const platform = await startPlatform({
  backend,
  cuss2Port: Number(process.env.CUSS2_PORT ?? 7700),
  skydevPort: Number(process.env.SKYDEV_PORT ?? 7701),
  twinHub: process.env.TWIN_HUB,
  clientId: process.env.CUSS2_CLIENT_ID,
  clientSecret: process.env.CUSS2_CLIENT_SECRET,
});

console.log(`[platform] ${platform.hw.model}`);
console.log(`[platform] CUSS 2   http://127.0.0.1:${platform.cuss2Port}  (oauth: /oauth/token, ws: /platform/subscribe)`);
if (platform.skydevPort) console.log(`[platform] SkyDev v1 agent tcp://127.0.0.1:${platform.skydevPort} (legacy)`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => void platform.close().then(() => process.exit(0)));
}
