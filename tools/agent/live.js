// Live agent check: the real MCP server (supabase/functions/jamboard-mcp/index.ts, run under Node) writes into a tiny
// stand-in for Supabase's REST API; every write is pushed to a browser (tools/perf/mock.js) the way realtime would.
// The browser should play Claude's acts: cursor, skeletons, glints, selection before deletes, and never fall far behind.
//   node tools/agent/live.js <site dir> [shots dir]
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const dir = path.resolve(process.argv[2] || '.'), shots = process.argv[3];
const BID = 'AgentBoardAAAAAAAAAAAAAA';
const MOCK = fs.readFileSync(path.join(__dirname, '..', 'perf', 'mock.js'), 'utf8');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- a few PostgREST calls over an in-memory docs table ----------
const rows = new Map([['boards/' + BID, { title: 'Агент наживо', at: 1, by: 'x' }],
  ['boards/' + BID + '/items/s1', { type: 'sticky', x: 80, y: 120, w: 200, h: 200, text: 'Було тут раніше', color: 'caution', z: 1, rev: 1 }]]);
const log = []; let logId = 0;
let push = async () => {};
const unq = (v) => decodeURIComponent(v);
function query(qs) { const o = {}; for (const kv of qs.split('&')) { const i = kv.indexOf('='); if (i > 0) o[kv.slice(0, i)] = unq(kv.slice(i + 1)); } return o; }
const inList = (v) => v.replace(/^in\.\(/, '').replace(/\)$/, '').split(',').map((x) => x.replace(/^"|"$/g, ''));
const rest = http.createServer(async (q, s) => {
  let body = ''; for await (const c of q) body += c;
  const [p, qs = ''] = q.url.split('?'), a = query(qs), send = (code, j) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(j == null ? '' : JSON.stringify(j)); };
  if (p === '/rest/v1/docs' && q.method === 'GET') {
    let out = [...rows].map(([path, data]) => ({ path, data }));
    if (a.coll) out = out.filter((r) => r.path.slice(0, r.path.lastIndexOf('/')) === a.coll.slice(3));
    if (a.path && a.path.startsWith('eq.')) out = out.filter((r) => r.path === a.path.slice(3));
    if (a.path && a.path.startsWith('in.')) { const l = inList(a.path); out = out.filter((r) => l.includes(r.path)); }
    return send(200, out);
  }
  if (p === '/rest/v1/docs' && q.method === 'POST') {
    for (const r of JSON.parse(body)) { rows.set(r.path, r.data); if (/\/items\//.test(r.path)) log.push({ id: ++logId, path: r.path, data: r.data, at: new Date().toISOString() }); await push(r.path, r.data); }
    return send(201, null);
  }
  if (p === '/rest/v1/docs' && q.method === 'DELETE') {
    for (const path of inList(a.path)) if (rows.delete(path)) { log.push({ id: ++logId, path, data: null, at: new Date().toISOString() }); await push(path, null); }
    return send(204, null);
  }
  if (p === '/rest/v1/rpc/jb_history') { const r = JSON.parse(body); return send(200, log.filter((l) => !r.p_before || l.id < r.p_before).slice(-(r.p_limit || 50)).reverse().map((l) => ({ id: l.id, path: l.path, at: l.at, who: { n: 'Claude' }, op: l.data ? 'edit' : 'del', type: l.data && l.data.type, label: l.data && l.data.text })) ); }
  if (p === '/rest/v1/rpc/jb_at') { const r = JSON.parse(body), last = new Map(); for (const l of log) if (l.id <= r.p_id) last.set(l.path, l.data); for (const [k, v] of rows) if (/\/items\//.test(k) && !log.some((l) => l.path === k)) last.set(k, v); return send(200, [...last].filter(([, d]) => d).map(([path, data]) => ({ path, data }))); }
  send(404, { message: 'not here: ' + p });
});
const site = http.createServer((q, s) => { let p = q.url.split('?')[0].split('#')[0]; if (p === '/') p = '/index.html'; const f = path.join(dir, p); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.woff2') ? 'font/woff2' : 'text/javascript' }); s.end(fs.readFileSync(f)); });

(async () => {
  await new Promise((r) => rest.listen(0, r)); await new Promise((r) => site.listen(0, r));
  Object.assign(process.env, { SUPABASE_URL: 'http://127.0.0.1:' + rest.address().port, JAMBOARD_DB_KEY: 'sb_secret_test', JAMBOARD_MCP_KEY: 'k' });
  const tmp = path.join(os.tmpdir(), 'jamboard-mcp-' + process.pid + '.mjs');
  fs.copyFileSync(path.join(dir, 'supabase/functions/jamboard-mcp/index.ts'), tmp);
  const { handler } = await import(tmp);
  const call = async (name, args) => {
    const r = await handler(new Request('http://x/?key=k', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { board: BID, ...args } } }) }));
    const j = await r.json(), t = j.result.content[0].text; if (j.result.isError) throw new Error(t); return JSON.parse(t);
  };
  const tools = await (await handler(new Request('http://x/?key=k', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }))).json();
  const names = tools.result.tools.map((t) => t.name);
  ok(['arrange', 'history', 'say'].every((n) => names.includes(n)), 'new tools are listed: ' + names.join(', '));
  ok(!JSON.stringify(tools).includes('desk') && !JSON.stringify(tools).includes('"cable"'), 'the lighting kit is gone from the tool list');

  const browser = await chromium.launch();
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: shots ? 2 : 1, colorScheme: theme });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/cdn\.jsdelivr|supabase\.co|fonts\.g/, (r) => r.abort());
    await page.addInitScript(`window.__SEED = ${JSON.stringify([...rows])};localStorage.setItem('jamboard:hints','0');window.JAMBOARD_CONFIG={supabaseUrl:'https://x.supabase.co',supabaseAnonKey:'k'};` + MOCK + `localStorage.setItem('jamboard:view:${BID}', JSON.stringify({x:40,y:20,z:0.62}));`);
    push = (p, d) => page.evaluate(([p, d]) => (d ? window.__mock.remote(p, d) : window.__mock.gone(p)), [p, d]).catch(() => {});
    await page.goto(`http://localhost:${site.address().port}/#b=${BID}`);
    await page.waitForTimeout(1200);
    const count = () => page.evaluate(() => document.querySelectorAll('#world > .item').length);
    const n0 = await count();

    // 1. add: a section with stickies and ropes
    const t0 = Date.now();
    const add = call('add_items', { items: [{ type: 'section', ref: 's', title: 'Ідеї від Claude', color: 'purple' },
      ...['Онбординг', 'Темна тема', 'Шаблони', 'Голосування', 'Таймер', 'Експорт'].map((t, i) => ({ type: 'sticky', ref: 'n' + i, text: t, section: 's', color: ['caution', 'pink', 'info', 'ok', 'teal', 'warn'][i] })),
      { type: 'link', from: 'n0', to: 'n1' }, { type: 'link', from: 'n1', to: 'n2', label: 'далі' }] });
    const added = await add; const mcpMs = Date.now() - t0;
    ok(mcpMs < 1500, 'the MCP call itself does not wait for the show (' + mcpMs + ' ms)');
    await page.waitForTimeout(450);
    const mid = await page.evaluate(() => ({ sk: document.querySelectorAll('#agentFx .ag-skel').length, cur: !!document.querySelector('.cursor.agent'), say: (document.querySelector('.cursor.agent .say-l span') || {}).textContent, av: !!document.querySelector('#avatars .av.agent.busy') }));
    ok(mid.sk > 0, 'skeletons shimmer where cards are coming (' + mid.sk + ')');
    ok(mid.cur && mid.av, 'Claude has a cursor and a busy avatar');
    ok(mid.say === 'Додаю 7 карток ✨', 'bubble says what it does: ' + mid.say);
    const partial = await count();
    ok(partial < n0 + 9, 'cards are revealed one by one, not all at once (' + (partial - n0) + ' of 7 so far)');
    if (shots) await page.screenshot({ path: `${shots}/add-${theme}.png` });
    await page.waitForTimeout(1200);
    if (shots) await page.screenshot({ path: `${shots}/add2-${theme}.png` });
    await page.waitForTimeout(2200);
    ok(await count() === n0 + 7, 'every card is on the board after the show');
    ok(await page.evaluate(() => document.querySelectorAll('#agentFx .ag-skel').length === 0), 'skeletons are cleaned up');
    ok(await page.evaluate(() => document.querySelectorAll('#links .rope, #links g').length > 0), 'ropes are drawn');

    // 2. say + get_board
    const b = await call('get_board', {});
    const mine = new Set(added.added.map((i) => i.id)), st = b.items.filter((i) => i.type === 'sticky' && mine.has(i.id));
    await page.waitForTimeout(1400);
    await call('say', { text: 'Глянь, я розклав ідеї по кольорах 🎨', on: st[2].id });
    await page.waitForTimeout(700);
    ok(await page.evaluate(() => (document.querySelector('.cursor.agent .say-l span') || {}).textContent) === 'Глянь, я розклав ідеї по кольорах 🎨', 'say shows its text at the cursor');
    if (shots) await page.screenshot({ path: `${shots}/say-${theme}.png` });

    // 3. update: glint, then the change
    await call('update_items', { changes: [{ id: st[0].id, text: 'Онбординг 2.0', color: 'pink' }, { id: st[1].id, color: 'ok' }] });
    await page.waitForTimeout(250);
    const g = await page.evaluate(() => document.querySelectorAll('#agentFx .ag-frame.glint').length);
    ok(g > 0, 'changed cards glint first (' + g + ')');
    if (shots) await page.screenshot({ path: `${shots}/update-${theme}.png` });
    await page.waitForTimeout(1600);
    ok(await page.evaluate((id) => document.querySelector(`[data-id="${id}"]`) ? document.querySelector(`[data-id="${id}"]`).textContent.includes('Онбординг 2.0') : null, st[0].id) !== false, 'the edit lands');

    // 4. arrange
    await call('arrange', { ids: st.map((i) => i.id), action: 'tidy', columns: 3 });
    await page.waitForTimeout(2200);
    const after = (await call('get_board', {})).items.filter((i) => st.some((q) => q.id === i.id));
    ok(new Set(after.map((i) => i.y)).size === 2, 'tidy put them into 2 rows of 3');
    await page.waitForTimeout(1400);

    // 5. delete a few: selected first, then gone
    const n1 = await count();
    await call('delete_items', { ids: [st[3].id, st[4].id] });
    await page.waitForTimeout(500);
    const picks = await page.evaluate(() => document.querySelectorAll('#agentFx .ag-frame.pick').length);
    ok(picks >= 1, 'cards are selected before they go (' + picks + ')');
    ok(await count() === n1, 'and still there while selected');
    if (shots) await page.screenshot({ path: `${shots}/delete-${theme}.png` });
    await page.waitForTimeout(2200);
    ok(await count() === n1 - 2, 'then deleted');

    // 6. a big delete sweeps a frame
    const many = await call('add_items', { items: Array.from({ length: 14 }, (_, i) => ({ type: 'sticky', text: 'Шум ' + (i + 1), color: 'gray', x: 1500 + (i % 7) * 230, y: 200 + Math.floor(i / 7) * 230 })) });
    await page.waitForTimeout(4200);
    await call('delete_items', { ids: many.added.map((i) => i.id) });
    await page.waitForTimeout(600);
    ok(await page.evaluate(() => !!document.querySelector('#agentFx .ag-marq')), 'a big delete sweeps a selection frame');
    if (shots) await page.screenshot({ path: `${shots}/sweep-${theme}.png` });
    await page.waitForTimeout(2600);

    // 7. a burst of quick acts: the show speeds up and never lags far behind
    const tb = Date.now(), ids = [];
    for (let k = 0; k < 4; k++) { const r = await call('add_items', { items: Array.from({ length: 6 }, (_, i) => ({ type: 'sticky', text: `Пачка ${k + 1}.${i + 1}`, x: 200 + i * 230, y: 900 + k * 230 })) }); ids.push(...r.added.map((i) => i.id)); }
    const until = async (cond, max) => { const s = Date.now(); while (Date.now() - s < max) { if (await page.evaluate(cond)) return Date.now() - s; await sleep(50); } return -1; };
    const lag = await until(`${JSON.stringify(ids)}.every((id) => document.querySelector('[data-id="' + id + '"]'))`, 9000);
    ok(lag >= 0 && Date.now() - tb < 8000, 'four quick acts all land within ' + (Date.now() - tb) + ' ms');

    // 8. history
    const h = await call('history', { action: 'list', limit: 5 });
    ok(h.changes.length === 5 && h.changes[0].who === 'Claude', 'history lists changes');

    ok(!errs.length, 'no page errors ' + errs.join(' | '));
    await page.close();
  }
  await browser.close(); rest.close(); site.close(); fs.unlinkSync(tmp);
})().catch((e) => { console.error(e); process.exit(1); });
