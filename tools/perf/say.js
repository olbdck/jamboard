// Cursor chat check: two browsers on one board, "/" opens a bubble that follows the pointer and the other sees it live.
// node tools/perf/say.js <site dir> [shots dir]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const dir = process.argv[2] || '.', shots = process.argv[3]; const BID = 'SayBoardAAAAAAAAAAAAAAAA';
const MOCK = fs.readFileSync(path.join(__dirname, 'mock.js'), 'utf8');
const BRIDGE = `(() => { const cc = window.supabase.createClient; window.supabase.createClient = (...a) => { const cl = cc(...a), ch = cl.channel; cl.channel = (t) => { const c = ch(t); c.send = (m) => { if (m && m.event === 'p' && window.__bridge) window.__bridge(t.slice(3), m.payload); return Promise.resolve(); }; return c; }; return cl; }; })();`;
const srv = http.createServer((q, s) => { let p = q.url.split('?')[0].split('#')[0]; if (p === '/') p = '/index.html'; const f = path.join(dir, p); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.woff2') ? 'font/woff2' : 'text/javascript' }); s.end(fs.readFileSync(f)); });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  await new Promise((r) => srv.listen(0, r));
  const rows = [['boards/' + BID, { title: 'Бульбашки', at: 1, by: 'x' }], ['boards/' + BID + '/items/s1', { type: 'sticky', x: 520, y: 260, w: 200, h: 200, text: 'Привіт', color: 'caution', z: 1, rev: 1 }]];
  const browser = await chromium.launch();
  for (const theme of ['light', 'dark']) {
    const pages = [];
    for (const who of ['Лисиця', 'Сова']) {
      const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: theme });
      page.errs = []; page.on('pageerror', (e) => page.errs.push(e.message));
      await page.route(/cdn\.jsdelivr|supabase\.co|fonts\.g/, (r) => r.abort());
      await page.addInitScript(`window.__SEED = ${JSON.stringify(rows)};localStorage.setItem('jamboard:hints','0');localStorage.setItem('jamboard:me', JSON.stringify({name:'${who}',emoji:'🦊',color:'${who === 'Сова' ? '#0062c4' : '#c2185b'}'}));` + MOCK + BRIDGE + `localStorage.setItem('jamboard:view:${BID}', JSON.stringify({x:0,y:0,z:1}));`);
      pages.push(page);
    }
    const [A, B] = pages;
    await A.exposeFunction('__bridge', (bid, p) => B.evaluate(([bid, p]) => window.__mock.peer(bid, p), [bid, p]).catch(() => {}));
    await B.exposeFunction('__bridge', (bid, p) => A.evaluate(([bid, p]) => window.__mock.peer(bid, p), [bid, p]).catch(() => {}));
    for (const p of pages) await p.goto(`http://localhost:${srv.address().port}/#b=${BID}`);
    await A.waitForTimeout(1500);
    // A opens the bubble with "/" under its pointer
    await A.mouse.move(300, 300); await A.waitForTimeout(100);
    await A.keyboard.press('/'); await A.waitForTimeout(350);
    ok(await A.evaluate(() => !document.querySelector('#sayMe').hidden && document.activeElement === document.querySelector('#sayMe input')), 'slash opens a focused bubble');
    ok(await A.evaluate(() => document.querySelector('#sayMe input').value === ''), 'the slash itself is not typed');
    if (shots) await A.screenshot({ path: `${shots}/say-empty-${theme}.png`, clip: { x: 220, y: 230, width: 360, height: 160 } });
    await A.keyboard.type('Глянь на цей стікер', { delay: 25 }); await A.waitForTimeout(400);
    const bTxt = await B.evaluate(() => { const s = document.querySelector('.cursor .say-l span'); return s && s.textContent; });
    ok(bTxt === 'Глянь на цей стікер', 'the other browser sees it typed live: ' + bTxt);
    ok(await B.evaluate(() => document.querySelector('.cursor .say-n').textContent) === 'Лисиця', 'with the writer’s name');
    // the bubble follows the pointer
    const r0 = await A.evaluate(() => document.querySelector('#sayMe .say-b').getBoundingClientRect().left);
    for (let i = 1; i <= 8; i++) { await A.mouse.move(300 + i * 25, 300 + i * 10); await A.waitForTimeout(16); }
    await A.waitForTimeout(200);
    const r1 = await A.evaluate(() => document.querySelector('#sayMe .say-b').getBoundingClientRect().left);
    ok(Math.abs(r1 - r0 - 200) < 2, 'bubble follows the pointer (' + Math.round(r1 - r0) + ' px)');
    ok(await A.evaluate(() => document.activeElement === document.querySelector('#sayMe input')), 'typing keeps focus while moving');
    // shortcuts stay quiet: "t" is text, not the text tool
    await A.keyboard.type(' t'); await A.waitForTimeout(100);
    ok(await A.evaluate(() => !document.querySelector('[data-tool="text"]') || document.querySelector('[data-tool="text"]').getAttribute('aria-pressed') !== 'true'), 'board shortcuts do not fire while typing');
    await A.waitForTimeout(500);
    if (shots) { await A.screenshot({ path: `${shots}/say-a-${theme}.png` }); await B.screenshot({ path: `${shots}/say-b-${theme}.png` }); }
    // B replies
    await B.mouse.move(700, 520); await B.waitForTimeout(100); await B.keyboard.press('/'); await B.keyboard.type('Ага, бачу', { delay: 20 }); await B.waitForTimeout(400);
    ok(await A.evaluate(() => [...document.querySelectorAll('.cursor .say-l span')].some((s) => s.textContent === 'Ага, бачу')), 'reply shows on the first browser');
    if (shots) await A.screenshot({ path: `${shots}/say-reply-${theme}.png` });
    // Enter: stays up a little, then goes for everyone
    await A.keyboard.press('Enter'); await A.waitForTimeout(400);
    ok(await A.evaluate(() => !document.querySelector('#sayMe').hidden && document.querySelector('#sayMe input').readOnly), 'Enter leaves the message up');
    ok(await B.evaluate(() => !!document.querySelector('.cursor .say:not(.out)')), 'others still see it after Enter');
    await A.waitForTimeout(5200);
    ok(await A.evaluate(() => document.querySelector('#sayMe').hidden), 'then it fades away');
    ok(await B.evaluate(() => !document.querySelector('.cursor .say')), 'for the other browser too');
    // Esc removes at once; no newline possible
    await B.keyboard.press('Escape'); await B.waitForTimeout(400);
    ok(await A.evaluate(() => !document.querySelector('.cursor .say')), 'Esc removes the reply at once');
    ok(await B.evaluate(() => document.querySelector('#sayMe').hidden), 'Esc hides own bubble');
    // contrast of the bubble text
    const cr = await A.evaluate(() => { const L = (h) => { const c = (i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(1) + 0.7152 * c(3) + 0.0722 * c(5); }; return ['#c2185b', '#0062c4', '#1d7a34', '#b25000', '#9b44d0', '#5e5ce6', '#007d8a', '#8a6a46'].map((h) => +(1.05 / (L(h) + 0.05)).toFixed(2)); });
    ok(cr.every((c) => c >= 4.5), 'white on every people colour passes AA: ' + cr.join(', '));
    for (const p of pages) { ok(!p.errs.length, 'no page errors ' + p.errs.join('; ')); await p.close(); }
  }
  await browser.close(); srv.close();
})();
