/* Student details (no password) + progress, against a mock of the database functions
   (same rules as database/schema.sql + database/no-password.sql, max 2 attempts here).
   Checks: first-visit form, details remembered in this browser, confirm and start, edit details, "Not you?",
   answers saved, attempts, block on attempt 3, test login saves nothing, offline error. Never touches the live database.
   NODE_PATH=<node_modules with playwright> node tracking.js <outdir> */
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.argv[2] || require('os').tmpdir();
const PAGE = 'file://' + path.resolve(__dirname, '..', 'rooms', process.env.ROOM || 'voice-agent', 'index.html');
const MOCK = 'https://mock.supabase.test';
const MAX = 2, db = { students: {}, runs: [], answers: [] };
let nid = 1;

const best = (u, room) => { const e = db.runs.filter(r => r.user_id === u && r.room === room && r.status === 'escaped'); return { best_score: e.length ? Math.max(...e.map(r => r.score)) : null, best_time: e.length ? Math.min(...e.map(r => r.elapsed_sec)) : null, escapes: e.length }; };
const fns = {
  student_start: a => {
    const id = a.p_niat.trim().toUpperCase();
    if (!/^NIAT\d{2}[A-Z0-9]{3,8}$/.test(id) && id !== 'TEST-01') throw 'Check your NIAT ID';
    const s = db.students[id] = { name: a.p_name.trim().replace(/\s+/g, ' '), email: a.p_email.trim().toLowerCase(), university: a.p_university.trim(), section: a.p_section.trim().toUpperCase() };
    const test = id === 'TEST-01', used = db.runs.filter(r => r.user_id === id && r.room === a.p_room).length, max = test ? 100000 : MAX;
    return Object.assign({ user_id: id, name: s.name, email: s.email, university: s.university, section: s.section, is_test: test,
      attempts_used: used, max_attempts: max, attempts_left: Math.max(max - used, 0), runs: db.runs.filter(r => r.user_id === id && r.room === a.p_room) }, best(id, a.p_room));
  },
  student_run: a => {
    const id = a.p_niat; if (!db.students[id]) throw 'Unknown student';
    if (id === 'TEST-01') return { test: true, attempt_no: 1, max_attempts: 100000, attempts_left: 100000 };
    const used = db.runs.filter(r => r.user_id === id && r.room === a.p_room).length;
    if (used >= MAX) return { blocked: true, attempts_used: used, max_attempts: MAX };
    const r = { id: 'run' + nid++, user_id: id, room: a.p_room, attempt_no: used + 1, status: 'playing', score: 0, locks_opened: 0, total: a.p_total, locks_total: a.p_locks_total, elapsed_sec: 0 };
    db.runs.push(r); return { run_id: r.id, attempt_no: r.attempt_no, max_attempts: MAX, attempts_left: MAX - r.attempt_no };
  },
  log_answer: a => { const r = db.runs.find(x => x.id === a.p_run_id); if (!r || r.status !== 'playing') return null; db.answers.push(Object.assign({ user_id: r.user_id }, a)); r.score = db.answers.filter(x => x.p_run_id === r.id && x.p_first_try && x.p_correct).length; r.current_lock = a.p_object_id; return null; },
  update_run: a => { const r = db.runs.find(x => x.id === a.p_run_id); if (r && r.status === 'playing') { r.locks_opened = Math.max(r.locks_opened, a.p_locks_opened); r.elapsed_sec = Math.max(r.elapsed_sec, a.p_elapsed_sec); r.current_lock = a.p_current_lock || r.current_lock; } return null; },
  finish_run: a => { const r = db.runs.find(x => x.id === a.p_run_id); if (!r || r.status !== 'playing') return null; r.status = 'escaped'; r.locks_opened = r.locks_total; r.elapsed_sec = Math.max(r.elapsed_sec, a.p_elapsed_sec); return Object.assign({ score: r.score, attempt_no: r.attempt_no, attempts_left: MAX - r.attempt_no }, best(r.user_id, r.room)); }
};
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { window.ESCAPE_DB = { url: 'https://mock.supabase.test', anonKey: 'test-anon' }; });
  let authCalls = 0, offline = false;
  await ctx.route(MOCK + '/auth/v1/**', route => { authCalls++; return json(route, 404, {}); });
  await ctx.route(MOCK + '/rest/v1/rpc/*', async route => {
    if (offline) return route.abort('internetdisconnected');
    const req = route.request(), fn = req.url().split('/').pop(), args = JSON.parse(req.postData() || '{}');
    if (req.headers()['apikey'] !== 'test-anon') return json(route, 401, { message: 'bad key' });
    try { json(route, 200, fns[fn](args)); } catch (e) { json(route, 400, { message: String(e) }); }
  });

  async function open() {
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(PAGE); await p.waitForTimeout(1200);
    return { p, errs };
  }
  const fill = async (p, d) => { for (const [k, v] of Object.entries(d)) await p.fill(`input[name="${k}"]`, v); };
  const enter = async p => { await p.click('#introGo'); await p.click('#reelSkip'); await p.click('#enter'); await p.waitForTimeout(800); };

  /* 1. first visit: one form, no password */
  let { p, errs } = await open();
  ok(await p.isVisible('input[name="niat"]') && await p.isVisible('input[name="university"]') && await p.isVisible('input[name="section"]'), 'first visit: NIAT ID, name, email, university and section form');
  ok(!(await p.$('input[type="password"]')), 'no password field');
  await p.screenshot({ path: `${OUT}/a-form.png` });
  await fill(p, { niat: 'niat24a1234', fullname: '  Asha   Rao ', mail: 'Asha@Gmail.com', university: 'NIAT Hyderabad University', section: '' });
  await p.click('#signGo');
  const fe = await p.$$eval('.ferr', xs => xs.map(x => x.textContent).filter(Boolean).join(' | '));
  ok(/section/.test(fe), 'missing section is caught under the field: ' + fe);
  await p.fill('input[name="section"]', 'b'); await p.click('#signGo');
  await p.waitForSelector('#introOv.on', { timeout: 8000 });
  const st = db.students.NIAT24A1234;
  ok(st && st.name === 'Asha Rao' && st.email === 'asha@gmail.com' && st.university === 'NIAT Hyderabad University' && st.section === 'B', 'details saved in the database: ' + JSON.stringify(st));
  const who = (await p.textContent('#whoLine')).replace(/\s+/g, ' ').trim();
  ok(who.includes('Asha Rao') && who.includes('NIAT24A1234') && who.includes('NIAT Hyderabad University') && who.includes('Section B'), 'intro shows the student: ' + who);
  ok((await p.textContent('#attLine')).includes('Attempt 1 of 2'), 'intro shows attempt 1 of 2');
  await enter(p);
  ok(db.runs.length === 1 && db.runs[0].user_id === 'NIAT24A1234', 'run 1 started for NIAT24A1234');
  // answer the first question through the real UI: the drawer's flow question
  await p.evaluate(() => TRACK.answer('switch', 0, 'q', true, true, 1));
  await p.evaluate(() => TRACK.update(1, 'switch', 30));
  await p.waitForTimeout(800);
  ok(db.answers.length === 1 && db.answers[0].user_id === 'NIAT24A1234' && db.runs[0].locks_opened === 1, 'answer and progress saved to that run');
  await p.close();

  /* 2. next visit: saved details, one tap to start */
  db.runs[0].status = 'escaped'; db.runs[0].elapsed_sec = 300; db.runs[0].score = 15;
  ({ p, errs } = await open());
  ok(await p.isVisible('.confirm') && (await p.textContent('.cdet')).includes('Asha Rao') && (await p.textContent('.cdet')).includes('NIAT Hyderabad University'), 'next visit: confirm card with the saved details');
  await p.screenshot({ path: `${OUT}/b-confirm.png` });
  await p.click('#signGo'); await p.waitForSelector('#introOv.on', { timeout: 8000 });
  ok((await p.textContent('#attLine')).includes('Attempt 2 of 2') && (await p.locator('.runchip.best').count()) === 1, 'confirmed: attempt 2 of 2, best marked');

  /* 3. edit details from the intro page */
  await p.click('#editBtn');
  ok(await p.inputValue('input[name="niat"]') === 'NIAT24A1234' && await p.inputValue('input[name="university"]') === 'NIAT Hyderabad University', 'edit details: form filled with the saved details');
  await p.fill('input[name="university"]', 'Malla Reddy University'); await p.click('#signGo'); await p.waitForSelector('#introOv.on', { timeout: 8000 });
  ok(db.students.NIAT24A1234.university === 'Malla Reddy University' && (await p.textContent('#whoLine')).includes('Malla Reddy University'), 'edited university saved and shown');
  await p.click('#introSkip'); await p.waitForTimeout(800);
  ok(db.runs.length === 2, 'run 2 started');
  await p.close();

  /* 4. attempts used up → blocked; "Not you?" clears the saved details */
  ({ p, errs } = await open());
  await p.click('#signGo'); await p.waitForTimeout(1200);
  ok(await p.isVisible('#blockOv.on') && /No attempts left/.test(await p.textContent('#blockBox')), 'third visit: no attempts left');
  await p.click('#blkOut');
  ok(await p.isVisible('input[name="niat"]') && await p.inputValue('input[name="niat"]') === '', '"Not you?" shows an empty form');
  ok(await p.evaluate(() => TRACK.saved()) === null, '"Not you?" forgets the saved details');
  await p.close();

  /* 5. test login: nothing saved */
  ({ p, errs } = await open());
  await fill(p, { niat: 'TEST-01', fullname: 'Tester', mail: 'test@x.co', university: 'Staff', section: 'T' });
  await p.click('#signGo'); await p.waitForSelector('#introOv.on', { timeout: 8000 });
  ok(/TEST ACCOUNT.*nothing is saved/.test(await p.textContent('#attLine')), 'test login: intro says ' + (await p.textContent('#attLine')).trim());
  const before = db.runs.length;
  await enter(p);
  await p.evaluate(() => TRACK.answer('switch', 0, 'q', true, true, 1)); await p.waitForTimeout(500);
  ok(db.runs.length === before && db.answers.length === 1, 'test login: played, no run or answer saved');
  ok(!errs.length, 'test login: no page errors ' + errs.join(' | '));
  await p.close();

  /* 6. offline: a clear error, the form stays */
  ({ p, errs } = await open());
  offline = true;
  await p.click('#signGo'); await p.waitForTimeout(1500);
  ok(/Can’t reach the server/.test(await p.textContent('#signErr')) && await p.isVisible('#signGo'), 'offline: clear error, Start button is back: ' + await p.textContent('#signErr'));
  offline = false;
  await p.click('#signGo'); await p.waitForSelector('#introOv.on', { timeout: 8000 });
  ok(true, 'back online: tap Start again and it works');
  ok(authCalls === 0, 'no login (Supabase Auth) calls at all');
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await p.close();
  await b.close();
})();
