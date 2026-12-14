// Key visual of the boot screen (public/ui/boot-key.webp): the clearing from the spawn, rendered by
// the game itself, without HUD nor first-person arms. Then compress it, and refresh the 32x18 copy
// inlined in index.html (the data: URL of #boot .stage):
//   npx vite --port 5197 &  node tools/assets/boot-key-visual.mjs /tmp/kv.png http://localhost:5197/?offline=1
//   cwebp -q 64 -m 6 -resize 1600 900 -sharp_yuv /tmp/kv.png -o public/ui/boot-key.webp
//   magick /tmp/kv.png -resize 32x18 /tmp/lq.png && cwebp -q 50 /tmp/lq.png -o /tmp/lq.webp && base64 -i /tmp/lq.webp
import { chromium } from 'playwright';
const [, , out, url, w = 1920, h = 1080] = process.argv;
const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL, args: ['--use-angle=metal', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 })).newPage();
await page.goto(url);
await page.waitForFunction(() => !document.body.classList.contains('booting') && !!window.__zf?.viewmodel?.(), null, { timeout: 120000 });
await page.addStyleTag({ content: '#overlay,.hud,#stats,#grass-quality,#crosshair,#party{display:none!important}' });
await page.evaluate(() => { window.__zf.viewmodel().scene.children.forEach((c) => (c.visible = false)); window.__zf.scripted = true; window.__zf.teleport(0, 0, 5.6); window.__zf.look(0, 0.02); });
await new Promise((r) => setTimeout(r, 3000));
await page.screenshot({ path: out });
await browser.close();
