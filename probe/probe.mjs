import { chromium } from 'playwright-core';
import fs from 'node:fs';
const out = [];
const log = (...a) => { const s = a.join(' '); console.log(s); out.push(s); };
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
try {
  const res = await page.goto('https://finviz.com/map.ashx?t=sec', { waitUntil: 'domcontentloaded', timeout: 45000 });
  log('status', res && res.status(), 'url', page.url());
  await page.waitForTimeout(9000);
  log('title', await page.title());
  log('ua', await page.evaluate(() => navigator.userAgent));
  const info = await page.evaluate(() => ({
    canvases: [...document.querySelectorAll('canvas')].map(c => [c.width, c.height, c.className, c.id, Math.round(c.getBoundingClientRect().x), Math.round(c.getBoundingClientRect().y), Math.round(c.getBoundingClientRect().width), Math.round(c.getBoundingClientRect().height)]),
    text: document.body.innerText.slice(0, 600),
    ids: [...document.querySelectorAll('[id]')].map(e => e.id).filter(Boolean).slice(0, 80),
  }));
  log(JSON.stringify(info));
  await page.screenshot({ path: 'probe/probe.png' });
} catch (e) { log('ERR', String(e).slice(0, 300)); }
fs.writeFileSync('probe/log.txt', out.join('\n'));
await browser.close();
