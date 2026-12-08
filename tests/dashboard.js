/* Opens the dashboard against a mock Supabase (auth + REST) filled with sample data for every practice
   (escape rooms, classroom quizzes, coding practice, module quiz, reading-material feedback), clicks through
   every page and takes screenshots.
   NODE_PATH=<node_modules with playwright> node dashboard.js <outdir> */
const { chromium } = require('playwright');
const path = require('path');
const OUT = process.argv[2] || '.';
const PAGE = 'file://' + path.resolve(__dirname, '..', 'dashboard', 'index.html');
const MOCK = 'https://mock.supabase.test';

/* ---------- sample data shaped like the tables in database/*.sql ---------- */
const now = Date.now(), iso = ms => new Date(now - ms).toISOString(), H = 3600e3, DAY = 864e5;
let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280, pick = a => a[Math.floor(rnd() * a.length)];
const first = ['Asha', 'Vikram', 'Meera', 'Rahul', 'Divya', 'Arjun', 'Sneha', 'Kiran', 'Pooja', 'Rohit', 'Anjali', 'Sai', 'Nikhil', 'Lavanya', 'Harsha', 'Keerthi', 'Manoj', 'Swathi', 'Varun', 'Priya'];
const last = ['Rao', 'Reddy', 'Kumar', 'Sharma', 'Naidu', 'Iyer', 'Patel', 'Varma'];
const students = Array.from({ length: 70 }, (_, i) => ({ user_id: `NIAT24A${1000 + i}`, roll_no: `NIAT24A${1000 + i}`, name: `${first[i % 20]} ${last[i % 8]}`, email: `student${i}@example.com`,
  university: pick(['NIAT Hyderabad', 'NIAT Bengaluru', 'NIAT Chennai']), section: pick(['A', 'B', 'C']), created_at: iso(rnd() * 28 * DAY + DAY), auth_id: i % 3 ? 'auth-' + i : null }));
students.push({ user_id: 'TEST-01', roll_no: 'TEST', name: 'Test Account', email: 'test@example.com', university: 'Staff', section: 'T', created_at: iso(30 * DAY) });
const test_accounts = [{ user_id: 'TEST-01' }];
const roomsQ = { 'voice-agent': 20, 'classroom-quiz-a': 6, 'classroom-quiz-b': 6, 'coding-agent-cli': 20 };
const runs = [], coding_runs = [], coding_steps = [], exam_runs = [], exam_answers = [], answers = [];
let id = 0;
students.forEach((s, i) => {
  const lazy = i % 9 === 0, away = i % 7 === 0;
  if (lazy) return;
  const base = away ? (9 + rnd() * 10) * DAY : rnd() * 12 * DAY;
  Object.entries(roomsQ).forEach(([room, total], ri) => {
    if (rnd() < 0.25 * ri) return;
    const n = 1 + Math.floor(rnd() * 3);
    for (let k = 0; k < n; k++) {
      const st = base + (n - k) * H * 5 + ri * H, done = rnd() < 0.75, score = Math.floor(total * (0.3 + rnd() * 0.7)), el = 300 + Math.floor(rnd() * 1200);
      const live = i < 4 && ri === 0 && k === n - 1;
      runs.push({ id: 'r' + (++id), user_id: s.user_id, room, attempt_no: k + 1, status: live ? 'playing' : done ? 'escaped' : 'playing', score: live ? 5 : score, total,
        locks_opened: live ? 4 : done ? 11 : 3, locks_total: room.startsWith('classroom') ? 6 : 11, current_lock: live ? 'mic' : null, elapsed_sec: live ? 420 : el,
        started_at: live ? iso(10 * 60e3) : iso(st), last_seen: live ? iso((i + 1) * 30e3) : iso(st - el * 1000), finished_at: done && !live ? iso(st - el * 1000) : null });
    }
  });
  if (rnd() < 0.6) {
    const n = 1 + Math.floor(rnd() * 2);
    for (let k = 0; k < n; k++) {
      const st = base + k * H, q = [0, 1, 2].map(() => Math.round(rnd() * 100)), fin = rnd() < 0.7, rid = 'c' + (++id);
      coding_runs.push({ id: rid, user_id: s.user_id, practice: 'voice-agent', attempt_no: k + 1, status: fin ? 'finished' : 'playing', score: q[0] + q[1] + q[2], total: 300, q1_score: q[0], q2_score: q[1], q3_score: q[2],
        steps_done: 7, hints_used: Math.floor(rnd() * 6), answer_lines: Math.floor(rnd() * 4), solutions_opened: 0, runs_total: 12, runs_failed: 3, current_question: fin ? null : 1, current_step: fin ? null : 2,
        elapsed_sec: 900 + Math.floor(rnd() * 1200), timed_out: rnd() < 0.15, time_limit_sec: 2100, started_at: iso(st), last_seen: iso(st - 1800e3), finished_at: fin ? iso(st - 1800e3) : null });
      [[0, 0, 'Record the voice'], [0, 1, 'Save the WAV'], [1, 0, 'Transcribe'], [1, 1, 'Send to the agent'], [2, 0, 'Speak the reply']].forEach(([qq, ss, title]) => {
        const max = qq === 2 ? 100 : 50; coding_steps.push({ run_id: rid, question: qq, step: ss, title, points: Math.round(max * rnd()), max_points: max, hints: Math.floor(rnd() * 3), answer_lines: rnd() < 0.2 ? 2 : 0 });
      });
    }
  }
  if (rnd() < 0.55) {
    const st = base + 2 * H, status = i === 5 ? 'playing' : i % 11 === 0 ? 'terminated' : 'finished', correct = 10 + Math.floor(rnd() * 20), score = correct * 12 + Math.floor(rnd() * 140), rid = 'e' + (++id);
    exam_runs.push({ id: rid, user_id: s.user_id, exam: 'module-quiz-langgraph-league', attempt_no: 1, status, phase: 'done', score, max_score: 500, correct, answered: 30, total_qs: 30, coding_score: 60, coding_steps: 7,
      rank: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'][Math.min(4, Math.floor(score / 100))], warnings: status === 'terminated' ? 4 : 0, started_at: status === 'playing' ? iso(5 * 60e3) : iso(st), last_seen: status === 'playing' ? iso(40e3) : iso(st - 2400e3), finished_at: status === 'playing' ? null : iso(st - 2400e3) });
    for (let q = 1; q <= 30; q++) exam_answers.push({ run_id: rid, user_id: s.user_id, exam: 'module-quiz-langgraph-league', question: q, position: q, kind: 'mcq', prompt: `Which LangGraph call ${q % 3 ? 'adds a node' : 'compiles the graph'} in sample question ${q}?`, correct: rnd() < (q % 5 === 0 ? 0.3 : 0.75), points: 10, response: 'B' });
  }
});
// test account plays too: must never count
students.push({ user_id: 'NIAT24A1234', roll_no: 'NIAT24A1234', name: 'Sample Account', email: 'sample@example.com', university: 'Staff', section: 'T', created_at: iso(20 * DAY) });
runs.push({ id: 'rs', user_id: 'NIAT24A1234', room: 'voice-agent', attempt_no: 1, status: 'escaped', score: 20, total: 20, locks_opened: 11, locks_total: 11, current_lock: null, elapsed_sec: 3000, started_at: iso(2 * H), last_seen: iso(H), finished_at: iso(H) });
runs.push({ id: 'rt', user_id: 'TEST-01', room: 'voice-agent', attempt_no: 1, status: 'escaped', score: 20, total: 20, locks_opened: 11, locks_total: 11, current_lock: null, elapsed_sec: 95, started_at: iso(H), last_seen: iso(H - 95e3), finished_at: iso(H - 95e3) });
const qlist = [['drawer', 2], ['laptop', 2], ['case', 2], ['mic', 2], ['deck', 2], ['enter', 1], ['speakers', 2], ['poster', 2], ['transcriber', 2], ['mixer', 2], ['door', 1]];
const question_stats = []; qlist.forEach(([o, n]) => { for (let i = 0; i < n; i++) { const ft = 20 + Math.floor(rnd() * 30), pct = 25 + Math.floor(rnd() * 70); question_stats.push({ room: 'voice-agent', object_id: o, question_idx: i, question: `What does the ${o} step of the voice agent do? (sample ${i + 1})`, first_tries: ft, first_try_correct: Math.round(ft * pct / 100), first_try_pct: pct, avg_tries_to_solve: (1 + rnd() * 1.5).toFixed(1) }); } });
runs.filter(r => r.room === 'voice-agent').slice(0, 30).forEach((r, k) => answers.push({ id: 5000 - k, run_id: r.id, user_id: r.user_id, room: 'voice-agent', object_id: qlist[k % 11][0], question_idx: 0, question: 'q', correct: k % 4 !== 0, first_try: k % 3 !== 0, try_no: k % 3 ? 1 : 2, created_at: iso(k * 20000) }));
const journey_feedback = Array.from({ length: 40 }, (_, k) => ({ id: 'f' + k, session: pick(['Introduction to LangGraph', 'Building Coding Agent Part 1', 'Building Coding Agent Part 2 · Roadmap', 'Building Coding Agent Part 3']), rating: pick([5, 5, 4, 4, 3, 2, 1]), feedback: k % 3 ? 'Clear examples, more practice please.' : null, reader_id: 'rd' + k, page: '/journey', created_at: iso(rnd() * 12 * DAY) }));
const room_settings = [{ room: 'voice-agent', max_attempts: 3 }, { room: 'classroom-quiz-a', max_attempts: 10 }, { room: 'classroom-quiz-b', max_attempts: 10 }, { room: 'coding-agent-cli', max_attempts: 10 }, { room: 'module-quiz-langgraph-league', max_attempts: 1 }];
// student_summary view (one row per student per room)
const student_summary = []; students.forEach(s => Object.keys(roomsQ).forEach(room => { const R = runs.filter(r => r.user_id === s.user_id && r.room === room); if (!R.length) return; const E = R.filter(r => r.status === 'escaped');
  student_summary.push({ user_id: s.user_id, roll_no: s.roll_no, name: s.name, room, attempts_used: R.length, escapes: E.length, best_score: E.length ? Math.max(...E.map(r => r.score)) : null, best_time: E.length ? Math.min(...E.map(r => r.elapsed_sec)) : null, total: R[0].total, last_seen: R.map(r => r.last_seen).sort().pop(), playing_now: false, is_test: s.user_id === 'TEST-01', batch: null, section: s.section, university: s.university }); }));
const TABLES = { students, test_accounts, runs, coding_runs, coding_steps, exam_runs, exam_answers, answers, question_stats, journey_feedback, room_settings, student_summary };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(m => { window.ESCAPE_DB = { url: m, anonKey: 'anon' }; }, MOCK);
  const errs = [], reqs = [];
  await ctx.route(MOCK + '/**', async route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname;
    const json = (d, s = 200) => route.fulfill({ status: s, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(d) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (p === '/auth/v1/token') {
      const body = JSON.parse(req.postData());
      if (body.password !== 'right') return json({ error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' }, 400);
      return json({ access_token: 'aaa.eyJzdWIiOiJ0ZWFjaGVyIiwiZXhwIjo5OTk5OTk5OTk5fQ.sig', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(now / 1000) + 3600, refresh_token: 'r', user: { id: 't1', email: 'teacher@x.com', aud: 'authenticated', role: 'authenticated' } });
    }
    if (p === '/rest/v1/rpc/is_dashboard_admin') return json(true);
    if (p.startsWith('/rest/v1/rpc/')) return json(null);
    const table = p.split('/').pop(); reqs.push(table);
    let rows = (TABLES[table] || []).slice();
    const sel = u.searchParams.get('select') || '';
    if (table === 'exam_runs' && sel.includes('students(')) rows = rows.map(r => Object.assign({}, r, { students: students.find(s => s.user_id === r.user_id) }));
    if (table === 'coding_steps' && sel.includes('coding_runs!inner')) rows = rows.map(r => { const cr = coding_runs.find(c => c.id === r.run_id); return Object.assign({}, r, { coding_runs: { practice: cr.practice, user_id: cr.user_id } }); });
    for (const [k, v] of u.searchParams) {
      if (['select', 'order', 'offset', 'limit'].includes(k)) continue;
      const [op, ...rest] = v.split('.'), val = rest.join('.'), get = r => k.includes('.') ? (r[k.split('.')[0]] || {})[k.split('.')[1]] : r[k];
      if (op === 'eq') rows = rows.filter(r => String(get(r)) === val);
      if (op === 'gte') rows = rows.filter(r => String(get(r)) >= val);
    }
    const off = +(u.searchParams.get('offset') || 0), lim = u.searchParams.get('limit');
    if (lim) rows = rows.slice(off, off + +lim);
    if ((req.headers()['accept'] || '').includes('vnd.pgrst.object')) return json(rows[0] || null);
    return json(rows);
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await p.goto(PAGE); await p.waitForSelector('#lf', { timeout: 15000 });
  await p.fill('#le', 'teacher@x.com'); await p.fill('#lp', 'wrong'); await p.click('#lgo'); await p.waitForTimeout(800);
  console.log('wrong password message:', await p.textContent('#lerr'));
  await p.fill('#lp', 'right'); await p.click('#lgo');
  await p.waitForSelector('#pgOverview .act', { timeout: 15000 }); await p.waitForTimeout(800);
  const tiles = async sel => (await p.$$eval(sel + ' .tile', t => t.map(x => x.querySelector('small').textContent + '=' + x.querySelector('b').textContent))).join(' | ');
  await p.screenshot({ path: `${OUT}/hq-overview.png`, fullPage: true });
  console.log('OVERVIEW actions:', await p.$$eval('.act b', b => b.map(x => x.textContent).join(' | ')));
  console.log('OVERVIEW tiles:', await tiles('#pgOverview'));
  console.log('help rows:', await p.$$eval('#ovHelp tbody tr', r => r.length), '· funnel rows:', await p.$$eval('.frow', r => r.length), '· test in help:', await p.$$eval('#ovHelp tbody tr', r => r.some(x => x.textContent.includes('TEST-01'))));
  for (const pg of ['live', 'students', 'time', 'practice', 'quizzes', 'feedback']) {
    await p.click(`#nav a[data-p="${pg}"]`); await p.waitForTimeout(pg === 'practice' ? 1500 : 700);
    await p.screenshot({ path: `${OUT}/hq-${pg}.png`, fullPage: true });
    const id = { live: '#pgLive', students: '#pgStudents', time: '#pgTime', practice: '#pgPractice', quizzes: '#pgQuizzes', feedback: '#pgFeedback' }[pg];
    console.log(pg.toUpperCase(), 'title:', await p.textContent('#pTitle'), '· tiles:', await tiles(id), '· rows:', await p.$$eval(id + ' tbody tr', r => r.length));
  }
  await p.click('#nav a[data-p="students"]'); await p.waitForTimeout(400);
  console.log('NIAT24A1234 counted anywhere:', await p.evaluate(() => document.body.innerText.includes('NIAT24A1234')));
  console.log('students test hidden:', !(await p.$$eval('#stBody tr', r => r.some(x => x.textContent.includes('TEST-01')))));
  await p.check('#stTests'); await p.waitForTimeout(200); console.log('students test shown:', await p.$$eval('#stBody tr.testrow', r => r.length)); await p.uncheck('#stTests');
  await p.selectOption('#stShow', 'help'); await p.waitForTimeout(200); console.log('need help filter rows:', await p.$$eval('#stBody tr', r => r.length)); await p.selectOption('#stShow', '');
  await p.fill('#stSearch', 'meera'); await p.waitForTimeout(200); console.log('search meera rows:', await p.$$eval('#stBody tr', r => r.length));
  await p.click('#pgStudents th[data-s="avgBest"]'); await p.waitForTimeout(200);
  console.log('sorted by avg best:', await p.$$eval('#stBody tr', r => r.slice(0, 4).map(x => x.children[8].textContent.trim()).join(' ')));
  await p.click('#stBody tr'); await p.waitForTimeout(900);
  console.log('record blocks:', await p.$$eval('.pblock', b => b.length), '· dtiles:', await p.$$eval('.dtiles div', d => d.map(x => x.textContent).join(' | ')));
  await p.click('.pblock tr[data-t="room"]'); await p.waitForTimeout(600);
  console.log('room attempt detail rows:', await p.$$eval('.pblock tr.det .qgrid div', d => d.length));
  const cod = await p.$('.pblock tr[data-t="coding"]'); if (cod) { await cod.click(); await p.waitForTimeout(600); console.log('coding attempt detail rows:', await p.$$eval('.pblock tr.det .qgrid div', d => d.length)); }
  await p.screenshot({ path: `${OUT}/hq-record.png` });
  await p.click('#dClose'); await p.fill('#stSearch', '');
  // practice detail views
  for (const h of ['practice/room/voice-agent', 'practice/room/classroom-quiz-a', 'practice/coding/voice-agent', 'practice/exam/module-quiz-langgraph-league']) {
    await p.evaluate(x => location.hash = x, h); await p.waitForTimeout(1500);
    const n = h.replace(/\W+/g, '-');
    await p.screenshot({ path: `${OUT}/hq-${n}.png`, fullPage: true });
    const sec = h.includes('/room/') ? '#pgRoom' : h.includes('/coding/') ? '#pgCoding' : '#pgExam';
    console.log(h, '· title:', await p.textContent('#pTitle'), '· tiles:', await tiles(sec), '· rows:', await p.$$eval(sec + ' tbody tr', r => r.length));
  }
  await p.evaluate(() => location.hash = 'quizzes'); await p.waitForTimeout(500);
  await p.click('#pgQuizzes tr[data-run]'); await p.waitForTimeout(800);
  console.log('quiz run drawer answers:', await p.$$eval('.mqans div', d => d.length));
  await p.click('#dClose');
  await p.click('#theme'); await p.evaluate(() => location.hash = 'overview'); await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/hq-overview-dark.png`, fullPage: true });
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/hq-phone.png`, fullPage: true });
  console.log('phone horizontal scroll:', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    await p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tablewrap,.drawer')).slice(0, 5).map(e => e.tagName + '.' + e.className + ' ' + Math.round(e.getBoundingClientRect().right))));
  console.log('errors', errs);
  await b.close();
})();
