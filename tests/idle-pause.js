/* Checks the idle pause (shared/idle.js) in an escape room, a classroom quiz and coding practice, with a fake clock.
   NODE_PATH=<a node_modules with playwright> node idle-pause.js [outdir]
   Practice mode only: the live database is never called. */
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.argv[2] || '.';
const url = p => 'file://' + path.resolve(__dirname, '..', p);
let fails = 0;
const ok = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); if (!cond) fails++; };

async function page(b) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { window.ESCAPE_DB = { url: 'https://YOUR-PROJECT.supabase.co', anonKey: 'YOUR-ANON-KEY' }; });
  await ctx.route('https://*.supabase.co/**', r => r.abort());
  const p = await ctx.newPage();
  p.errs = []; p.on('pageerror', e => p.errs.push(e.message));
  await p.clock.install();
  return p;
}
const secs = t => { const [m, s] = t.trim().split(':').map(Number); return m * 60 + s; };

/* the same idle story on every page: active, warning at 90 s, pause at 120 s, clock frozen, Resume, clock runs on */
async function story(p, name, readClock, keepBusy) {
  await keepBusy();                                   // activity at t = 0
  const t0 = await readClock();
  await p.clock.runFor(80000); await keepBusy();      // activity at 80 s resets the idle count
  await p.clock.runFor(80000);
  ok(`${name} · no warning 80 s after activity`, !(await p.isVisible('.idl-bar.on')));
  await p.clock.runFor(15000);
  ok(`${name} · warning after 95 s idle`, await p.isVisible('.idl-bar.on'), (await p.textContent('.idl-bar')).trim().slice(0, 60));
  await p.clock.runFor(30000);
  ok(`${name} · paused after 2 min idle`, await p.isVisible('.idl-ov'));
  await p.screenshot({ path: `${OUT}/idle-${name}.png` });
  const atPause = await readClock();
  await p.keyboard.press('a');                        // keys do nothing while paused
  await p.clock.runFor(10 * 60000);
  const later = await readClock();
  ok(`${name} · clock stopped at last activity + 2 min`, Math.abs((atPause - t0) - 200) <= 2, `t0 ${t0}s, paused at ${atPause}s`);
  ok(`${name} · clock frozen for 10 min while paused`, later === atPause, `${later}s`);
  await p.click('#idlGo');
  await p.clock.runFor(10000);
  const after = await readClock();
  ok(`${name} · Resume continues the clock`, !(await p.isVisible('.idl-ov')) && after - atPause >= 9 && after - atPause <= 11, `${after}s`);
  ok(`${name} · no page errors`, !p.errs.length, p.errs.join(' | '));
}

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });

  /* escape room */
  let p = await page(b);
  await p.goto(url('rooms/voice-agent/index.html'));
  await p.clock.runFor(1500);
  await p.fill('#fUser', 'u-test'); await p.fill('#fRoll', 'R001'); await p.fill('#fName', 'Test Student');
  await p.click('#signGo');
  await p.clock.runFor(4000); await p.waitForSelector('#introOv.on');
  await p.click('#introSkip'); await p.clock.runFor(2000);
  await story(p, 'escape-room', async () => secs(await p.textContent('#time')), () => p.mouse.click(640, 400));
  await p.context().close();

  /* classroom quiz */
  p = await page(b);
  await p.goto(url('classroom/quiz-a/index.html') + '?practice=1&name=Test%20Student&roll_no=R001');
  await p.clock.runFor(1500);
  await p.click('#go'); await p.clock.runFor(1500);            // starts the clock
  await p.click('#enter'); await p.clock.runFor(1500);           // level 1
  await story(p, 'classroom-quiz', async () => secs(await p.textContent('#time')), () => p.mouse.move(300 + Math.random() * 50, 300));
  await p.context().close();

  /* coding practice */
  p = await page(b);
  await p.goto(url('coding-practice/voice-agent/index.html') + '#fast');
  await p.clock.runFor(1500);
  await p.evaluate(() => window.__v.q(0)); await p.clock.runFor(1500);
  const left = async () => 35 * 60 - secs((await p.textContent('.tm')).replace(/[^\d:]/g, ''));
  await story(p, 'coding-practice', left, () => p.keyboard.press('Shift'));
  /* a reload while paused keeps the pause */
  await p.clock.runFor(130000);
  ok('coding-practice · paused again', await p.isVisible('.idl-ov'));
  const before = await left();
  await p.reload(); await p.clock.runFor(3000);
  ok('coding-practice · still paused after a reload', await p.isVisible('.idl-ov'));
  await p.clock.runFor(60000);
  ok('coding-practice · time away during the reload not counted', Math.abs((await left()) - before) <= 1, `${before}s → ${await left()}s`);
  await p.context().close();

  await b.close();
  console.log(fails ? `${fails} FAILED` : 'all passed');
  process.exit(fails ? 1 : 0);
})();
