/**
 * Captures the digital twin with headless Chrome: screenshots and optional video.
 *   tsx scripts/capture.ts --url http://localhost:7800/?replay=x&autoplay=1 --out shot.png [--wait 8000] [--video out-dir] [--until-replay-done]
 */
import { existsSync, readdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (n: string, d?: string) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);

function chromePath(): string | undefined {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const base = '/opt/.devin/chrome/chrome';
  if (existsSync(base)) {
    const d = readdirSync(base).find((x) => x.startsWith('linux-'));
    if (d) return `${base}/${d}/chrome-linux64/chrome`;
  }
  return ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
}

const url = opt('url', 'http://localhost:7800/')!;
const width = Number(opt('width', '1920'));
const height = Number(opt('height', '1080'));
const browser = await chromium.launch({ executablePath: chromePath(), args: ['--hide-scrollbars'] });
const video = opt('video');
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, ...(video ? { recordVideo: { dir: video, size: { width, height } } } : {}) });
const page = await context.newPage();
await page.goto(url);
if (args.includes('--until-replay-done')) {
  await page.waitForFunction(() => document.body.dataset.replayDone === '1', null, { timeout: 600000, polling: 250 });
  await page.waitForTimeout(Number(opt('tail', '1200')));
} else {
  await page.waitForTimeout(Number(opt('wait', '3000')));
}
const shots = opt('shots');
if (shots) {
  for (const s of shots.split(',')) {
    const [ms, file] = s.split('=');
    await page.waitForTimeout(Number(ms));
    await page.screenshot({ path: file });
  }
}
const out = opt('out');
if (out) await page.screenshot({ path: out });
await context.close();
if (video) console.log(`video: ${await page.video()?.path()}`);
await browser.close();
