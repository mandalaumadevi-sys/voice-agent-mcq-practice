/* Student accounts + progress, against a mock of Supabase Auth and the game functions
   (same rules as database/schema.sql + database/accounts.sql, max 2 attempts here).
   Checks: create account, remembered login, answers saved for the logged-in student, attempts, block on attempt 3,
   log out, wrong password, duplicate NIAT number, change password, offline error. Never touches the live database.
   NODE_PATH=<node_modules with playwright> node tracking.js <outdir> */
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.argv[2] || require('os').tmpdir();
const PAGE = 'file://' + path.resolve(__dirname, '..', 'rooms', 'voice-agent', 'index.html');
const MOCK = 'https://mock.supabase.test', MAIL = '@students.escape-rooms.app';
const MAX = 2, db = { users: {}, tokens: {}, students: {}, runs: [], answers: [] };
let nid = 1;

/* ---- auth mock (GoTrue) ---- */
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function session(u) {
  const exp = Math.floor(Date.now() / 1000) + 3600, token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, email: u.email, exp, role: 'authenticated' })}.sig${nid++}`;
  db.tokens[token] = u.email;
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r' + nid++, user: userJson(u) };
}
const userJson = u => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, user_metadata: u.meta, app_metadata: { provider: 'email' }, created_at: new Date().toISOString() });
const who = req => { const t = (req.headers()['authorization'] || '').replace(/^Bearer /, ''); return db.users[db.tokens[t]] || null; };

/* ---- game functions: always the caller's own student row ---- */
const me = u => u && Object.keys(db.students).find(k => db.students[k].auth === u.id);
const best = (u, room) => { const e = db.runs.filter(r => r.user_id === u && r.room === room && r.status === 'escaped'); return { best_score: e.length ? Math.max(...e.map(r => r.score)) : null, best_time: e.length ? Math.min(...e.map(r => r.elapsed_sec)) : null, escapes: e.length }; };
const fns = {
  my_status: (a, u) => { const id = me(u); if (!id) throw 'No student account for this login'; if (id === 'TEST-01') return { user_id: id, name: 'Test Account', is_test: true, attempts_used: 0, max_attempts: 100000, attempts_left: 100000, runs: [] }; const used = db.runs.filter(r => r.user_id === id && r.room === a.p_room).length; return Object.assign({ user_id: id, name: db.students[id].name, email: db.students[id].email, attempts_used: used, max_attempts: MAX, attempts_left: Math.max(MAX - used, 0), runs: db.runs.filter(r => r.user_id === id && r.room === a.p_room) }, best(id, a.p_room)); },
  start_my_run: (a, u) => { const id = me(u); if (id === 'TEST-01') return { test: true, attempt_no: 1, max_attempts: 100000, attempts_left: 100000 }; const used = db.runs.filter(r => r.user_id === id && r.room === a.p_room).length; if (used >= MAX) return { blocked: true, attempts_used: used, max_attempts: MAX }; const r = { id: 'run' + nid++, user_id: id, room: a.p_room, attempt_no: used + 1, status: 'playing', score: 0, locks_opened: 0, total: a.p_total, locks_total: a.p_locks_total, elapsed_sec: 0 }; db.runs.push(r); return { run_id: r.id, attempt_no: r.attempt_no, max_attempts: MAX, attempts_left: MAX - r.attempt_no }; },
  log_answer: (a, u) => { const r = db.runs.find(x => x.id === a.p_run_id && x.user_id === me(u)); if (!r || r.status !== 'playing') return null; db.answers.push(Object.assign({ user_id: r.user_id }, a)); r.score = db.answers.filter(x => x.p_run_id === r.id && x.p_first_try && x.p_correct).length; r.current_lock = a.p_object_id; return null; },
  update_run: (a, u) => { const r = db.runs.find(x => x.id === a.p_run_id && x.user_id === me(u)); if (r && r.status === 'playing') { r.locks_opened = Math.max(r.locks_opened, a.p_locks_opened); r.elapsed_sec = Math.max(r.elapsed_sec, a.p_elapsed_sec); r.current_lock = a.p_current_lock || r.current_lock; } return null; },
  finish_run: (a, u) => { const r = db.runs.find(x => x.id === a.p_run_id && x.user_id === me(u)); if (!r || r.status !== 'playing') return null; r.status = 'escaped'; r.locks_opened = r.locks_total; r.elapsed_sec = Math.max(r.elapsed_sec, a.p_elapsed_sec); return Object.assign({ score: r.score, attempt_no: r.attempt_no, attempts_left: MAX - r.attempt_no }, best(r.user_id, r.room)); }
};
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

(async () => {
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { window.ESCAPE_DB = { url: 'https://mock.supabase.test', anonKey: 'test-anon' }; });
  let rpcCalls = 0, rpcNoUser = 0;
  await ctx.route(MOCK + '/auth/v1/**', async route => {
    const req = route.request(), u = new URL(req.url()), body = JSON.parse(req.postData() || '{}');
    if (req.headers()['apikey'] !== 'test-anon') return json(route, 401, { message: 'bad key' });
    if (u.pathname.endsWith('/signup')) {
      if (db.users[body.email]) return json(route, 422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
      const niat = body.data.niat, mail = body.data.email;
      if (Object.values(db.students).some(s => s.email === mail)) return json(route, 500, { code: 500, error_code: 'unexpected_failure', msg: 'Database error saving new user' });
      const usr = db.users[body.email] = { id: 'uid-' + nid++, email: body.email, password: body.password, meta: body.data };
      db.students[niat] = { name: body.data.name, email: mail, auth: usr.id };   // the on_student_signup trigger
      return json(route, 200, session(usr));
    }
    if (u.pathname.endsWith('/token')) {
      const usr = db.users[body.email];
      if (!usr || usr.password !== body.password) return json(route, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      return json(route, 200, session(usr));
    }
    if (u.pathname.endsWith('/user')) {
      const usr = who(req); if (!usr) return json(route, 401, { msg: 'invalid JWT' });
      if (req.method() === 'PUT') { if (body.password) usr.password = body.password; }
      return json(route, 200, userJson(usr));
    }
    if (u.pathname.endsWith('/logout')) return route.fulfill({ status: 204, body: '' });
    return json(route, 404, { msg: 'not mocked ' + u.pathname });
  });
  const rpcRoute = async route => {
    const req = route.request(), fn = req.url().split('/').pop(), args = JSON.parse(req.postData() || '{}');
    if (fn === 'create_student_account') {    // anonymous: the database creates an already-confirmed login
      const email = args.p_niat.toLowerCase() + MAIL, niat = args.p_niat.toUpperCase();
      if (db.users[email]) return json(route, 400, { message: 'An account with this NIAT number already exists. Log in instead.' });
      if (Object.values(db.students).some(x => x.email === args.p_email)) return json(route, 400, { message: 'Another account already uses this email.' });
      const usr = db.users[email] = { id: 'uid-' + nid++, email, password: args.p_password, meta: { niat } };
      db.students[niat] = { name: args.p_name.trim().replace(/\s+/g, ' '), email: args.p_email, auth: usr.id };
      return json(route, 200, null);
    }
    rpcCalls++;
    const usr = who(req); if (!usr) { rpcNoUser++; return json(route, 401, { message: 'permission denied for function ' + fn }); }
    try { json(route, 200, fns[fn](args, usr)); } catch (e) { json(route, 400, { message: String(e) }); }
  };
  await ctx.route(MOCK + '/rest/v1/rpc/*', rpcRoute);

  async function open() {
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(PAGE); await p.waitForTimeout(1500);
    return { p, errs };
  }
  const visible = (p, s) => p.isVisible(s);

  /* 1. first visit: welcome → create account */
  let { p, errs } = await open();
  ok(await visible(p, '.gstart .gbig'), 'first visit shows the welcome with "Create your account"');
  await p.screenshot({ path: `${OUT}/a-welcome.png` });
  await p.click('.gstart .gbig');
  ok(await visible(p, 'input[name="fullname"]') && await visible(p, 'input[name="pw2"]'), 'create account asks NIAT number, name, email, password, confirm');
  await p.fill('input[name="niat"]', 'niat24a1234'); await p.fill('input[name="fullname"]', '  Asha   Rao '); await p.fill('input[name="mail"]', 'asha@example.com');
  await p.fill('input[name="pw"]', 'secret123'); await p.fill('input[name="pw2"]', 'secret124');
  await p.click('#signGo');
  ok(/don’t match/.test(await p.textContent('#signErr')), 'mismatched passwords are caught: ' + await p.textContent('#signErr'));
  await p.fill('input[name="pw2"]', 'secret123');
  await p.click('.eyebtn'); ok(await p.getAttribute('input[name="pw"]', 'type') === 'text', 'the eye button shows the password');
  await p.screenshot({ path: `${OUT}/a-signup.png` });
  await p.click('#signGo'); await p.waitForSelector('#introOv.on', { timeout: 8000 });
  ok(db.students.NIAT24A1234 && db.students.NIAT24A1234.name === 'Asha Rao' && db.users['niat24a1234' + MAIL], 'account created: NIAT number in capitals, name cleaned, login ' + 'niat24a1234' + MAIL);
  ok((await p.textContent('#whoLine')).includes('Asha Rao') && (await p.textContent('#whoLine')).includes('NIAT24A1234'), 'intro shows the student: ' + (await p.textContent('#whoLine')).replace(/\s+/g, ' ').trim());
  ok((await p.textContent('#attLine')).includes('Attempt 1 of 2'), 'intro shows attempt 1 of 2');

  /* 2. play lock 1: one wrong, then right; answers are saved for this student */
  await p.click('#introGo'); await p.click('#reelSkip'); await p.click('#enter'); await p.waitForTimeout(800);
  ok(db.runs.length === 1 && db.runs[0].user_id === 'NIAT24A1234', 'entering the room starts run 1 for NIAT24A1234');
  await p.click('[data-obj="switch"]', { force: true }); await p.waitForTimeout(1200);
  await p.click('[data-obj="drawer"]', { force: true }); await p.waitForSelector('#panel.on');
  const q = await p.evaluate(() => ROOM.objects[0].q);
  const tapToks = list => p.evaluate(list => list.forEach(w => [...document.querySelectorAll('.tok')].find(b => b.textContent === w && !b.classList.contains('used')).click()), list);
  await tapToks(q[0].tok.filter(t => !q[0].ans.includes(t)).slice(0, q[0].ans.length)); await p.click('#pAct .btn:not(.ghost)');
  await p.click('#pAct .btn');
  await tapToks(q[0].ans); await p.click('#pAct .btn:not(.ghost)');
  await p.click('#pAct .btn');
  await tapToks(q[1].ans); await p.click('#pAct .btn:not(.ghost)'); await p.waitForSelector('.fb.good', { timeout: 5000 });
  await p.click('#pAct .btn'); await p.waitForSelector('.pickup'); await p.waitForTimeout(500);
  const a = db.answers;
  ok(a.length === 3 && a.every(x => x.user_id === 'NIAT24A1234') && a[0].p_correct === false && a[0].p_first_try && a[1].p_correct && !a[1].p_first_try && a[2].p_first_try, 'answers saved for the logged-in student with first-try flags');
  ok(db.runs[0].score === 1 && db.runs[0].current_lock === 'laptop', 'score 1, next lock = laptop');
  ok(errs.length === 0, 'no page errors in run 1 ' + errs.join(' | '));
  await p.close();

  /* 3. next visit on this device: no form, straight to the intro */
  db.runs[0].status = 'escaped'; db.runs[0].elapsed_sec = 300;
  ({ p, errs } = await open());
  ok(!(await visible(p, '#signOv.on')) && await visible(p, '#introOv.on'), 'remembered on this device: no login form, intro page first');
  ok((await p.textContent('#attLine')).includes('Attempt 2 of 2') && (await p.locator('.runchip.best').count()) === 1, 'second visit: attempt 2 of 2, best marked');

  /* 4. change password */
  await p.click('#pwBtn');
  await p.fill('#acctForm input[name="cur"]', 'wrongpass1'); await p.fill('#acctForm input[name="pw"]', 'newsecret9'); await p.fill('#acctForm input[name="pw2"]', 'newsecret9');
  await p.click('#acctGo'); await p.waitForTimeout(600);
  ok(/current password is wrong/.test(await p.textContent('#acctErr')), 'change password: wrong current password is caught');
  await p.fill('#acctForm input[name="cur"]', 'secret123'); await p.click('#acctGo'); await p.waitForSelector('#acctOk');
  ok(db.users['niat24a1234' + MAIL].password === 'newsecret9', 'change password: saved');
  await p.click('#acctOk');
  await p.click('#introSkip'); await p.waitForTimeout(800);   // straight from the intro page into the room
  ok(db.runs.length === 2, 'run 2 started');
  await p.close();

  /* 5. log out, wrong password, duplicate account, then log in → blocked (no attempts left) */
  ({ p, errs } = await open());
  ok(await visible(p, '#blockOv.on'), 'no attempts left: the blocked screen shows at once');
  await p.click('#blkOut'); await p.waitForSelector('.gstart .gbig');
  ok(await visible(p, '#signOv.on'), 'log out returns to the welcome');
  await p.click('.gstart [data-t="signup"]');
  await p.fill('input[name="niat"]', 'NIAT24A1234'); await p.fill('input[name="fullname"]', 'Someone Else'); await p.fill('input[name="mail"]', 'x@example.com');
  await p.fill('input[name="pw"]', 'password1'); await p.fill('input[name="pw2"]', 'password1'); await p.click('#signGo'); await p.waitForTimeout(800);
  ok(/already exists/.test(await p.textContent('#signErr')), 'same NIAT number twice: ' + await p.textContent('#signErr'));
  await p.fill('input[name="niat"]', 'NIAT24B0001'); await p.fill('input[name="mail"]', 'asha@example.com'); await p.click('#signGo'); await p.waitForTimeout(800);
  ok(/already uses this email/.test(await p.textContent('#signErr')), 'same email twice: ' + await p.textContent('#signErr'));
  await p.click('.gswitch [data-t="login"]');
  ok(!(await visible(p, 'input[name="fullname"]')), 'log in asks only NIAT number + password');
  await p.fill('input[name="niat"]', 'NIAT24A1234'); await p.fill('input[name="pw"]', 'secret123'); await p.click('#signGo'); await p.waitForTimeout(800);
  ok(/NIAT number or password is wrong/.test(await p.textContent('#signErr')), 'old password no longer works: ' + await p.textContent('#signErr'));
  await p.fill('input[name="pw"]', 'newsecret9'); await p.click('#signGo'); await p.waitForTimeout(1200);
  ok(await visible(p, '#blockOv.on'), 'third visit is blocked: ' + (await p.textContent('#blockBox')).replace(/\s+/g, ' ').trim());
  ok(db.runs.length === 2, 'no run 3 created');
  await p.screenshot({ path: `${OUT}/a-blocked.png` });
  ok(rpcNoUser === 0 && rpcCalls > 5, `every game call carried the student login (${rpcCalls} calls)`);
  await p.close();

  /* 6. test login: plays, nothing reaches the database */
  db.users['test-01' + MAIL] = { id: 'uid-test', email: 'test-01' + MAIL, password: 'test-pass-1', meta: { niat: 'TEST-01' } };
  db.students['TEST-01'] = { name: 'Test Account', auth: 'uid-test' };
  ({ p, errs } = await open());
  await p.click('#blkOut'); await p.waitForSelector('.gstart .gbig'); await p.click('.gstart [data-t="login"]');
  await p.fill('input[name="niat"]', 'TEST-01'); await p.fill('input[name="pw"]', 'test-pass-1'); await p.click('#signGo'); await p.waitForSelector('#introOv.on', { timeout: 8000 });
  ok(/TEST ACCOUNT.*nothing is saved/.test(await p.textContent('#attLine')), 'test login: intro says ' + (await p.textContent('#attLine')).trim());
  const nRuns = db.runs.length, nAns = db.answers.length;
  await p.click('#introGo'); await p.click('#reelSkip'); await p.click('#enter'); await p.waitForTimeout(800);
  await p.click('[data-obj="switch"]', { force: true }); await p.waitForTimeout(1200);
  await p.click('[data-obj="drawer"]', { force: true }); await p.waitForSelector('#panel.on');
  await tapToks(q[0].ans); await p.click('#pAct .btn:not(.ghost)'); await p.waitForTimeout(1500);
  ok(db.runs.length === nRuns && db.answers.length === nAns && (await p.textContent('.brand span')).includes('not saved'), 'test login: played, no run or answer saved');
  ok(errs.length === 0, 'test login: no page errors ' + errs.join(' | '));
  await p.close();

  /* 7. server down after login: clear message + Try again */
  await ctx.unroute(MOCK + '/rest/v1/rpc/*');
  await ctx.route(MOCK + '/rest/v1/rpc/*', r => r.abort());
  ({ p } = await open());
  ok(/Can’t reach the server/.test(await p.textContent('#signBox')) && await visible(p, '#gRetry'), 'offline: clear error with Try again');
  await b.close();
})();
