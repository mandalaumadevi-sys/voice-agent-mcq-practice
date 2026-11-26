/* Records the "Lost in Orbit" intro clip: power on, lock 1 solved, the item picked up, the clue read,
   the item used, the lines dragged into the terminal; then (middle locks played off-camera and cut)
   the pod key opening the hatch.
   NODE_PATH=<node_modules with playwright> node record-how-to-play-cli.js <outdir>
   Writes raw.webm + marks.json (seconds from the start of the recording). Never touches the live database. */
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs');
const ROOM = 'coding-agent-cli', OUT = process.argv[2] || '.';

const CURSOR = () => addEventListener('DOMContentLoaded', () => {
  const c = document.createElement('div');
  c.innerHTML = '<svg width="34" height="34" viewBox="0 0 24 24"><path d="M4 2l15 9-7 1.5L8.5 20z" fill="#fff" stroke="#111" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: 'fixed', left: 0, top: 0, zIndex: 99999, pointerEvents: 'none', filter: 'drop-shadow(0 2px 4px rgba(0,0,0,.6))' });
  document.body.appendChild(c);
  addEventListener('pointermove', e => { c.style.transform = `translate(${e.clientX - 5}px,${e.clientY - 3}px)`; }, true);
  addEventListener('pointerdown', e => {
    const r = document.createElement('div');
    Object.assign(r.style, { position: 'fixed', left: e.clientX - 24 + 'px', top: e.clientY - 24 + 'px', width: '48px', height: '48px', borderRadius: '50%', border: '4px solid #3fd6ff', zIndex: 99998, pointerEvents: 'none' });
    document.body.appendChild(r);
    r.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1.4)', opacity: 0 }], { duration: 550 }).onfinish = () => r.remove();
  }, true);
});

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, recordVideo: { dir: OUT, size: { width: 1366, height: 768 } } });
  await ctx.addInitScript(() => { window.ESCAPE_DB = { url: 'https://YOUR-PROJECT.supabase.co', anonKey: 'YOUR-ANON-KEY' }; });
  await ctx.route('https://*.supabase.co/**', r => r.abort());
  await ctx.addInitScript(CURSOR);
  const T0 = Date.now(), marks = {}, mark = id => { marks[id] = (Date.now() - T0) / 1000; };
  const p = await ctx.newPage();
  await p.goto('file://' + path.resolve(__dirname, '..', 'rooms', ROOM, 'index.html'));
  const wait = ms => p.waitForTimeout(ms);
  process.on('unhandledRejection', async e => { console.log('FAILED', Object.keys(marks).pop(), e.message.split('\n')[0]); await p.screenshot({ path: path.join(OUT, 'stuck.png') }).catch(() => {}); process.exit(1); });
  let cx = 683, cy = 384;
  async function glide(x, y, ms = 650) { const n = Math.max(8, Math.round(ms / 25)); for (let i = 1; i <= n; i++) { const k = i / n, e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; await p.mouse.move(cx + (x - cx) * e, cy + (y - cy) * e); await wait(ms / n); } cx = x; cy = y; }
  const centre = async (sel, dx = .5, dy = .5) => { const bx = await p.locator(sel).first().boundingBox(); return [bx.x + bx.width * dx, bx.y + bx.height * dy]; };
  async function tap(sel, ms, dx, dy) { const [x, y] = await centre(sel, dx, dy); await glide(x, y, ms); await wait(150); await p.mouse.down(); await p.mouse.up(); }
  async function drag(from, to, ms = 700) { const [x, y] = await centre(from); await glide(x, y, 450); await wait(100); await p.mouse.down(); const [x2, y2] = await centre(to); await glide(x2, y2, ms); await wait(100); await p.mouse.up(); }
  const next = async () => { await p.waitForSelector('.fb.good'); await wait(1600); await tap('#pAct .btn', 450); await wait(600); };

  /* sign in (practice mode) and enter, off the clip */
  await p.fill('#fUser', 'demo'); await p.fill('#fRoll', 'DEMO'); await p.fill('#fName', 'Demo'); await p.click('#signGo');
  await wait(800); await p.evaluate(() => document.querySelector('#enter').click()); await p.click('#soundBtn');
  await p.mouse.move(cx, cy); await wait(500);

  /* ---- clip A */
  mark('a0');
  await glide(900, 300, 700); await glide(330, 380, 900);
  await tap('[data-obj="switch"]', 600); mark('light');
  await wait(1800);
  await tap('[data-obj="locker"]', 800, .5, .45); mark('lock');
  await p.waitForSelector('#panel.on'); await wait(1300);
  const q = await p.evaluate(() => ROOM.objects[0].q);
  for (const i of q[0].a) await tap(`.pickrow >> nth=${i}`, 420);
  await tap('#pAct .btn:not(.ghost)', 450); mark('first');
  await next();
  await tap(`.dval[data-i="${q[1].a}"]`, 600); await wait(500);
  await tap('#pAct .btn:not(.ghost)', 450);
  await next();
  await p.waitForSelector('.pickup'); mark('pickup'); await wait(1500);
  await tap('.pickup', 700);
  await p.waitForSelector('#noteOv.on'); mark('clue'); await wait(2600);
  await glide(640, 160, 400); await p.mouse.down(); await p.mouse.up(); await wait(700);
  await tap('.slotbox[data-i="0"]', 800); mark('use');
  await wait(500);
  await tap('[data-obj="console"]', 800, .5, .7);
  await p.waitForSelector('#panel.on', { timeout: 10000 }); await wait(1200); mark('drag');
  const c0 = await p.evaluate(() => ROOM.objects[1].q[0]);
  for (let i = 0; i < c0.ans.length; i++) await drag(`.tok:text-is("${c0.ans[i]}")`, `.tslot[data-b="${i}"]`, 550);
  await tap('#pAct .btn:not(.ghost)', 450); await wait(3200); mark('a1');

  /* ---- off the clip: play the middle locks quickly until the pod key is in the inventory */
  const objs = await p.evaluate(() => ROOM.objects.map(o => ({ id: o.id, needs: [].concat(o.needs || []), n: o.q.length, gives: o.gives })));
  const inv = ['fuse'];
  await p.waitForSelector('.fb.good'); await p.click('#pAct .btn'); await wait(300);   // on to the console's second question
  async function answer(o, from) {
    for (let i = from; i < o.n; i++) {
      const qq = await p.evaluate(([id, i]) => ROOM.objects.find(x => x.id === id).q[i], [o.id, i]);
      await wait(900);   // the question flips in first
      if (qq.t === 'match') {
        for (let k = 0; k < qq.L.length; k++) {
          const a = await p.locator('.plug').nth(k).boundingBox(), s = await p.locator(`.sock[data-r="${k}"]`).boundingBox();
          await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await p.mouse.down();
          await p.mouse.move((a.x + s.x) / 2 + 40, a.y + 30, { steps: 5 });
          await p.mouse.move(s.x + s.width / 2, s.y + s.height / 2, { steps: 5 }); await p.mouse.up();
        }
        await wait(300);
        { 
        }
      } else {
        await p.evaluate(q => {
          const $$ = s => [...document.querySelectorAll(s)], txt = e => e.textContent.trim();
          const tapTok = a => $$('.tok').find(b => txt(b) === a && !b.classList.contains('used')).click();
          if (['cloze', 'terminal', 'flow', 'fill', 'markup'].includes(q.t)) q.ans.forEach(tapTok);
          if (q.t === 'order') q.o.forEach(o => tapTok(o.replace(/`/g, '')));
          if (q.t === 'swipe') q.S.forEach(() => { const k = +document.querySelector('.swcard.top').dataset.k; document.querySelector(q.S[k][1] ? '.swbin.t' : '.swbin.f').click(); });
          if (q.t === 'dial') document.querySelector(`.dval[data-i="${q.a}"]`).click();
          if (q.t === 'spot') document.querySelector(`.spotpart[data-i="${q.a}"]`).click();
          if (q.t === 'dragto') document.querySelector(`.dttarget[data-i="${q.a}"]`).click();
          if (q.t === 'bug') document.querySelectorAll('pre.code.bug .ln')[q.line].click();
          if (q.t === 'pickmany') q.a.forEach(i => document.querySelectorAll('.pickrow')[i].click());
          if (q.t === 'typein') { const inp = document.querySelector('.tinput'); inp.value = q.ans[0]; inp.dispatchEvent(new Event('input')); }
        }, qq);
      }
      if (!(await p.$('.fb.good'))) await p.locator('#pAct .btn:not(.ghost)').first().click();
      await p.waitForSelector('.fb.good', { timeout: 8000 }); await p.click('#pAct .btn'); await wait(150);
    }
  }
  for (const o of objs) {
    if (o.id === 'locker') continue;
    if (o.id === 'door') break;
    if (o.id !== 'console') {
      for (const n of o.needs) { await p.click(`.slotbox[data-i="${inv.indexOf(n)}"]`); await p.click(`[data-obj="${o.id}"]`, { force: true }); await wait(3200); }
      await p.waitForSelector('#panel.on', { timeout: 10000 });
    }
    await answer(o, o.id === 'console' ? 1 : 0);
    await p.waitForSelector('.pickup', { timeout: 8000 }); await p.click('.pickup');
    await p.waitForSelector('#noteOv.on'); await wait(800); await p.click('#noteOv'); await wait(700);
    if (o.gives) inv.push(o.gives);
  }
  await p.mouse.move(cx, cy); await wait(1800);

  /* ---- clip B: the pod key opens the hatch */
  mark('b0');
  await wait(600);
  await tap(`.slotbox[data-i="${inv.indexOf('podkey')}"]`, 800); await wait(300);
  await tap('[data-obj="door"]', 900, .5, .45); mark('door');
  await p.waitForSelector('#panel.on', { timeout: 10000 }); await wait(1200);
  const d = await p.evaluate(() => ROOM.objects.find(o => o.id === 'door').q);
  await drag(`.tok:text-is("${d[0].ans[0]}")`, '.tslot', 650);
  await tap('#pAct .btn:not(.ghost)', 450);
  await next();
  for (let i = 0; i < d[1].ans.length; i++) await drag(`.tok:text-is(${JSON.stringify(d[1].ans[i])})`, `.blank[data-b="${i}"]`, 500);
  await tap('#pAct .btn:not(.ghost)', 450); await wait(1500);
  await tap('#pAct .btn', 600); mark('escape');
  await wait(7000); mark('b1');

  const v = p.video(); await ctx.close(); await b.close();
  fs.renameSync(await v.path(), path.join(OUT, 'raw.webm'));
  fs.writeFileSync(path.join(OUT, 'marks.json'), JSON.stringify(marks, null, 1));
  console.log(marks);
})();
