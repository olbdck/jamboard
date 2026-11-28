// Chip kit check: palette kit switch, a die in mm, chip blocks, bus width, arrays, templates, going inside a block and back.
// node tools/perf/chip.js <site dir> [shots dir]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const dir = process.argv[2] || '.', shots = process.argv[3]; const BID = 'ChipBoardAAAAAAAAAAAAAAA';
const MOCK = fs.readFileSync(path.join(__dirname, 'mock.js'), 'utf8');
const srv = http.createServer((q, s) => { let p = q.url.split('?')[0].split('#')[0]; if (p === '/') p = '/index.html'; const f = path.join(dir, p); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.woff2') ? 'font/woff2' : 'text/javascript' }); s.end(fs.readFileSync(f)); });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  await new Promise((r) => srv.listen(0, r));
  const rows = [['boards/' + BID, { title: 'Чип', at: 1, by: 'x' }]];
  const browser = await chromium.launch();
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: theme });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/cdn\.jsdelivr|supabase\.co|fonts\.g/, (r) => r.abort());
    await page.addInitScript(`if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('jamboard:hints','0'); localStorage.setItem('jamboard:view:${BID}', JSON.stringify({x:0,y:0,z:1})); } window.__SEED = ${JSON.stringify(rows)};` + MOCK);
    await page.goto(`http://localhost:${srv.address().port}/#b=${BID}`);
    await page.waitForTimeout(1200);
    const docs = (b = BID) => page.evaluate((b) => [...window.__mock.rows].filter(([p]) => p.startsWith(`boards/${b}/items/`)).map(([p, d]) => ({ id: p.split('/').pop(), ...d })), b);
    // the chip kit in the W palette
    await page.keyboard.press('w'); await page.waitForTimeout(150);
    await page.click('#palette .kit-seg button:nth-child(2)'); await page.waitForTimeout(150);
    const n = await page.evaluate(() => document.querySelectorAll('#palette .nd-btn').length);
    ok(n === 13, 'chip palette has 12 blocks + die (' + n + ')');
    // die: click = 20 × 16 mm
    await page.click('#palette .nd-btn:last-of-type'); await page.mouse.click(520, 420); await page.waitForTimeout(400);
    let d = await docs(); const die = d.find((i) => i.desk && i.u === 'mm');
    ok(die && die.w === 800 && die.h === 640, 'die 20 × 16 mm made');
    ok(await page.evaluate(() => document.querySelector('.section.desk .dk-size').textContent.includes('мм²')), 'die shows its area: ' + await page.evaluate(() => document.querySelector('.section.desk .dk-size').textContent));
    await page.keyboard.press('Escape');
    // a core and an L2 on the die
    await page.keyboard.press('w'); await page.click('#palette .nd-btn:nth-of-type(1)'); await page.mouse.click(260, 230); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await page.keyboard.press('w'); await page.click('#palette .nd-btn:nth-of-type(4)'); await page.mouse.click(560, 560); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    d = await docs(); const core = d.find((i) => i.icon === 'core'), l2 = d.find((i) => i.icon === 'sram');
    ok(core && l2 && core.text === 'Ядро CPU', 'core and L2 placed');
    // a bus between them, 256 bit, two-way
    await page.evaluate(([a, b, B]) => window.__mock.remote(`boards/${B}/items/bus1`, { type: 'link', a, b, z: 50, rev: Date.now() + 1000 }), [core.id, l2.id, BID]); await page.waitForTimeout(500);
    const rp = await page.evaluate(() => { const r = document.querySelector('#links g[data-link="bus1"] .rope-hit').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    await page.evaluate(() => { const g = document.querySelector('#links g[data-link="bus1"]'); g.querySelector('.rope-hit').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 9, clientX: 1, clientY: 1 })); g.querySelector('.rope-hit').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 9, clientX: 1, clientY: 1 })); });
    await page.waitForTimeout(300);
    await page.selectOption('#linkBits', '256'); await page.waitForTimeout(200); await page.click('#linkBothBtn'); await page.waitForTimeout(400);
    const bus = (await docs()).find((i) => i.id === 'bus1');
    ok(bus.bits === 256 && bus.both === true, 'bus is 256 bit two-way');
    ok(await page.evaluate(() => document.querySelector('.rope-label[data-link="bus1"]').textContent === '256 біт'), 'bus label shows the width');
    ok(await page.evaluate(() => getComputedStyle(document.querySelector('#links g[data-link="bus1"] .rope')).strokeWidth) !== '3.5px', 'bus is thicker');
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `bus-${theme}.png`) }); }
    // array: the core 2 × 2
    await page.keyboard.press('Escape');
    const cr = await page.evaluate((id) => { const r = document.querySelector(`.item[data-id="${id}"]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + 6]; }, core.id);
    await page.mouse.click(cr[0], cr[1]); await page.waitForTimeout(300);
    await page.click('#arrayBtn'); await page.waitForTimeout(200);
    await page.click('#arrayPop .step[data-k="c"][data-d="-1"]'); await page.click('#arrayPop .step[data-k="c"][data-d="-1"]');
    await page.click('#ayGo'); await page.waitForTimeout(500);
    d = await docs(); const cores = d.filter((i) => i.icon === 'core').map((i) => i.text).sort();
    ok(cores.join() === 'Ядро CPU 0,Ядро CPU 1,Ядро CPU 2,Ядро CPU 3', 'array 2 × 2 numbered: ' + cores.join());
    await page.keyboard.press('Control+z'); await page.waitForTimeout(400);
    ok((await docs()).filter((i) => i.icon === 'core').length === 1, 'array undone in one step');
    // template GPU from the library
    await page.keyboard.press('Escape'); await page.keyboard.press('p'); await page.waitForTimeout(500);
    await page.click('#planPop .tp-card[data-k="gpu"]');
    await page.waitForTimeout(1500);
    d = await docs(); ok(d.filter((i) => i.icon === 'sm').length === 16 && d.filter((i) => i.bits === 1024).length === 4, 'GPU template: 16 SM, 4 HBM buses: ' + d.filter((i) => i.icon === 'sm').length + '/' + d.filter((i) => i.bits === 1024).length);
    if (shots) await page.screenshot({ path: path.join(shots, `gpu-${theme}.png`) });
    // go inside SM 0 and come back
    const sm0 = d.find((i) => i.text === 'SM 0');
    await page.evaluate((id) => { const el = document.querySelector(`.item[data-id="${id}"]`); el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, clientX: el.getBoundingClientRect().x + 8, clientY: el.getBoundingClientRect().y + 8 })); el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 3 })); }, sm0.id);
    await page.waitForTimeout(300);
    await page.click('#diveBtn'); await page.waitForTimeout(1300);
    const inner = (await docs()).find((i) => i.id === sm0.id).inner;
    ok(!!inner && await page.evaluate((b) => location.hash.includes(b), inner), 'went inside SM 0 (its own board)');
    ok(await page.evaluate(() => !document.querySelector('#upBtn').hidden && document.querySelector('#upName').textContent === 'Чип'), 'way back shows the parent board');
    await page.keyboard.press('w'); await page.click('#palette .nd-btn:nth-of-type(2)'); await page.mouse.click(700, 450); await page.keyboard.press('Escape'); await page.waitForTimeout(400);
    ok((await docs(inner)).some((i) => i.icon === 'alu'), 'a block drawn inside is saved on the inner board');
    if (shots) await page.screenshot({ path: path.join(shots, `inside-${theme}.png`) });
    await page.click('#upBtn'); await page.waitForTimeout(1500);
    ok(await page.evaluate((b) => location.hash.includes(b), BID), 'back on the chip board');
    ok(await page.evaluate((id) => document.querySelector(`.item[data-id="${id}"]`).classList.contains('sel'), sm0.id), 'the block we left is selected');
    ok(await page.evaluate((id) => !document.querySelector(`.item[data-id="${id}"] .ndive`).hidden, sm0.id), 'the block shows its way inside');
    ok(!errs.length, theme + ': no page errors ' + errs.join(' | '));
    await page.close();
    await page.context().close().catch(() => {});
  }
  await browser.close(); srv.close();
})();
