// A big chip board: a die with 2000 blocks in clusters and 3000 buses between neighbours (all routed by Route).
// usage: node tools/perf/chipbench.js <siteDir> [label]   (THR=4 for a 4× slower CPU)
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const dir = process.argv[2] || '.', label = process.argv[3] || 'chip';
const BID = 'ChipBenchAAAAAAAAAAAAAAA';
const MOCK = fs.readFileSync(path.join(__dirname, 'mock.js'), 'utf8');
const srv = http.createServer((q, s) => {
  let p = decodeURIComponent(q.url.split('?')[0].split('#')[0]); if (p === '/') p = '/index.html';
  const f = path.join(dir, p); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); s.end(fs.readFileSync(f));
});
function gen() {
  const rows = [['boards/' + BID, { title: 'Chip bench', at: 1, by: 'b' }]], P = (x) => 'boards/' + BID + '/items/' + x;
  let n = 0; const id = () => 'c' + (n++).toString(36).padStart(6, '0');
  const C = 50, R = 40, S = 230, T = 130, ICONS = ['core', 'alu', 'regs', 'sram', 'sm', 'tensor'], COL = ['info', 'warn', 'purple', 'ok', 'info', 'purple'];
  rows.push([P(id()), { type: 'section', title: 'Кристал', desk: true, u: 'mm', autofit: false, color: 'gray', x: -80, y: -80, w: C * S + 120, h: R * T + 120, z: 0, rev: 1 }]);
  for (let q = 0; q < 20; q++) rows.push([P(id()), { type: 'section', title: 'Кластер ' + q, autofit: false, color: 'purple', x: (q % 5) * 10 * S - 30, y: Math.floor(q / 5) * 10 * T - 40, w: 10 * S - 20, h: 10 * T - 20, z: 1 + q, rev: 1 }]);
  const g = [];
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) { const k = id(), t = (r * C + c) % 6; g.push(k); rows.push([P(k), { type: 'node', shape: t === 1 ? 'hex' : 'rect', icon: ICONS[t], color: COL[t], text: 'Блок ' + (r * C + c), x: c * S, y: r * T, w: 180, h: 72, z: 100 + r * C + c, rev: 1 }]); }
  let links = 0; const BITS = [64, 128, 256, 512, 1024];
  for (let r = 0; r < R && links < 3000; r++) for (let c = 0; c < C && links < 3000; c++) {
    const a = g[r * C + c];
    if (c + 1 < C) { rows.push([P(id()), { type: 'link', a, b: g[r * C + c + 1], bits: BITS[links % 5], ...(links % 3 ? {} : { both: true }), z: 9000 + links, rev: 1 }]); links++; }
    if (r + 1 < R && links < 3000) { rows.push([P(id()), { type: 'link', a, b: g[(r + 1) * C + c], bits: 256, z: 9000 + links, rev: 1 }]); links++; }
  }
  return { rows, g, links };
}
(async () => {
  await new Promise((r) => srv.listen(0, r)); const port = srv.address().port;
  const G = gen(); console.log(label, 'blocks', G.g.length, 'buses', G.links);
  const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => console.error('PAGEERR', e.message));
  await page.route(/cdn\.jsdelivr|supabase\.co|fonts\.g/, (r) => r.abort());
  await page.addInitScript(`localStorage.setItem('jamboard:hints','0'); window.__SEED = ${JSON.stringify(G.rows)};` + MOCK + `
    window.__frames = []; (function loop(t){ window.__frames.push(t); requestAnimationFrame(loop); })(performance.now());`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  async function measure(name, fn) {
    await page.evaluate(() => { window.__frames = [performance.now()]; });
    const a = await metrics(); const t0 = Date.now();
    await fn();
    const b = await metrics(); const wall = (Date.now() - t0) / 1000;
    const fr = await page.evaluate(() => window.__frames);
    const d = []; for (let i = 1; i < fr.length; i++) d.push(fr[i] - fr[i - 1]); d.sort((x, y) => x - y);
    const q = (p) => d.length ? +d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1) : 0;
    console.log(label, name, JSON.stringify({ cpuPerSec_ms: +(((b.TaskDuration - a.TaskDuration) * 1000) / wall).toFixed(1), script_ms: +((b.ScriptDuration - a.ScriptDuration) * 1000).toFixed(0), frames: d.length, p50: q(0.5), p95: q(0.95), max: q(1), janky: d.filter((x) => x > 25).length }));
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: +(process.env.THR || 1) });
  const t0 = Date.now();
  await page.goto(`http://localhost:${port}/#b=${BID}`);
  await page.waitForFunction((n) => document.querySelectorAll('.item').length >= n, G.g.length, { timeout: 180000 });
  await page.waitForFunction((n) => document.querySelectorAll('#links g[data-link]').length >= n, G.links, { timeout: 180000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  console.log(label, 'load_s', (Date.now() - t0) / 1000);
  await page.waitForTimeout(1500); await page.keyboard.press('Escape'); await page.mouse.move(5, 450);
  await page.keyboard.press('Shift+Digit1'); await page.waitForTimeout(900);
  await measure('idle_fitAll_3s', () => page.waitForTimeout(3000));
  await measure('pan_fitAll', async () => { for (let i = 0; i < 90; i++) { await page.mouse.wheel(i < 45 ? 6 : -6, 3); await page.waitForTimeout(16); } });
  await page.evaluate(() => { const v = { x: 100, y: 100, z: 1 }; for (const k of Object.keys(localStorage)) if (k.includes('view')) localStorage.setItem(k, JSON.stringify(v)); });
  await page.reload();
  await page.waitForFunction((n) => document.querySelectorAll('#links g[data-link]').length >= n, G.links, { timeout: 180000 });
  await page.waitForTimeout(2000); await page.mouse.move(5, 450);
  await measure('idle_zoom1_3s', () => page.waitForTimeout(3000));
  await measure('pan_zoom1', async () => { for (let i = 0; i < 90; i++) { await page.mouse.wheel(i < 45 ? 12 : -12, 6); await page.waitForTimeout(16); } });
  await measure('zoom_pinch', async () => { await page.mouse.move(700, 450); await page.keyboard.down('Control'); for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, i < 20 ? 12 : -12); await page.waitForTimeout(16); } await page.keyboard.up('Control'); });
  const box = await page.evaluate((id) => { const r = document.querySelector(`.item[data-id="${id}"]`).getBoundingClientRect(); return { x: r.x + 30, y: r.y + r.height / 2 }; }, G.g[52]);
  await measure('drag_block_with_buses', async () => {
    await page.mouse.move(box.x, box.y); await page.mouse.down();
    for (let i = 0; i < 60; i++) { await page.mouse.move(box.x + i * 3, box.y + Math.sin(i / 6) * 50); await page.waitForTimeout(16); }
    await page.mouse.up(); await page.waitForTimeout(300);
  });
  await page.evaluate(() => window.gc && window.gc());
  const m = await metrics(); console.log(label, 'heapMB', +(m.JSHeapUsedSize / 1048576).toFixed(1), 'domNodes', m.Nodes);
  await browser.close(); srv.close();
})().catch((e) => { console.error(e); process.exit(1); });
