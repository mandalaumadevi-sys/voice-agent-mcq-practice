/* Escape-room engine, shared by every room.
   A room page loads: questions.js, its scene.js (window.SCENE), its content.js (window.ROOM), then this file.
   Flow: intro -> dark room, find the switch -> objects in a chain (item -> lock -> questions -> item + clue) -> door key (+ keypad if ROOM.code is set) -> escaped. */
(function () {
  const R = window.ROOM, QR = window.QR;
  const $ = (s, r = document) => r.querySelector(s);
  const OBJ = Object.fromEntries(R.objects.map(o => [o.id, o]));
  const TOTAL = R.objects.reduce((n, o) => n + o.q.length, 0);
  const CIRCLED = ['', '①', '②', '③', '④', '⑤', '⑥'];
  const SAVE = 'escape-room:' + R.id;
  const PASS_PCT = R.passPct || 80;
  const MAX_ATTEMPTS = R.maxAttempts || 10;
  const LIMIT = R.timeLimit || 0;          // seconds per attempt (0 = no limit); when it runs out the attempt ends

  const S = {
    started: false, t0: 0, elapsed: 0, timer: null, light: false, escaped: false, sound: true,
    score: 0, tries: {}, missed: [], qLog: [], inv: [], sel: null, opened: new Set(),
    qi: {}, notes: [], used: {}, cur: null, idle: 0, busy: false, kpWrong: 0,
    ctx: null, qAct: 0, qNudged: false, fails: 0, pickAt: 0, pickHinted: false, hc: {}
  };

  /* ---------------- sound (synthesised, no files) ---------------- */
  const AU = (() => {
    let ctx;
    const get = () => ctx || (ctx = new (window.AudioContext || window.webkitAudioContext)());
    function tone(f, d, type = 'sine', v = .15, when = 0, slide) {
      if (!S.sound) return;
      try {
        const c = get(), t = c.currentTime + when, o = c.createOscillator(), g = c.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t);
        if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + d);
        g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d);
        o.connect(g).connect(c.destination); o.start(t); o.stop(t + d + .05);
      } catch (e) { }
    }
    function noise(d, v = .2, f = 1200) {
      if (!S.sound) return;
      try {
        const c = get(), b = c.createBuffer(1, Math.floor(c.sampleRate * d), c.sampleRate), a = b.getChannelData(0);
        for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / a.length);
        const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
        s.buffer = b; fl.frequency.value = f; g.gain.value = v;
        s.connect(fl).connect(g).connect(c.destination); s.start();
      } catch (e) { }
    }
    return {
      wake: () => { try { get().resume(); } catch (e) { } },
      click: () => noise(.04, .25, 2600),
      ok: () => { tone(660, .15, 'triangle', .18); tone(990, .28, 'triangle', .15, .1); },
      bad: () => tone(150, .32, 'sawtooth', .1, 0, 80),
      unlock: () => { noise(.09, .35, 3200); [523, 659, 784, 1046].forEach((f, i) => tone(f, .4, 'triangle', .12, .1 + i * .08)); },
      pick: () => [880, 1320, 1760].forEach((f, i) => tone(f, .2, 'sine', .09, i * .06)),
      locked: () => { noise(.12, .4, 500); tone(85, .14, 'square', .07); },
      heart: () => { tone(58, .16, 'sine', .4); tone(52, .2, 'sine', .32, .2); },
      door: () => { noise(1.4, .22, 380); [262, 330, 392, 523, 659].forEach((f, i) => tone(f, 1.8, 'sine', .09, .4 + i * .12)); },
      sw: () => { noise(.03, .6, 4500); tone(2200, .03, 'square', .05); },
      beep: () => tone(1250, .06, 'square', .05),
      whoosh: () => noise(.35, .18, 900),
      snap: () => { noise(.05, .6, 3500); tone(1800, .05, 'square', .05, .05); },
      plug: () => { noise(.05, .5, 3000); tone(120, .6, 'sawtooth', .04, .1); [392, 523, 659, 784].forEach((f, i) => tone(f, .25, 'sine', .08, .5 + i * .18)); },
      key: () => { noise(.04, .5, 5000); noise(.04, .5, 4000); setTimeout(() => { noise(.06, .6, 2500); tone(900, .05, 'square', .05); }, 600); setTimeout(() => noise(.25, .3, 700), 1100); },
      tape: () => { noise(.08, .5, 1500); setTimeout(() => { noise(.1, .6, 900); tone(80, .1, 'square', .1); }, 400); setTimeout(() => [0, 1, 2, 3].forEach(i => tone(440, .08, 'square', .03, i * .25)), 900); },
      chip: () => { for (let i = 0; i < 18; i++) tone(1400 + Math.random() * 900, .05, 'square', .035, i * .07, 2400); },
      screw: () => [0, 1, 2, 3].forEach(i => { tone(2200, .25, 'sawtooth', .02, i * .5, 2600); setTimeout(() => noise(.05, .4, 3500), i * 500 + 300); }),
      card: () => { noise(.3, .25, 2500); [660, 880, 1320].forEach((f, i) => tone(f, .14, 'square', .04, .5 + i * .12)); },
      paper: () => { for (let i = 0; i < 6; i++) setTimeout(() => noise(.06, .25, 5000), i * 90); tone(300, .5, 'triangle', .05, .7, 600); },
      buzz: () => tone(110, .4, 'square', .07)
    };
  })();

  /* ---------------- build the page ---------------- */
  const IC = {
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    notes: '<path d="M5 3h11l3 3v15H5z"/><path d="M9 9h6M9 13h6M9 17h4"/>',
    hint: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
    sound: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
    mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>',
    full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    unfull: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>',
    key: '<circle cx="7.5" cy="12" r="4"/><path d="M11.5 12H21M17 12v3M20 12v2"/>',
    box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l5 3.5-5 3.5z"/>',
    door: '<path d="M5 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17"/><path d="M3 21h18M13 12h.01"/>',
    reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'
  };
  const fmt0 = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const svg = (p, extra = '') => `<svg viewBox="0 0 24 24" ${extra}>${p}</svg>`;

  document.body.insertAdjacentHTML('beforeend', `
<div id="app">
  <header id="hud">
    <div class="brand"><b>${QR.esc(R.title.toUpperCase())}</b><span>Escape Room · ${QR.esc(R.session)}</span></div>
    <div class="stats">
      <div class="stat time"><small>${LIMIT ? 'TIME LEFT' : 'TIME'}</small><b id="time">${LIMIT ? fmt0(LIMIT) : '00:00'}</b></div>
      <div class="stat"><small>LOCKS</small><b id="locks">0/${R.objects.length}</b></div>
      <div class="stat att"><small>ATTEMPT</small><b id="attStat">1/${MAX_ATTEMPTS}</b></div>
    </div>
    <div class="tools">
      <button id="howBtn" title="How to play">${svg(IC.play)}<span>How to play</span></button>
      <button id="notesBtn" title="Notes">${svg(IC.notes)}<span>Notes</span><i class="count" id="noteCount" hidden>0</i></button>
      <button id="hintBtn" title="Hint">${svg(IC.hint)}<span>Hint</span></button>
      <button id="soundBtn" title="Sound">${svg(IC.sound)}</button>
      <button id="fullBtn" class="fullbtn" title="Full screen">${svg(IC.full)}</button>
    </div>
  </header>
  <main id="stage">
    <div id="scene">${window.SCENE}</div>
    <div id="dim"></div>
    <div id="dark"></div>
    <div id="glowmark"></div>
    <div id="say"></div>
    <aside id="panel">
      <div class="ph">
        <div class="lockico">${svg(IC.lock)}</div>
        <div><div class="goal" id="pGoal"></div><h3 id="pTitle"></h3></div>
        <div class="tumblers" id="pTum"></div>
        <button class="back phint" id="pHint">💡 Hint</button><button class="back" id="pBack">Step back</button>
      </div>
      <div class="pq" id="pQ"></div>
      <div class="area" id="pArea"></div>
      <div class="pfoot"><div class="coach" id="pCoach"></div><div class="fb" id="pFb"></div><div class="acts" id="pAct"></div></div>
    </aside>
  </main>
  <footer id="inv"><span class="lbl">INVENTORY</span><div id="slots"></div><div id="selName"></div></footer>
</div>

<div class="ov on" id="signOv"><div class="signbox pop" id="signBox"></div></div>

<div class="ov" id="blockOv"><div class="blockbox pop" id="blockBox"></div></div>

<div class="ov" id="introOv"><div class="introbox pop">
  <span class="tag">ESCAPE ROOM · ${QR.esc(R.session.toUpperCase())}</span>
  <h1>${QR.esc(R.title)}</h1>
  <div class="story" id="story">${(R.story || []).map(l => `<span>${QR.esc(l)}</span>`).join('')}</div>
  <div class="me"><div class="wholine" id="whoLine"></div><div class="attline" id="attLine"></div><div id="runsLine"></div></div>
  <div class="rules2">
    ${LIMIT ? `<div class="rc"><i>⏱</i><b>${Math.round(LIMIT / 60)} min</b><span>per attempt</span></div>` : ''}
    <div class="rc"><i>🎯</i><b>${PASS_PCT}% to pass</b><span>${Math.ceil(TOTAL * PASS_PCT / 100)} of ${TOTAL} right on the 1st try</span></div>
    <div class="rc"><i>🔁</i><b>${MAX_ATTEMPTS} attempts</b><span>play again anytime</span></div>
    <div class="rc"><i>★</i><b>Best one counts</b><span>your top score is kept</span></div>
  </div>
  <button class="linkbtn fullbtn" id="introFull">⛶ Play in full screen</button>
  <div class="introacts"><button class="btn ghost" id="introSkip">Enter the room</button><button class="btn" id="introGo">▶ How to play</button></div>
</div></div>

<div class="ov reel" id="howOv"><div class="reelbox pop">
  <video id="howVid" muted playsinline preload="auto"></video>
  <div class="reelshade"></div>
  <div class="reelbars" id="vidBar"></div>
  <div class="reeltop"><button class="reelskip" id="reelSkip">Skip ▸</button></div>
  <div class="reeltap l" id="tapL"></div><div class="reeltap r" id="tapR"></div>
  <div class="reelcap"><div class="reelstep" id="reelStep"></div><div class="reeltext" id="vidCap"></div></div>
  <div class="reelhint" id="reelHint">tap ▸ next · hold to pause</div>
  <div class="reelpause" id="reelPause">❚❚</div>
  <button class="reelplay" id="reelPlay"><span>▶</span>Tap to play</button>
  <div class="reelend" id="reelEnd">
    <span class="tag">ESCAPE ROOM · ${QR.esc(R.session.toUpperCase())}</span>
    <h2>${QR.esc(R.title)}</h2>
    <p class="tagline">${QR.esc(R.tagline || '')}</p>
    <div class="vidnote" id="vidNote"></div>
    <div class="introacts"><span class="howerr" id="howErr"></span><button class="btn ghost" id="howAgain">↺ Watch again</button><button class="btn" id="enter">Enter the room</button></div>
  </div>
</div></div>

<div class="ov" id="noteOv"><div class="note pop" id="note"></div></div>
<div class="ov" id="journalOv"><div class="journal pop" id="journal"></div></div>
<div class="ov" id="kpOv"><div class="kp pop">
  <h3>EXIT CODE</h3>
  <div class="kpd" id="kpd"><span></span><span></span><span></span><span></span></div>
  <div class="kpk" id="kpk"></div>
  <div class="kpmsg" id="kpmsg">Your notes hold one digit per wall.</div>
  <button class="close" id="kpClose">Step back</button>
</div></div>
<div class="ov" id="acctOv"><form class="signbox pop" id="acctForm" novalidate></form></div>
<div class="ov" id="resetOv"><div class="blockbox pop" id="resetBox"></div></div>
<div class="ov" id="result"></div>
<div class="ov" id="fbOv"><div class="fbbox pop" id="fbBox"></div></div>
<div id="flash"></div>
<canvas id="fx"></canvas>`);

  const sceneSvg = $('#scene svg');
  const node = id => sceneSvg.querySelector(`[data-obj="${id}"]`);

  /* ---------------- helpers ---------------- */
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1);
  const fmt = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  let sayT;
  function say(t) { const b = $('#say'); b.innerHTML = QR.inline(t); b.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => b.classList.remove('on'), Math.min(10000, 4200 + String(t).length * 40)); }
  function nope(el) { if (!el) return; el.classList.remove('nope'); void el.getBBox?.(); el.getBoundingClientRect(); el.classList.add('nope'); setTimeout(() => el.classList.remove('nope'), 500); }
  function load() { try { return JSON.parse(localStorage.getItem(SAVE)) || {}; } catch (e) { return {}; } }
  function save(v) { try { localStorage.setItem(SAVE, JSON.stringify(v)); } catch (e) { } }
  const zoneOf = id => R.zones.findIndex(z => z.objs.includes(id));

  const histKey = () => 'escape-history:' + R.id + (!TRACK.on && S.student && S.student.user_id ? ':' + S.student.user_id.toLowerCase() : '');
  const localRuns = () => { try { return JSON.parse(localStorage.getItem(histKey())) || []; } catch (e) { return []; } };
  const saveLocalRuns = h => { try { localStorage.setItem(histKey(), JSON.stringify(h.slice(-50))); } catch (e) { } };
  /* best attempt = highest first-try score among escaped runs; a faster time wins a tie */
  const done_ = r => r.status === 'escaped' || r.status === 'timeout';
  const bestRun = runs => (runs || []).filter(done_).sort((a, b) => b.score - a.score || a.elapsed_sec - b.elapsed_sec)[0] || null;
  function localStatus() {
    const runs = localRuns(), esc = runs.filter(done_), b = bestRun(runs);
    return {
      attempts_used: runs.length,
      max_attempts: MAX_ATTEMPTS,
      attempts_left: Math.max(0, MAX_ATTEMPTS - runs.length),
      runs,
      escapes: esc.length,
      best_score: b ? b.score : 0,
      best_time: b ? b.elapsed_sec : 0
    };
  }
  function updateLocalRun(status) {
    if (TRACK.on && !(S.att && S.att.is_test)) return;
    if (S.localRunIdx == null) return;
    const h = localRuns();
    if (!h[S.localRunIdx]) return;
    h[S.localRunIdx] = Object.assign({}, h[S.localRunIdx], {
      status: status || h[S.localRunIdx].status,
      score: S.score,
      elapsed_sec: S.elapsed,
      locks_opened: S.opened.size
    });
    saveLocalRuns(h);
  }
  function runsStrip(runs, current, compact) {
    if (!runs || !runs.length) return '';
    const last = runs.slice(-10), best = bestRun(runs);
    const bpct = best && best.total ? Math.round((best.score / best.total) * 100) : 0;
    return `<div class="runs"><b>Previous attempts</b>${best && !compact ? `<div class="bestline">★ Best: <b>${best.score}/${best.total} (${bpct}%)</b> · <b class="${bpct >= PASS_PCT ? 'pass' : 'fail'}">${bpct >= PASS_PCT ? 'PASSED' : 'NOT PASSED'}</b> in <b>${fmt(best.elapsed_sec)}</b> · attempt #${best.attempt_no}</div>` : ''}<div class="runchips">${last.map(r => {
      const esc_ = done_(r), isBest = best && r.attempt_no === best.attempt_no;
      const pct = r.total ? Math.round((r.score / r.total) * 100) : 0;
      const pass_ = esc_ && pct >= PASS_PCT;
      return `<div class="runchip ${esc_ ? (pass_ ? 'esc pass' : 'esc fail') : 'left'} ${r.attempt_no === current ? 'now' : ''} ${isBest ? 'best' : ''}" title="${isBest ? 'Your best attempt' : esc_ ? `${pct}% · ${pass_ ? 'Passed' : 'Not passed'}${r.status === 'timeout' ? ' · time ran out' : ''}` : 'Not finished'}">${isBest ? '<em>★ BEST</em>' : ''}
        <i>#${r.attempt_no}</i><span>${esc_ ? `${pct}%` : `${r.locks_opened}/${r.locks_total} 🔒`}</span><small>${esc_ ? `${r.status === 'timeout' ? '⏱ ' : ''}${r.score}/${r.total} · ${pass_ ? 'PASS' : 'FAIL'}` : 'not finished'}</small></div>`;
    }).join('')}</div></div>`;
  }

  function hud() {
    $('#locks').textContent = `${S.opened.size}/${R.objects.length}`;
    $('#noteCount').hidden = !S.notes.length; $('#noteCount').textContent = S.notes.length;
    const a = S.att;
    if (a) {
      $('#attStat').textContent = a.is_test ? 'TEST' : `${a.attempt_no || (a.attempts_used + 1)}/${a.max_attempts || MAX_ATTEMPTS}`;
    } else if (S.student) {
      const ls = localStatus();
      $('#attStat').textContent = `${S.started ? ls.attempts_used : Math.min(MAX_ATTEMPTS, ls.attempts_used + 1)}/${MAX_ATTEMPTS}`;
    }
  }

  /* ---------------- intro ---------------- */
  /* ---------------- sign in: student account (NIAT number + password), remembered on this device ---------------- */
  const signBox = $('#signBox');
  const signHead = `<span class="tag">ESCAPE ROOM · ${QR.esc(R.session.toUpperCase())}</span><h1>${QR.esc(R.title)}</h1>`;
  const eyeBtn = '<button type="button" class="eyebtn" aria-label="Show password">👁</button>';
  const pwField = (name, label, ph, cls = '') => `<label class="${cls}">${label}<span class="pw"><input name="${name}" type="password" maxlength="72" placeholder="${ph}">${eyeBtn}</span></label>`;
  function eyes(box) {
    box.addEventListener('click', e => {
      const b = e.target.closest('.eyebtn'); if (!b) return;
      const i = b.previousElementSibling, show = i.type === 'password';
      i.type = show ? 'text' : 'password'; b.classList.toggle('on', show); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); i.focus();
    });
  }
  eyes(signBox); eyes($('#acctForm'));
  // the opening pop plays once; otherwise it replays after every error shake
  [signBox, $('#acctForm')].forEach(b => b.addEventListener('animationend', e => { if (e.animationName === 'pop') b.classList.remove('pop'); }));

  /* practice mode (when no remote database is configured): tracks up to 10 attempts per User ID in localStorage */
  const PRAC_SES = 'escape-practice:' + R.id;
  function enterPractice(st) {
    S.student = st; S.att = null;
    try { sessionStorage.setItem(PRAC_SES, JSON.stringify(st)); } catch (e) { }
    const ls = localStatus();
    if (ls.attempts_left <= 0) return showBlocked(ls);
    $('#signOv').classList.remove('on'); intro();
  }
  function practiceForm() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(PRAC_SES) || 'null');
      if (saved && saved.user_id && saved.roll_no && saved.name) return enterPractice(saved);
    } catch (e) { }
    signBox.innerHTML = signHead + `<p class="signsub">Enter your details to begin (${MAX_ATTEMPTS} attempts allowed).</p>
      <form id="signForm" autocomplete="on">
        <label>User ID<input id="fUser" required maxlength="60"></label>
        <label>Roll number<input id="fRoll" required maxlength="40"></label>
        <label>Name<input id="fName" required maxlength="80" autocomplete="name"></label>
        <div class="signerr" id="signErr"></div>
        <button class="btn" id="signGo" type="submit">Continue</button>
      </form>`;
    $('#signForm').onsubmit = e => {
      e.preventDefault();
      const st = { user_id: $('#fUser').value.trim(), roll_no: $('#fRoll').value.trim(), name: $('#fName').value.trim() };
      if (!st.user_id || !st.roll_no || !st.name) { $('#signErr').textContent = 'Fill in all three.'; return; }
      enterPractice(st);
    };
  }

  /* welcome → Create account (4 details) or Log in (NIAT number + password) */
  function gate(msg) {
    signBox.innerHTML = signHead + `
      <div class="gstart">
        <p class="signsub">${QR.esc(R.tagline || 'Create your account to start.')}</p>
        <button type="button" class="btn gbig" data-t="signup">▶ Create your account</button>
        <p class="galt">Already have an account? <button type="button" class="linkbtn" data-t="login">Log in</button></p>
      </div>
      <form id="signForm" class="gpane" novalidate hidden>
        <h2 class="gh"></h2>
        <label class="half">NIAT number<input name="niat" autocomplete="username" spellcheck="false" maxlength="30" placeholder="Your NIAT ID"></label>
        <label class="su half">Full name<input name="fullname" autocomplete="name" maxlength="60" placeholder="As on your NIAT ID"></label>
        <label class="su">Email<input name="mail" type="email" autocomplete="email" maxlength="120" placeholder="For password resets"></label>
        ${pwField('pw', 'Password', '8+ characters: A-Z, a-z, 0-9, symbol', 'half')}
        ${pwField('pw2', 'Confirm password', 'Type it again', 'su half')}
        <div class="signerr" id="signErr" role="alert"></div>
        <button class="btn" id="signGo" type="submit"></button>
        <p class="galt gswitch"></p>
        <p class="gnote li"><button type="button" class="linkbtn" id="forgotBtn">Forgot your password?</button></p>
      </form>`;
    const f = $('#signForm');
    let tab = '';
    const setTab = t => {
      tab = t; signBox.dataset.tab = t;
      $('.gstart', signBox).hidden = !!t; f.hidden = !t;
      $('.gh', f).textContent = t === 'signup' ? 'Create your account' : 'Welcome back';
      $('.gswitch', f).innerHTML = t === 'signup' ? 'Already have an account? <button type="button" class="linkbtn" data-t="login">Log in</button>' : 'New here? <button type="button" class="linkbtn" data-t="signup">Create an account</button>';
      $('#signGo').textContent = t === 'signup' ? 'Create account →' : 'Log in →';
      f.pw.autocomplete = t === 'signup' ? 'new-password' : 'current-password';
      $('#signErr').textContent = '';
    };
    const validate = window.CHECK
      ? CHECK.wire(f, () => tab === 'signup' ? { niat: 'niat', fullname: 'name', mail: 'email', pw: 'newpw', pw2: 'confirm' } : tab === 'login' ? { niat: 'niat', pw: 'pw' } : {}, { fields: ['niat', 'fullname', 'mail', 'pw', 'pw2'] })
      : null;
    signBox.onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; setTab(b.dataset.t); if (validate) validate.reset(); f.niat.focus(); };
    setTab(msg ? 'login' : '');
    if (msg) $('#signErr').textContent = msg;
    f.onsubmit = async e => {
      e.preventDefault();
      const niat = f.niat.value.trim(), name = f.fullname.value.trim().replace(/\s+/g, ' '), mail = f.mail.value.trim().toLowerCase(), pw = f.pw.value;
      const err = m => { $('#signErr').textContent = m; nope(signBox); };
      $('#signErr').textContent = '';
      if (validate) { if (!(await validate())) return nope(signBox); }
      else {
        if (!/^[A-Za-z0-9_-]{3,30}$/.test(niat)) return err('Enter your NIAT number (letters and digits only).');
        if (tab === 'signup' && name.length < 2) return err('Enter your full name.');
        if (tab === 'signup' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return err('Enter your email. We use it only to help you reset your password.');
        if (pw.length < 8) return err('Passwords are at least 8 characters.');
        if (tab === 'signup' && pw !== f.pw2.value) return err('The two passwords don’t match.');
      }
      const go = $('#signGo'); go.disabled = true; go.textContent = tab === 'signup' ? 'Creating your account…' : 'Logging in…';
      try {
        if (tab === 'signup') await TRACK.signUp(niat, name, mail, pw); else await TRACK.signIn(niat, pw);
      } catch (er) { go.disabled = false; setTab(tab); return err(er.message); }
      go.textContent = 'Loading your attempts…';
      afterLogin();
    };
    $('#forgotBtn').onclick = () => forgotPassword();
  }

  /* forgot password: verify NIAT + email, set new password */
  function forgotPassword(msg = '') {
    signBox.dataset.tab = '';
    signBox.innerHTML = signHead + `
      <form id="resetForm" class="gpane" novalidate>
        <h2 class="gh">Reset your password</h2>
        <p class="signsub">Verify your NIAT ID and email to set a new password.</p>
        <label>NIAT ID<input name="niat" autocapitalize="characters" spellcheck="false" maxlength="16" placeholder="e.g. NIAT24A1234"></label>
        <label>Email<input name="mail" type="email" maxlength="120" placeholder="The email you registered with"></label>
        ${pwField('pw', 'New password', 'Create a new password', '')}
        <div class="signerr" id="signErr" role="alert">${QR.esc(msg)}</div>
        <button class="btn" type="submit">Reset password</button>
        <p class="galt"><button type="button" class="linkbtn" id="backLogin">Back to login</button></p>
      </form>`;
    const f = $('#resetForm');
    f.niat.focus();
    const validate = window.CHECK ? CHECK.wire(f, { niat: 'niat', mail: 'email', pw: 'newpw' }) : null;
    f.onsubmit = async e => {
      e.preventDefault();
      $('#signErr').textContent = '';
      if (validate && !(await validate())) return nope(signBox);
      const go = f.querySelector('button[type="submit"]');
      go.disabled = true; go.textContent = 'Resetting…';
      try {
        await TRACK.resetPassword(f.niat.value.trim().toUpperCase(), f.mail.value.trim().toLowerCase(), f.pw.value);
        gate('Password reset! Log in with your new password.');
      } catch (er) { forgotPassword(er.message); nope(signBox); }
    };
    $('#backLogin').onclick = () => gate();
  }

  /* logged in: load attempts (and the student's name) from the database */
  async function afterLogin() {
    try {
      const a = await TRACK.check(R.id);
      S.student = { user_id: a.user_id, roll_no: a.user_id, name: a.name, email: a.email }; S.att = a;
      if (a.attempts_left <= 0) return showBlocked(a);
      $('#signOv').classList.remove('on'); intro();
    } catch (er) {
      if (/no student account/i.test(er.message)) { await TRACK.signOut(); return gate('This login is not a student account. Log in with your NIAT number.'); }
      signBox.innerHTML = signHead + `<p class="signsub">Can’t reach the server. Check your internet.</p>
        <div class="introacts"><button class="btn" id="gRetry">Try again</button><button class="btn ghost" id="gOut">Log out</button></div>`;
      $('#gRetry').onclick = () => { signBox.innerHTML = signHead + '<p class="signsub">Loading your attempts…</p>'; afterLogin(); };
      $('#gOut').onclick = switchStudent;
    }
  }

  if (!TRACK.on) practiceForm();
  else if (!TRACK.ready) signBox.innerHTML = signHead + '<p class="signsub">Couldn’t load the sign-in. Check your internet and reload the page.</p>';
  else TRACK.session().then(ses => {
    if (!ses) return gate();
    signBox.innerHTML = signHead + '<p class="signsub">Welcome back… loading your attempts</p>';   // logged in before on this device: no form again
    afterLogin();
  });

  function switchStudent() {
    $('#introOv').classList.remove('on'); $('#howOv').classList.remove('on'); vid.pause(); $('#blockOv').classList.remove('on'); $('#signOv').classList.add('on');
    try { sessionStorage.removeItem(PRAC_SES); } catch (e) { }
    if (!TRACK.on) return practiceForm();
    signBox.innerHTML = signHead + '<p class="signsub">Logging out…</p>';
    TRACK.signOut().finally(() => gate());
  }

  /* change password: current password, then the new one twice */
  function changePassword() {
    const f = $('#acctForm');
    f.innerHTML = `<h2 class="gh">Change password</h2>
      ${pwField('cur', 'Current password', '')}
      ${pwField('pw', 'New password', 'At least 8 characters')}
      ${pwField('pw2', 'Confirm new password', 'Type it again')}
      <div class="signerr" id="acctErr" role="alert"></div>
      <div class="introacts"><button type="button" class="btn ghost" id="acctCancel">Cancel</button><button class="btn" id="acctGo" type="submit">Save password</button></div>`;
    $('#acctOv').classList.add('on'); f.cur.focus();
    $('#acctCancel').onclick = () => $('#acctOv').classList.remove('on');
    f.onsubmit = async e => {
      e.preventDefault();
      const err = m => { $('#acctErr').textContent = m; nope(f); };
      if (f.pw.value.length < 8) return err('The new password needs at least 8 characters.');
      if (f.pw.value !== f.pw2.value) return err('The new passwords don’t match.');
      $('#acctGo').disabled = true; $('#acctGo').textContent = 'Saving…';
      try { await TRACK.changePassword(f.cur.value, f.pw.value); }
      catch (er) { $('#acctGo').disabled = false; $('#acctGo').textContent = 'Save password'; return err(er.message); }
      f.innerHTML = '<h2 class="gh">Password changed ✓</h2><p class="signsub">Use the new password next time you log in.</p><div class="introacts"><button type="button" class="btn" id="acctOk">Done</button></div>';
      $('#acctOk').onclick = () => $('#acctOv').classList.remove('on');
    };
  }
  function showBlocked(a) {
    ['signOv', 'introOv', 'howOv', 'resetOv'].forEach(id => $('#' + id).classList.remove('on'));
    const maxA = a.max_attempts || MAX_ATTEMPTS;
    const bestPct = a.best_score != null ? Math.round((a.best_score / TOTAL) * 100) : 0;
    $('#blockBox').innerHTML = `<div class="lockbig">${svg(IC.lock)}</div>
      <h2>No attempts left</h2>
      <p>${QR.esc(S.student.name)}, you have used all <b>${maxA}</b> attempts for ${QR.esc(R.title)}.</p>
      ${a.escapes ? `<p class="bestrow">Your best: <b>${a.best_score}/${TOTAL} (${bestPct}%)</b> · <b>${fmt(a.best_time)}</b> · <b class="${bestPct >= PASS_PCT ? 'pass' : 'fail'}">${bestPct >= PASS_PCT ? 'PASSED' : 'NOT PASSED'}</b></p>` : ''}
      <p class="muted">Ask your instructor if you need more attempts.</p>
      <p><button class="linkbtn" id="blkOut">${TRACK.on ? 'Not you? Log out' : 'Switch student'}</button></p>`;
    if ($('#blkOut')) $('#blkOut').onclick = switchStudent;
    $('#blockOv').classList.add('on');
  }
  function intro() {
    const a = S.att, ls = !TRACK.on ? localStatus() : null;
    const runs = a && !a.is_test ? a.runs : localRuns();   // test logins keep their runs on this device only
    const used = a ? a.attempts_used : (ls ? ls.attempts_used : 0);
    const maxA = a ? (a.max_attempts || MAX_ATTEMPTS) : MAX_ATTEMPTS;
    const left = a ? a.attempts_left : (ls ? ls.attempts_left : MAX_ATTEMPTS);
    $('#whoLine').innerHTML = `<b>${QR.esc(S.student.name)}</b> · ${QR.esc(S.student.roll_no)}` + (TRACK.on
      ? ` <button class="linkbtn" id="pwBtn">Change password</button> <button class="linkbtn" id="switchBtn">Log out</button>`
      : ` <button class="linkbtn" id="switchBtn">Not you?</button>`);
    $('#switchBtn').onclick = switchStudent;
    if ($('#pwBtn')) $('#pwBtn').onclick = changePassword;
    $('#attLine').innerHTML = a && a.is_test
      ? '<span class="testtag">TEST ACCOUNT</span> nothing is saved · no attempt limit'
      : `Attempt <b>${used + 1}</b> of ${maxA} · <b>${left}</b> ${left === 1 ? 'attempt' : 'attempts'} left`;
    $('#runsLine').innerHTML = runsStrip(runs, null, false);
    hud();
    $('#introOv').classList.add('on');
    document.querySelectorAll('#story span').forEach((l, i) => { l.classList.remove('on'); setTimeout(() => l.classList.add('on'), 300 + i * 900); });
  }

  /* ---------------- how to play: a reel (story bars, one big caption per step, tap / hold) ---------------- */
  const HT = R.howto, vid = $('#howVid');
  let stepNow = -1, ended = false;
  /* caption words spring in one by one; *words like this* are highlighted (can span several words) */
  const words = txt => { let hi = false; return QR.esc(txt).split(' ').map((w, i) => {
    const open = w.startsWith('*'), close = w.endsWith('*'); w = w.replace(/^\*|\*$/g, '');
    if (open) hi = true; const em = hi; if (close) hi = false;
    return `<span class="w" style="--i:${i}">${em ? `<em>${w}</em>` : w}</span>`;
  }).join(' '); };
  function showStep(k) {
    if (k === stepNow) return; stepNow = k;
    const st = HT.steps[k];
    $('#reelStep').innerHTML = `<span>${st.icon || ''}</span>${QR.esc(st.title)}<small>${k + 1}/${HT.steps.length}</small>`;
    $('#vidCap').innerHTML = words(st.cap);
    ['#reelStep', '#vidCap'].forEach(id => { const e = $(id); e.classList.remove('in'); void e.offsetWidth; e.classList.add('in'); });
  }
  function bars() {
    const t = vid.currentTime; let k = 0;
    HT.steps.forEach((st, i) => { if (t >= st.t) k = i; });
    [...$('#vidBar').children].forEach((b, i) => {
      const a = HT.steps[i].t, z = i + 1 < HT.steps.length ? HT.steps[i + 1].t : vid.duration || a + 4;
      b.firstChild.style.width = (ended ? 1 : Math.max(0, Math.min(1, (t - a) / (z - a)))) * 100 + '%';
    });
    if (!ended) showStep(k);
  }
  function endCard() { ended = true; clearTimeout(watch); playBtn(false); vid.pause(); if (!vidBroken) bars(); $('#howOv').classList.add('ended'); $('#enter').classList.add('glow'); $('#howAgain').hidden = vidBroken; }
  /* if the browser blocks autoplay, a big Play button appears; if the clip can't load, go to the end card */
  let vidBroken = false, watch = null;
  const playBtn = on => $('#reelPlay').classList.toggle('on', on);
  function tryPlay() {
    const pr = vid.play(); if (pr) pr.then(() => playBtn(false)).catch(() => playBtn(true));
    clearTimeout(watch); watch = setTimeout(() => { if (vid.paused && !ended && !$('#reelPause').classList.contains('on')) playBtn(true); }, 1200);
  }
  function playFrom(t) {
    if (vidBroken) return endCard();
    ended = false; $('#howOv').classList.remove('ended'); $('#enter').classList.remove('glow');
    try { vid.currentTime = t; } catch (e) { }
    tryPlay();
  }
  function go(d) {
    if (ended) { if (d < 0) playFrom(HT.steps[HT.steps.length - 1].t + .05); return; }
    const k = Math.max(0, stepNow);
    if (d > 0) { if (k + 1 >= HT.steps.length) return endCard(); showStep(k + 1); return playFrom(HT.steps[k + 1].t + .05); }
    const back = vid.currentTime - HT.steps[k].t > 1.5 || k === 0 ? k : k - 1;     // first tap restarts the step, a second goes back
    stepNow = -1; showStep(back); playFrom(HT.steps[back].t + .05);
  }
  if (HT) {
    vid.src = HT.video;
    $('#vidBar').innerHTML = HT.steps.map(() => '<span><i></i></span>').join('');
    vid.addEventListener('timeupdate', bars);
    vid.addEventListener('ended', endCard);
    vid.addEventListener('playing', () => playBtn(false));
    vid.addEventListener('error', () => {
      vidBroken = true; playBtn(false);
      $('#vidNote').textContent = 'The how-to video can’t play in this browser. Open the game in Chrome or Edge to watch it.';
      endCard();
    });
    $('#reelPlay').onclick = e => { e.stopPropagation(); AU.wake(); playBtn(false); tryPlay(); };
    /* tap left / right to move, hold anywhere to pause */
    ['#tapL', '#tapR'].forEach((id, side) => {
      let hold = null, held = false;
      $(id).addEventListener('pointerdown', () => { held = false; hold = setTimeout(() => { held = true; vid.pause(); $('#reelPause').classList.add('on'); }, 260); });
      $(id).addEventListener('pointerup', () => {
        clearTimeout(hold);
        if (held) { $('#reelPause').classList.remove('on'); tryPlay(); }
        else { AU.click(); go(side ? 1 : -1); }
        $('#reelHint').classList.add('gone');
      });
      $(id).addEventListener('pointerleave', () => { clearTimeout(hold); if (held) { held = false; $('#reelPause').classList.remove('on'); tryPlay(); } });
    });
    $('#reelSkip').onclick = () => { AU.click(); endCard(); };
    document.addEventListener('keydown', e => {
      if (!$('#howOv').classList.contains('on')) return;
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === ' ') { e.preventDefault(); vid.paused ? tryPlay() : vid.pause(); }
      if (e.key === 'Enter' && ended) $('#enter').click();
    });
  }
  let pausedAt = 0;
  function openHow() {
    $('#howOv').classList.add('on');
    $('#howOv').classList.toggle('ingame', S.started);
    $('#enter').textContent = S.started ? 'Back to the room' : 'Enter the room';
    stepNow = -1; $('#reelHint').classList.remove('gone');
    if (HT) playFrom(0); else endCard();
  }
  $('#introGo').onclick = () => { AU.click(); $('#introOv').classList.remove('on'); openHow(); };
  $('#introSkip').onclick = () => { AU.click(); $('#introOv').classList.remove('on'); $('#howOv').classList.add('on'); endCard(); goFull(); startRoom(); };
  $('#howAgain').onclick = () => { AU.click(); stepNow = -1; playFrom(0); };
  $('#howBtn').onclick = () => { AU.click(); openHow(); };
  $('#enter').onclick = () => {
    vid.pause();
    if (!S.started) { goFull(); return startRoom(); }
    $('#howOv').classList.remove('on');
  };
  let starting = false;
  async function startRoom() {
    if (starting || S.started) return;
    if (TRACK.on) {
      starting = true;
      try {
        const j = await TRACK.start(R.id, TOTAL, R.objects.length);
        if (j.blocked) { starting = false; return showBlocked(Object.assign({}, S.att, j, { attempts_left: 0 })); }
        S.att = Object.assign({}, S.att, j);
        $('.brand span').textContent = S.att.is_test ? `${S.student.name} · TEST ACCOUNT · not saved` : `${S.student.name} · Attempt ${j.attempt_no} of ${j.max_attempts || MAX_ATTEMPTS}`;
      } catch (e) {
        starting = false;
        $('#howOv').classList.add('on');
        $('#enter').textContent = 'Try again';
        say('Can’t reach the server. Check your internet, then tap Try again.');
        $('#howErr') && ($('#howErr').textContent = 'Can’t reach the server. Check your internet and try again.');
        return;
      }
      starting = false;
    } else {
      const ls = localStatus();
      if (ls.attempts_left <= 0) return showBlocked(ls);
      const h = localRuns();
      h.push({ attempt_no: h.length + 1, status: 'left', score: 0, total: TOTAL, elapsed_sec: 0, locks_opened: 0, locks_total: R.objects.length });
      S.localRunIdx = h.length - 1;
      saveLocalRuns(h);
      $('.brand span').textContent = `${S.student.name} · Attempt ${h.length} of ${MAX_ATTEMPTS}`;
    }
    $('#howOv').classList.remove('on'); $('#introOv').classList.remove('on');
    AU.wake(); AU.sw();
    S.started = true; S.t0 = Date.now();
    hud();
    S.timer = setInterval(tick, 1000);
    say((R.lines && R.lines.dark) || 'Pitch dark. Something on the wall is glowing green…');
    if (LIMIT) $('#time').textContent = fmt(LIMIT);
  }

  function tick() {
    if (S.escaped || pausedAt) return;
    S.elapsed = Math.floor((Date.now() - S.t0) / 1000);
    const left = LIMIT ? Math.max(0, LIMIT - S.elapsed) : 0;
    $('#time').textContent = LIMIT ? fmt(left) : fmt(S.elapsed);
    if (LIMIT && left <= 0) return timeUp();
    if (LIMIT && left === 300) say('⏱ 5 minutes left.');
    const late = LIMIT ? left <= 120 : S.elapsed >= R.target - 120;
    $('.stat.time').classList.toggle('late', late);
    if (late && S.elapsed % 2 === 0) AU.heart();
    S.idle++;
    const overlay = document.querySelector('#noteOv.on,#journalOv.on,#kpOv.on,#howOv.on,#resetOv.on');
    if (!S.cur && !overlay && !S.busy && S.idle === 25) hint(true);
    if (S.pickAt && !S.pickHinted && Date.now() - S.pickAt > 6000) { S.pickHinted = true; hint(true); }
    if (S.cur && !S.qNudged && Date.now() - S.qAct > 35000) { S.qNudged = true; $('#pHint').classList.add('nudge'); $('#hintBtn').classList.add('nudge'); say('Stuck on this lock? Tap 💡 Hint at the top of it. It checks what you have so far.'); }
    if (S.elapsed % 20 === 0) { TRACK.update(S.opened.size, S.cur ? S.cur.id : null, S.elapsed); updateLocalRun(); }
  }

  /* the switch's glow sticker shows through the dark */
  function placeGlow() {
    const g = $('#glowmark'), sw = node('switch'); if (!g || !sw) return;
    const r = sw.getBoundingClientRect(), st = $('#stage').getBoundingClientRect();
    Object.assign(g.style, { left: r.left - st.left + 'px', top: r.top - st.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  }
  addEventListener('resize', placeGlow); requestAnimationFrame(placeGlow);

  /* flashlight follows the pointer while the room is dark */
  $('#stage').addEventListener('pointermove', e => {
    if (S.light) return;
    const r = $('#stage').getBoundingClientRect();
    $('#dark').style.setProperty('--x', (e.clientX - r.left) + 'px');
    $('#dark').style.setProperty('--y', (e.clientY - r.top) + 'px');
  });

  /* ---------------- clicks in the room ---------------- */
  sceneSvg.addEventListener('click', e => {
    if (!S.started || S.escaped || S.busy) return;
    S.idle = 0;
    const o = e.target.closest('[data-obj]'), d = e.target.closest('[data-dec]');
    if (!S.light) {
      if (o && o.dataset.obj === 'switch') return lightsOn();
      AU.locked(); failTap(); return say((R.lines && R.lines.tooDark) || 'Too dark to see that. Find the light switch.');
    }
    if (d) { AU.click(); failTap(true); return say(R.decor[d.dataset.dec] || 'Nothing here.'); }
    if (!o) return;
    const id = o.dataset.obj;
    if (id === 'switch') { AU.sw(); return say((R.lines && R.lines.switchOn) || 'The lights are on. Better leave them that way.'); }
    clickObj(OBJ[id]);
  });

  function lightsOn() {
    S.light = true; AU.sw(); S.fails = 0;
    node('switch').classList.add('on'); $('#glowmark').remove();
    const dk = $('#dark'); dk.classList.add('flicker');
    setTimeout(() => { dk.classList.remove('flicker'); dk.classList.add('off'); }, 900);
    setDim();
    say((R.lines && R.lines.light) || `Light! A desk, a mic, a big machine… and a locked door. Start with the desk drawer.`);
  }
  function setDim() { $('#dim').style.opacity = Math.max(.15, 1 - .22 * zonesDone()); }
  const zonesDone = () => R.zones.filter(z => z.objs.every(id => S.opened.has(id))).length;
  const prevOpen = o => { const k = R.objects.indexOf(o); return k === 0 || S.opened.has(R.objects[k - 1].id); };

  function clickObj(o) {
    const el = node(o.id);
    if (S.opened.has(o.id)) {
      if (o.id === 'door' && R.code) return openKeypad();
      AU.click(); return say(`The ${o.name.toLowerCase()} is open. Nothing more here.`);
    }
    const left = missing(o);
    if (!prevOpen(o) || (left.length && !left.includes(S.sel))) {
      AU.locked(); nope(el); failTap();
      return say(S.sel ? `The ${R.items[S.sel].name} doesn’t work here.` : (prevOpen(o) && used(o).size ? o.more || o.locked : o.locked));
    }
    S.fails = 0;
    if (left.length) return useItem(o, S.sel);
    if (S.sel) select(null);
    AU.click(); openLock(o);
  }

  /* the item flies from the inventory to its spot, then the object's own animation plays */
  function toScreen(x, y) { const pt = sceneSvg.createSVGPoint(); pt.x = x; pt.y = y; return pt.matrixTransform(sceneSvg.getScreenCTM()); }
  /* needs can be one item or a list; each used item plays its own animation (o.uses[item] overrides at/use/useMs/act) */
  const needsOf = o => [].concat(o.needs || []);
  const used = o => S.used[o.id] || (S.used[o.id] = new Set());
  const missing = o => needsOf(o).filter(n => !used(o).has(n));
  function useItem(o, item) {
    S.busy = true;
    const cfg = Object.assign({}, o, (o.uses || {})[item]);
    const k = S.inv.indexOf(item), slot = slots()[k], from = slot.getBoundingClientRect();
    select(null);
    if (!o.keep) slot.classList.add('used');
    const at = cfg.at ? toScreen(cfg.at[0], cfg.at[1]) : (r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))(node(o.id).getBoundingClientRect());
    const f = document.createElement('div'); f.className = 'flyitem'; f.innerHTML = svg(R.items[item].icon);
    f.style.left = f.style.top = '0'; document.body.appendChild(f);
    AU.whoosh();
    f.animate([
      { transform: `translate(${from.left}px,${from.top}px) scale(1)` },
      { transform: `translate(${(from.left + at.x) / 2 - 31}px,${Math.min(from.top, at.y) - 120}px) scale(1.25)`, offset: .5 },
      { transform: `translate(${at.x - 31}px,${at.y - 31}px) scale(.45)`, opacity: .2 }
    ], { duration: 950, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'forwards' }).onfinish = () => {
      f.remove();
      used(o).add(item); sceneSvg.classList.add('pow-' + item);
      const ready = !missing(o).length;
      if (ready) { node(o.id).classList.add('powered'); sceneSvg.classList.add('pow-' + o.id); }
      (AU[cfg.use] || AU.pick)();
      say(cfg.act || `You use the ${R.items[item].name}.`);
      setTimeout(() => { S.busy = false; if (ready) openLock(o); }, cfg.useMs || 1600);
    };
  }

  /* ---------------- inventory ---------------- */
  const slots = () => [...document.querySelectorAll('.slotbox')];
  function drawSlots() {
    const n = Object.keys(R.items).length;
    $('#slots').innerHTML = Array.from({ length: n }, (_, i) => `<div class="slotbox" data-i="${i}"></div>`).join('');
    slots().forEach(s => s.onclick = () => {
      const id = S.inv[+s.dataset.i];
      if (!id || s.classList.contains('used')) return;
      AU.click(); select(S.sel === id ? null : id);
    });
  }
  function select(id) {
    S.sel = id;
    slots().forEach((s, i) => s.classList.toggle('sel', !!id && S.inv[i] === id));
    $('#selName').innerHTML = id ? `Holding <b>${QR.esc(R.items[id].name)}</b> · tap where it fits` : '';
  }
  function addItem(id, from) {
    const k = S.inv.length; S.inv.push(id);
    const slot = slots()[k], to = slot.getBoundingClientRect();
    const f = document.createElement('div'); f.className = 'flyitem'; f.innerHTML = svg(R.items[id].icon);
    f.style.left = f.style.top = '0';
    document.body.appendChild(f);
    const x0 = from.left + from.width / 2 - 31, y0 = from.top + from.height / 2 - 31;
    f.animate([
      { transform: `translate(${x0}px,${y0}px) scale(.4)`, opacity: 0 },
      { transform: `translate(${x0}px,${y0 - 60}px) scale(1.3)`, opacity: 1, offset: .35 },
      { transform: `translate(${to.left}px,${to.top}px) scale(1)`, opacity: 1 }
    ], { duration: 900, easing: 'cubic-bezier(.5,0,.2,1)' }).onfinish = () => {
      f.remove(); slot.classList.add('has'); slot.innerHTML = svg(R.items[id].icon);
      slot.animate([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 300 });
      AU.pick();
    };
    f.style.left = f.style.top = '0';
  }

  /* ---------------- lock panel ---------------- */
  function openLock(o) {
    S.cur = o;
    $('#panel').classList.add('on'); $('#stage').classList.add('focus');
    drawQ();
  }
  function closeLock() { $('#panel').classList.remove('on'); $('#stage').classList.remove('focus'); S.cur = null; }
  $('#pBack').onclick = () => { AU.click(); closeLock(); };

  const HOW = {
    cloze: 'Drag each word into a gap, or tap words in order. Tap a gap to empty it.',
    terminal: 'Drag the right line into the terminal, then press Run.',
    swipe: 'Drag each card to TRUE or FALSE, or tap a side. Tap a placed card to take it back.',
    dial: 'Turn the knob, or tap a number.',
    flow: 'Drag the parts into the empty boxes, or tap them in order.',
    spot: 'Tap the part of the code.',
    dragto: 'Drag it onto the right place, or tap the place.',
    sort: 'Drag each card into a box, or tap a card and then a box.',
    match: 'Drag a wire from each plug to the right socket.',
    fill: 'Drag the code into the blanks, or tap it in order. Tap a blank to empty it.',
    order: 'Drag the steps into order, or tap them in order.',
    bug: 'Tap the line with the bug.',
    markup: 'Tap the pieces in order to build the string. Tap a placed piece to take it back.',
    typein: 'Click the terminal, type your answer and press Enter.',
    pickmany: 'Tap every card that fits, then lock in.'
  };
  function drawQ(prev) {
    const o = S.cur, i = S.qi[o.id] || 0, q = o.q[i], qid = o.id + i;
    $('#pGoal').textContent = R.zones[zoneOf(o.id)].goal;
    $('#pTitle').textContent = o.name;
    $('#pTum').innerHTML = o.q.map((_, k) => `<i class="${k < i ? 'open' : k === i ? 'now' : ''}"></i>`).join('');
    const tries = S.tries[qid] || 0;
    $('#pQ').innerHTML = `<span class="qn">TUMBLER ${i + 1} OF ${o.q.length}</span>${QR.inline(q.p)}${HOW[q.t] ? `<span class="how1">${HOW[q.t]}</span>` : ''}`;
    $('#panel').dataset.qt = q.t;      // the panel's width follows the question type (room.css)
    const area = $('#pArea'), act = $('#pAct'), fb = $('#pFb');
    area.innerHTML = ''; act.innerHTML = ''; fb.className = 'fb'; fb.innerHTML = '';
    if (q.anim && R.anim && R.anim[q.anim]) { const v = document.createElement('div'); v.className = 'qanim qanim-' + q.anim; v.innerHTML = R.anim[q.anim]; area.appendChild(v); }
    if (q.code && !['fill', 'bug', 'spot'].includes(q.t)) area.appendChild(QR.codeBlock(q.code));
    const box = document.createElement('div'); area.appendChild(box);
    let answered = false;
    const ctx = { area: box, actions: act, prev: prev || null, done: ok => { if (answered) return; answered = true; answer(o, i, ok); } };
    S.ctx = ctx; S.qAct = Date.now(); S.qNudged = false; coachHide(); $('#hintBtn').classList.remove('nudge'); $('#pHint').classList.remove('nudge');
    QR.render(q, ctx);
    area.scrollTop = 0;
  }

  function answer(o, i, ok) {
    const q = o.q[i], qid = o.id + i, first = !S.tries[qid];
    S.tries[qid] = (S.tries[qid] || 0) + 1;
    if (first && ok) S.score++;
    if (first && !ok) S.missed.push({ obj: o.name, p: q.p });
    if (first) S.qLog.push({ obj: o.name, p: q.p, ok });
    TRACK.answer(o.id, i, q.p.replace(/`/g, ''), ok, first, S.tries[qid]);
    updateLocalRun();
    hud();
    const fb = $('#pFb'), act = $('#pAct');
    act.innerHTML = '';
    const btn = (label, fn) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = label; b.onclick = fn; act.appendChild(b); b.focus(); };
    if (ok) {
      AU.ok();
      const t = $('#pTum').children[i]; t.classList.remove('now'); t.classList.add('open');
      fb.className = 'fb good';
      fb.innerHTML = `<b>Click! Unlocked.</b>${QR.inline(q.why)}`;
      const last = i === o.q.length - 1;
      btn(last ? `Open the ${o.name.toLowerCase()}` : 'Next tumbler', () => {
        S.qi[o.id] = i + 1;
        if (last) { closeLock(); complete(o); } else { AU.click(); drawQ(); }
      });
    } else {
      AU.bad(); nope($('#panel'));
      fb.className = 'fb bad';
      const d = diagnose(q, true);
      fb.innerHTML = `<b>${first ? 'Locked. Try again.' : 'Still locked.'}</b>${d.msg}${S.tries[qid] >= 2 ? '<span class="fbtip">Try again keeps your answer. Tap <b>💡 Hint</b> to see which piece to fix, or to be shown one piece.</span>' : ''}`;
      if (S.tries[qid] >= 2) { $('#pHint').classList.add('nudge'); }
      let keep = null; try { keep = S.ctx && S.ctx.peek ? S.ctx.peek() : null; } catch (e) { keep = null; }
      btn('Try again', () => { AU.click(); drawQ(keep); });
    }
  }

  /* ---------------- an object opens ---------------- */
  function complete(o) {
    S.opened.add(o.id); S.busy = true;
    const el = node(o.id);
    el.classList.add('done'); sceneSvg.classList.add('got-' + o.id);
    AU.unlock();
    const z = zoneOf(o.id), zone = R.zones[z], zoneDone = zone.objs.every(id => S.opened.has(id));
    if (zoneDone) { const led = sceneSvg.querySelector(`.led[data-z="${z}"]`); if (led) led.classList.add('on'); setDim(); }
    hud();
    updateLocalRun();
    if (o.id !== 'door') TRACK.update(S.opened.size, (R.objects[R.objects.indexOf(o) + 1] || {}).id || null, Math.floor((Date.now() - S.t0) / 1000));
    if (o.id === 'door') { setTimeout(() => { S.busy = false; if (R.code) { say('The lock clicks. Now the keypad…'); openKeypad(); } else escape(); }, 1300); return; }
    S.notes.push({ clue: o.clue, digit: o.digit });
    hud();
    const gift = o.from ? sceneSvg.querySelector(o.from) : el.querySelector('.gift');
    setTimeout(() => burst(gift || el), 500);
    const it = o.gives && R.items[o.gives];
    setTimeout(() => {
      if (it) showPickup(o, it, gift || el, () => showClue(o, it, zoneDone));
      else showClue(o, null, zoneDone);
    }, o.doneMs || 1700);
  }

  /* the found item waits in the room with a tapping hand; touching it picks it up */
  const HAND = '<svg viewBox="0 0 64 72"><path d="M24 4c-3.3 0-6 2.7-6 6v29l-4.5-4.6c-2.5-2.5-6.4-2.5-8.8-.1-2.4 2.4-2.4 6.2-.1 8.7L20.5 60c3.6 4.6 8.4 8 14.8 8H41c10 0 17-7.5 17-17V33c0-3.3-2.7-6-6-6s-6 2.7-6 6v-2c0-3.3-2.7-6-6-6s-6 2.7-6 6v-2c0-3.3-2.7-6-6-6-1.5 0-2.8.5-4 1.4V10c0-3.3-2.7-6-6-6z" fill="#fff" stroke="#1b1108" stroke-width="3.2" stroke-linejoin="round"/><path d="M30 31v12M40 31v12M50 35v10" stroke="#1b1108" stroke-width="2.6" stroke-linecap="round" opacity=".35"/></svg>';
  function showPickup(o, it, target, then) {
    const st = $('#stage').getBoundingClientRect(), r = target.getBoundingClientRect();
    const size = Math.max(70, Math.min(150, Math.max(r.width, r.height) + 24));
    const cx = r.left + r.width / 2 - st.left, cy = r.top + r.height / 2 - st.top;
    const pk = document.createElement('button');
    pk.className = 'pickup'; pk.setAttribute('aria-label', 'Pick up the ' + it.name);
    Object.assign(pk.style, { left: cx - size / 2 + 'px', top: cy - size / 2 + 'px', width: size + 'px', height: size + 'px' });
    pk.innerHTML = `<span class="pkring"></span><span class="pkhand">${HAND}</span>`;
    const label = document.createElement('div');
    label.className = 'pklabel'; label.innerHTML = `Tap the <b>${QR.esc(it.name)}</b> to pick it up`;
    Object.assign(label.style, { left: cx + 'px', top: (cy - size / 2 - 14 < 40 ? cy + size / 2 + 50 : cy - size / 2 - 14) + 'px' });
    $('#stage').append(pk, label); S.pickAt = Date.now(); S.pickHinted = false;
    say(`You found the ${it.name}! Tap it to pick it up.`);
    pk.onclick = () => {
      const from = target.getBoundingClientRect();
      pk.remove(); label.remove(); S.pickAt = 0;
      node(o.id).classList.add('taken'); sceneSvg.classList.add('taken-' + o.id);
      addItem(o.gives, from);
      setTimeout(then, 950);
    };
  }
  function showClue(o, it, zoneDone) {
    $('#note').innerHTML = `
      ${it ? `<div class="item"><div>${svg(it.icon)}</div><span>Picked up<big>${QR.esc(cap(it.name))}</big></span></div>` : '<div class="item"><span>A clue</span></div>'}
      <p>${QR.inline(o.clue)}</p>
      ${o.digit ? `<div class="digit"><b>Keypad digit ${CIRCLED[o.digit.n]}</b>= ${QR.esc(o.digit.riddle)}</div>` : ''}
      <div class="tapon">Tap anywhere to continue</div>`;
    const ov = $('#noteOv'); ov.classList.add('on');
    let ready = false; setTimeout(() => ready = true, 700);      // avoids closing it with the same tap
    ov.onclick = () => {
      if (!ready) return;
      ov.onclick = null; ov.classList.remove('on'); S.busy = false;
      say(o.clue.split('. ').slice(-1)[0]);
      if (zoneDone) setTimeout(() => say(`A light above the door turns green. ${zonesDone()} of ${R.zones.length}.`), 2600);
    };
  }

  /* ---------------- keypad ---------------- */
  let code = [];
  (function buildKeypad() {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OPEN'];
    $('#kpk').innerHTML = keys.map(k => `<button class="${k === 'OPEN' ? 'go' : ''}" data-k="${k}">${k}</button>`).join('');
    $('#kpk').onclick = e => {
      const k = e.target.dataset.k; if (!k) return;
      if (k === '⌫') { code.pop(); AU.beep(); }
      else if (k === 'OPEN') return tryCode();
      else if (code.length < 4) { code.push(k); AU.beep(); }
      drawCode();
    };
    $('#kpClose').onclick = () => $('#kpOv').classList.remove('on');
    document.addEventListener('keydown', e => {
      if (!$('#kpOv').classList.contains('on')) return;
      if (/^\d$/.test(e.key) && code.length < 4) { code.push(e.key); AU.beep(); drawCode(); }
      if (e.key === 'Backspace') { code.pop(); drawCode(); }
      if (e.key === 'Enter') tryCode();
      if (e.key === 'Escape') $('#kpOv').classList.remove('on');
    });
  })();
  function drawCode(marks) {
    [...$('#kpd').children].forEach((s, i) => { s.textContent = code[i] || ''; s.className = marks ? marks[i] : ''; });
    const kd = sceneSvg.querySelector('.kpdisp'); if (kd) kd.textContent = (code.join('') + '----').slice(0, 4);
  }
  function openKeypad() { code = []; drawCode(); $('#kpOv').classList.add('on'); }
  function tryCode() {
    if (code.length < 4) { AU.buzz(); $('#kpmsg').textContent = 'The code has 4 digits.'; return; }
    const want = R.code.split('');
    if (code.join('') === R.code) {
      drawCode(want.map(() => 'ok')); AU.unlock();
      setTimeout(() => { $('#kpOv').classList.remove('on'); escape(); }, 700);
      return;
    }
    S.kpWrong++; AU.buzz(); nope($('.kp'));
    drawCode(code.map((d, i) => d === want[i] ? 'ok' : 'no'));
    $('#kpmsg').innerHTML = 'Wrong code. Green digits are right.<br>Check the notes for the clues.';
    setTimeout(() => { code = []; drawCode(); }, 1400);
  }

  /* ---------------- escaped ---------------- */
  function escape() {
    S.escaped = true; clearInterval(S.timer);
    S.elapsed = Math.floor((Date.now() - S.t0) / 1000);
    $('#time').textContent = LIMIT ? fmt(Math.max(0, LIMIT - S.elapsed)) : fmt(S.elapsed); $('.stat.time').classList.remove('late');
    node('door').classList.add('open'); sceneSvg.querySelector('.sunrays').classList.add('on');
    sceneSvg.querySelectorAll('.led').forEach(l => l.classList.add('on'));
    hud(); AU.door();
    setTimeout(() => $('#flash').classList.add('go'), 900);
    const fin = TRACK.finish(S.elapsed);
    setTimeout(async () => results(await fin), 2300);
  }

  /* the clock ran out: the attempt ends here and is scored on what was answered */
  function timeUp() {
    if (S.escaped) return;
    S.escaped = true; S.timedOut = true; clearInterval(S.timer);
    S.elapsed = LIMIT;
    $('#time').textContent = '00:00'; $('.stat.time').classList.remove('late');
    closeLock(); select(null);
    document.querySelectorAll('.pickup,.pklabel').forEach(e => e.remove());
    ['noteOv', 'journalOv', 'kpOv', 'howOv'].forEach(id => $('#' + id).classList.remove('on')); vid.pause();
    AU.buzz(); say('⏱ Time’s up!');
    const fin = TRACK.finish(S.elapsed);
    setTimeout(async () => results(await fin), 1400);
  }

  function rank(s) {
    const p = s / TOTAL;
    return p === 1 ? 'Master Escapist' : p >= .85 ? 'Escape Artist' : p >= .65 ? 'Lock Picker' : 'Rookie Escapee';
  }
  function results(fin) {
    let runs = fin && fin.runs;
    if (!TRACK.on) {
      updateLocalRun(S.timedOut ? 'timeout' : 'escaped');
      fin = localStatus();
      runs = fin.runs;
    } else if (S.att && S.att.is_test) {      // test logins keep their runs on this device only
      const h = localRuns(); h.push({ attempt_no: h.length + 1, status: S.timedOut ? 'timeout' : 'escaped', score: S.score, total: TOTAL, elapsed_sec: S.elapsed, locks_opened: S.opened.size, locks_total: R.objects.length });
      saveLocalRuns(h);
      runs = h;
    }
    const pct = Math.round((S.score / TOTAL) * 100);
    const passMin = Math.ceil((TOTAL * PASS_PCT) / 100);
    const passed = pct >= PASS_PCT;
    const cur = runs && runs.length ? runs[runs.length - 1].attempt_no : null;
    const prev = runs ? runs.filter(r => done_(r) && r.attempt_no !== cur).slice(-1)[0] : null;
    const delta = prev ? S.score - prev.score : null;
    const best = load(), title = rank(S.score);
    const bestNow = bestRun(runs), newBest = !!(bestNow && bestNow.attempt_no === cur && (runs || []).filter(done_).length > 1);
    if (newBest) save({ time: S.elapsed, score: S.score });
    const stars = S.score === TOTAL ? 3 : passed ? 2 : 1;
    const star = on => `<svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z" fill="${on ? '#ffb547' : '#2a1e17'}" stroke="${on ? '#ffd28a' : '#4a372b'}" stroke-width="1.2"/></svg>`;
    const unreached = TOTAL - S.qLog.length;     // questions never answered before the clock ran out
    const missedList = (S.missed.length || unreached)
      ? `<ul class="revisit">${S.missed.map(m => `<li><small>${QR.esc(m.obj)} · Marked false (retried)</small>${QR.inline(m.p)}</li>`).join('')}</ul>`
      : `<div class="revisit"><p class="clean">All ${TOTAL} questions answered right on the first try!</p></div>`;
    const unreachedLine = unreached > 0 ? `<p class="unreached">⏱ ${unreached} question${unreached > 1 ? 's' : ''} not reached before time ran out (counted as missed)</p>` : '';
    const attLeft = fin ? fin.attempts_left : null;
    const isTest = !!(S.att && S.att.is_test);
    const noMore = !isTest && attLeft != null && attLeft <= 0;
    $('#result').innerHTML = `<div class="res pop">
      <div class="hero">
        <div class="stamp ${passed ? 'pass' : 'fail'}">${passed ? 'PASSED' : 'NOT PASSED'}</div>
        ${newBest ? '<div><span class="newbest">NEW BEST</span></div>' : ''}
        <div class="sub">${passed
          ? `${S.timedOut ? '⏱ Time’s up, but you' : 'You escaped and'} passed with <b>${pct}%</b> (${S.score}/${TOTAL}) · ${PASS_PCT}% required`
          : `${S.timedOut ? '⏱ Time’s up! You' : 'You escaped, but'} scored <b>${pct}%</b> (${S.score}/${TOTAL}) · Need <b>${PASS_PCT}%</b> (${passMin}/${TOTAL}) to pass`}</div>
      </div>
      <div class="card">
        <div class="bigs">
          <div class="t"><small>${S.timedOut ? 'TIME RAN OUT' : 'ESCAPE TIME'}</small><b>${fmt(S.elapsed)}</b></div>
          <div class="s"><small>FIRST-TRY SCORE</small><b>${pct}%</b><span>${S.score}/${TOTAL} · Pass ${PASS_PCT}%</span></div>
        </div>
        <div class="stars">${[0, 1, 2].map(i => star(i < stars)).join('')}</div>
        <div class="rank"><svg viewBox="0 0 24 24" fill="none" stroke="#ffb547" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="9" r="6"/><path d="M8.5 14L7 22l5-3 5 3-1.5-8"/></svg><div><b>${title}</b><span>${passed ? 'Pass mark met (≥ ' + PASS_PCT + '%)' : 'Below ' + PASS_PCT + '% pass mark'}</span></div></div>
      </div>
      <div class="card">
        <h4>First-try breakdown (${S.score} correct · ${TOTAL - S.score} missed)</h4>
        ${missedList}${unreachedLine}
      </div>
      ${runs ? `<div class="resruns">${runsStrip(runs, cur, false)}${delta != null ? `<div class="delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : ''}">${delta > 0 ? '▲ +' + delta + ' vs last attempt' : delta < 0 ? '▼ ' + delta + ' vs last attempt' : 'Same as last attempt'}</div>` : ''}</div>` : ''}
      ${isTest ? '<div class="attleft"><span class="testtag">TEST ACCOUNT</span> nothing was saved</div>' : attLeft != null ? `<div class="attleft"><b>${attLeft}</b> of ${fin.max_attempts || MAX_ATTEMPTS} attempts left</div>` : (TRACK.on ? '<div class="attleft">Saving… if this stays, check your internet.</div>' : '')}
      <div class="resacts"><button class="btn" id="again" ${noMore ? 'disabled' : ''}>${noMore ? 'No attempts left' : 'Play again (Next attempt)'}</button><button class="btn ghost" id="look">Look around</button></div>
      ${fbDone() ? '' : '<div class="fblink"><button class="linkbtn" id="giveFb">💬 Give feedback (30 sec)</button></div>'}
    </div>`;
    $('#result').classList.add('on');
    $('#again').onclick = () => location.reload();
    $('#look').onclick = () => $('#result').classList.remove('on');
    if ($('#giveFb')) $('#giveFb').onclick = () => openFeedback({ pct, passed, cur });
    if (passed) confetti();
    if (!fbDone()) setTimeout(() => { if ($('#result').classList.contains('on')) openFeedback({ pct, passed, cur }); }, passed ? 3200 : 2200);
  }

  /* ---------------- feedback: a short form after an attempt, asked until the student sends it once ---------------- */
  const FB_KEY = () => 'escape-feedback:' + R.id + ':' + ((S.student && S.student.user_id) || '').toLowerCase();
  const fbDone = () => { try { return !!localStorage.getItem(FB_KEY()); } catch (e) { return false; } };
  const FB_PARTS = R.feedbackParts || [
    ['story', 'Story & room'], ['qtypes', 'Question types (drag, match, dial…)'], ['anims', 'Animations in questions'],
    ['hints', 'Hints'], ['items', 'Finding & using items'], ['video', 'How-to-play video'], ['timer', 'Timer'], ['wording', 'Question wording']
  ];
  const FB_COLS = [['good', '👍', 'Worked'], ['improve', '🛠', 'Improve'], ['unneeded', '✖', 'Not needed']];
  function openFeedback(run) {
    const ov = $('#fbOv'), box = $('#fbBox');
    const st = { rating: 0, learned: '', parts: {} };
    box.innerHTML = `
      <button class="fbx" id="fbSkip" title="Skip">×</button>
      <h2>Help us make the next one better</h2>
      <p class="fbsub">30 seconds · your feedback shapes the upcoming games</p>
      <div class="fbq"><b>How was the game overall?</b>
        <div class="fbstars">${[1, 2, 3, 4, 5].map(n => `<button data-r="${n}" aria-label="${n} of 5">★</button>`).join('')}</div></div>
      <div class="fbq"><b>Did it help you understand ${QR.esc(R.session)}?</b>
        <div class="fbseg">${['Yes', 'A bit', 'No'].map(v => `<button data-l="${v}">${v}</button>`).join('')}</div></div>
      <div class="fbq"><b>Tap one for each part <small>(skip any)</small></b>
        <div class="fbgrid"><span></span>${FB_COLS.map(c => `<em>${c[1]} ${c[2]}</em>`).join('')}
          ${FB_PARTS.map(([k, label]) => `<span>${QR.esc(label)}</span>${FB_COLS.map(c => `<button data-p="${k}" data-v="${c[0]}" aria-label="${QR.esc(label)}: ${c[2]}">${c[1]}</button>`).join('')}`).join('')}
        </div></div>
      <div class="fbq"><b>Anything else? <small>(optional)</small></b>
        <textarea id="fbText" maxlength="500" rows="2" placeholder="What should we change, keep or remove?"></textarea></div>
      <div class="fberr" id="fbErr"></div>
      <div class="introacts"><button class="btn ghost" id="fbLater">Skip</button><button class="btn" id="fbSend" disabled>Send feedback</button></div>`;
    const paint = () => {
      box.querySelectorAll('[data-r]').forEach(b => b.classList.toggle('on', +b.dataset.r <= st.rating));
      box.querySelectorAll('[data-l]').forEach(b => b.classList.toggle('on', b.dataset.l === st.learned));
      box.querySelectorAll('[data-p]').forEach(b => b.classList.toggle('on', st.parts[b.dataset.p] === b.dataset.v));
      $('#fbSend').disabled = !st.rating;
      $('#fbSend').title = st.rating ? '' : 'Pick a star rating first';
    };
    box.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.r) { st.rating = +b.dataset.r; AU.click(); }
      else if (b.dataset.l) { st.learned = st.learned === b.dataset.l ? '' : b.dataset.l; AU.click(); }
      else if (b.dataset.p) { st.parts[b.dataset.p] = st.parts[b.dataset.p] === b.dataset.v ? undefined : b.dataset.v; if (!st.parts[b.dataset.p]) delete st.parts[b.dataset.p]; AU.click(); }
      else return;
      paint();
    };
    const close = () => ov.classList.remove('on');
    $('#fbSkip').onclick = close; $('#fbLater').onclick = close;
    $('#fbSend').onclick = async () => {
      const go = $('#fbSend'); go.disabled = true; go.textContent = 'Sending…'; $('#fbErr').textContent = '';
      const body = {
        room: R.id, user_id: S.student && S.student.user_id, roll_no: S.student && S.student.roll_no, name: S.student && S.student.name,
        attempt_no: run.cur, score: S.score, total: TOTAL, passed: run.passed, timed_out: !!S.timedOut, elapsed_sec: S.elapsed,
        rating: st.rating, learned: st.learned, parts: st.parts, comment: $('#fbText').value.trim()
      };
      try {
        await TRACK.feedback(body);   // practice mode (no database): nothing is sent
        try { localStorage.setItem(FB_KEY(), String(Date.now())); } catch (e) { }
        box.innerHTML = '<h2>Thank you! 🙏</h2><p class="fbsub">Your feedback goes straight into the next version.</p><div class="introacts"><button class="btn" id="fbOk">Close</button></div>';
        $('#fbOk').onclick = close;
        const gl = $('#giveFb'); if (gl) gl.parentNode.remove();
      } catch (er) {
        go.disabled = false; go.textContent = 'Try again';
        $('#fbErr').textContent = er.message || 'Couldn’t send it. Check your internet and try again.';
      }
    };
    paint(); ov.classList.add('on');
  }

  /* ---------------- hints, notes, sound ---------------- */
  /* ================= hint coach =================
     It looks at where the student is right now (dark room, a found item not picked up,
     an item in the bag, inside a lock, half-way through an answer) and says the next useful thing. */
  const T = t => String(t).replace(/`/g, '');
  const short = (t, n = 60) => { t = T(t); return t.length > n ? t.slice(0, n - 2).trim() + '…' : t; };
  const Q = t => `“${QR.esc(short(t))}”`;
  const lower1 = t => t.charAt(0).toLowerCase() + t.slice(1);
  function mark(els) {
    (els || []).filter(Boolean).forEach(e => {
      if (e instanceof SVGElement) { e.classList.remove('pulse'); e.getBoundingClientRect(); e.classList.add('pulse'); setTimeout(() => e.classList.remove('pulse'), 5600); }
      else { e.classList.remove('coachmark'); void e.offsetWidth; e.classList.add('coachmark'); setTimeout(() => e.classList.remove('coachmark'), 4500); }
    });
  }
  function failTap(soft) {
    if (++S.fails >= (soft ? 4 : 3)) { S.fails = 0; setTimeout(() => hint(true), 900); }
  }
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, e => {
    S.idle = 0;
    if (S.cur && e.target.closest && e.target.closest('#pArea,#pAct')) { S.qAct = Date.now(); }
  }, true));

  /* ---- room hints ---- */
  function roomHint() {
    const ov = id => $(id).classList.contains('on');
    if (ov('#noteOv')) return { line: 'Tap anywhere on the note to close it and keep going.' };
    if (ov('#journalOv')) return { line: 'Close your notes (the Close button) to get back to the room.' };
    if (ov('#kpOv')) return { line: 'Type the 4 keypad digits from your Notes, then press OPEN.' };
    const pk = $('.pickup');
    if (pk) { const lb = $('.pklabel'); return { line: `Tap the glowing hand to pick up the item${lb ? ': ' + lb.textContent.replace(/^Tap the |\s*to pick it up$/g, '') : ''}. It goes into your inventory.`, els: [pk] }; }
    if (S.busy) return { line: 'Hang on a second, it’s opening…' };
    if (!S.light) return { line: (R.lines && R.lines.switchHint) || 'Look for the green glow. Tap it to turn on the light.', els: [node('switch')] };
    const o = R.objects.find(x => !S.opened.has(x.id));
    if (!o) return { line: 'Every lock is open. Tap the door.', els: [node('door')] };
    const name = o.name.toLowerCase(), el = node(o.id), left = missing(o);
    if (left.length) {
      const it = left[0], itName = R.items[it].name, k = S.inv.indexOf(it);
      if (k < 0) {
        const src = R.objects.find(x => x.gives === it);
        return { line: src ? `You need the ${itName}. It’s inside the ${src.name.toLowerCase()}.` : `You need the ${itName}.`, els: [src && node(src.id)] };
      }
      if (S.sel === it) return { line: `You’re holding the ${itName}. Now tap the ${name}. ${o.hint}`, els: [el] };
      if (S.sel && S.sel !== it) return { line: `The ${R.items[S.sel].name} doesn’t fit here. Tap the ${itName} in your inventory instead, then tap the ${name}.`, els: [slots()[k], el] };
      return { line: `Two taps: first the ${itName} in your inventory (bottom bar), then the ${name}.`, els: [slots()[k], el] };
    }
    const qi = S.qi[o.id] || 0;
    if (qi > 0) return { line: `Tap the ${name} again. Tumbler ${qi + 1} of ${o.q.length} is still waiting.`, els: [el] };
    return { line: `Tap the ${name} to open its lock. ${o.hint}`, els: [el] };
  }

  /* ---- question hints: read the answer the student is building ---- */
  const SLOT = { order: 'Step', flow: 'Box', cloze: 'Gap', fill: 'Blank', terminal: 'Blank' };
  const areaEls = sel => [...$('#pArea').querySelectorAll(sel)];
  const slotEls = () => areaEls('[data-b]').sort((a, b) => a.dataset.b - b.dataset.b);
  const byText = (sel, t) => areaEls(sel).find(e => T(e.textContent).trim() === T(t).trim());
  /* returns { msg, act, reveal: { msg, els } } ; submitted = the answer was just locked in */
  function diagnose(q, submitted) {
    const p = S.ctx && S.ctx.peek ? S.ctx.peek() : null;
    const out = (msg, act, reveal) => ({ msg, act: submitted ? '' : (act || ''), reveal });
    const nudge = QR.inline(q.hint || '');
    if (SLOT[q.t] && p) {
      const ans = q.t === 'order' ? q.o.map(T) : q.ans, v = p.vals, nm = i => `${SLOT[q.t]} ${i + 1}`;
      const wrong = v.map((x, i) => x != null && x !== ans[i] ? i : -1).filter(i => i > -1);
      const filled = v.filter(x => x != null).length;
      const show = i => ({ msg: `${nm(i)} is ${Q(ans[i])}.`, els: [byText('.tok', ans[i]), slotEls()[i]] });
      if (wrong.length) {
        const i = wrong[0], more = wrong.length > 1 ? ` ${wrong.length} ${q.t === 'order' ? 'steps are' : 'pieces are'} in the wrong place.` : '';
        const where = q.t === 'order' ? (j => ` It comes ${j < i ? 'earlier' : 'later'} in the flow.`)(ans.indexOf(v[i])) : '';
        return out(`${Q(v[i])} doesn’t belong in ${nm(i).toLowerCase()}.${where}${more}`, 'Tap it to take it out.', show(i));
      }
      const firstEmpty = v.indexOf(null);
      if (!filled) return out(nudge, q.t === 'order' ? 'Start with the step that must happen first.' : '', show(0));
      if (firstEmpty > -1) {
        const prev = [...v.keys()].filter(i => v[i] != null && i < firstEmpty).pop();
        const next = q.t === 'order' && prev != null ? ` What comes right after ${Q(v[prev])}?` : '';
        return out(`So far so good: ${filled} of ${ans.length} right.${next}`, '', show(firstEmpty));
      }
      return out('Everything you placed is right.', 'Press Lock in.', null);
    }
    if (q.t === 'sort' && p) {
      const put = p.put, wrong = q.items.map((it, k) => put.has(k) && put.get(k) !== it[1] ? k : -1).filter(k => k > -1);
      const show = k => ({ msg: `${Q(q.items[k][0])} goes in “${QR.esc(q.B[q.items[k][1]])}”.`, els: [byText('.chip', q.items[k][0]), areaEls('.bucket')[q.items[k][1]]] });
      if (wrong.length) return out(`${Q(q.items[wrong[0]][0])} is in the wrong box.${wrong.length > 1 ? ` ${wrong.length} cards are in the wrong box.` : ''}`, 'Tap a card in a box to send it back.', show(wrong[0]));
      const un = q.items.map((_, k) => k).filter(k => !put.has(k));
      if (!put.size) return out(nudge, '', show(un[0]));
      if (un.length) return out(`All ${put.size} cards you placed are right. ${un.length} to go.`, '', show(un[0]));
      return out('Every card is in the right box.', 'Press Lock in.', null);
    }
    if (q.t === 'pickmany' && p) {
      const on = new Set(p.on), extra = [...on].filter(i => !q.a.includes(i)), miss = q.a.filter(i => !on.has(i));
      const rows = areaEls('.pickrow');
      if (extra.length) return out(`${Q(q.items[extra[0]].text)} doesn’t fit.${extra.length > 1 ? ` ${extra.length} of your picks don’t fit.` : ''}`, 'Tap it again to unselect it.', { msg: `Unselect ${Q(q.items[extra[0]].text)}.`, els: [rows[extra[0]]] });
      const show = i => ({ msg: `${Q(q.items[i].text)} fits.`, els: [rows[i]] });
      if (!on.size) return out(`${nudge} ${q.a.length > 1 ? `More than one card fits.` : ''}`, '', show(miss[0]));
      if (miss.length) return out(`Good so far. ${miss.length === 1 ? 'One more card fits.' : `${miss.length} more cards fit.`}`, '', show(miss[0]));
      return out('You picked exactly the right cards.', 'Press Lock in.', null);
    }
    if (q.t === 'match' && p) {
      const pr = p.pairs, wrong = q.L.map((_, k) => pr[k] !== undefined && pr[k] !== k ? k : -1).filter(k => k > -1);
      const show = k => ({ msg: `Wire ${Q(q.L[k])} to ${Q(q.R[k])}.`, els: [areaEls('.plug')[k], $('#pArea').querySelector(`.sock[data-r="${k}"]`)] });
      if (wrong.length) return Object.assign(out(`The glowing card is wired to the wrong socket.${wrong.length > 1 ? ` ${wrong.length} wires are wrong.` : ''}`, 'Drag a new wire from its plug.', show(wrong[0])), { mark: [areaEls('.plug')[wrong[0]]] });
      const un = q.L.map((_, k) => k).filter(k => pr[k] === undefined), n = q.L.length - un.length;
      if (!n) return out(nudge, '', show(0));
      if (un.length) return out(`${n} wire${n > 1 ? 's are' : ' is'} right. ${un.length} to go.`, '', show(un[0]));
      return out('Every wire is right.', 'Press Lock in.', null);
    }
    if (q.t === 'dial' && p) {
      const c = p.cur, show = { msg: `Set it to ${QR.esc(q.values[q.a])}.`, els: [$('#pArea').querySelector(`.dval[data-i="${q.a}"]`)] };
      if (c === q.a) return out(`${QR.esc(q.values[c])} is right.`, 'Press Lock in.', null);
      const n = S.hc[S.cur.id + (S.qi[S.cur.id] || 0)] || 0;
      if (submitted || n > 0) return out(`${QR.esc(q.values[c])} is too ${c < q.a ? 'low' : 'high'}. ${nudge}`, `Turn it ${c < q.a ? 'up' : 'down'}.`, show);
      return out(nudge, '', show);
    }
    if (q.t === 'swipe' && p) {
      const wrong = p.placed.filter(x => q.S[x.k][1] !== x.ans);
      const next = p.order.find(k => !p.placed.some(x => x.k === k));
      const bin = v => areaEls(v ? '.swbin.t' : '.swbin.f')[0];
      if (wrong.length) { const k = wrong[0].k; return out(`${Q(q.S[k][0])} is in the wrong pile.${wrong.length > 1 ? ` ${wrong.length} cards are wrong.` : ''}`, 'Tap it in the pile to take it back.', { msg: `${Q(q.S[k][0])} is ${q.S[k][1] ? 'TRUE' : 'FALSE'}.`, els: [$('#pArea').querySelector(`.swlist span[data-k="${k}"]`)] }); }
      if (next === undefined) return out('Every card is in the right pile.', 'Press Lock in.', null);
      const show = { msg: `The top card is ${q.S[next][1] ? 'TRUE' : 'FALSE'}.`, els: [bin(q.S[next][1])] };
      if (!p.placed.length) return out(nudge, '', show);
      return out(`All ${p.placed.length} so far are right.`, '', show);
    }
    if (q.t === 'dragto') {
      const k = S.cur.id + (S.qi[S.cur.id] || 0), n = S.hc[k] || 0, wrongs = q.targets.map((_, i) => i).filter(i => i !== q.a);
      const el = i => $('#pArea').querySelector(`.dttarget[data-i="${i}"]`);
      const out2 = out(nudge, '', { msg: `It goes on “${QR.esc(T(q.targets[q.a]))}”.`, els: [el(q.a)] });
      if (!submitted && n > 0 && wrongs.length > 1) {
        const gone = wrongs.slice(0, Math.min(n, wrongs.length - 1));
        gone.forEach(i => el(i) && el(i).classList.add('elim'));
        out2.msg = `${nudge} It’s not ${gone.map(i => `“${QR.esc(T(q.targets[i]))}”`).join(' or ')}.`;
      }
      return out2;
    }
    return out(nudge, '', null);
  }
  function coachHide() { const c = $('#pCoach'); c.className = 'coach'; c.innerHTML = ''; }
  function questionHint() {
    const o = S.cur, i = S.qi[o.id] || 0, q = o.q[i], k = o.id + i;
    if ($('#pFb').classList.contains('bad')) {      // just answered wrong: point at Try again first
      const c = $('#pCoach'); c.className = 'coach on';
      c.innerHTML = '<span class="cbulb">💡</span><div><b>Press Try again</b>The red note above says what was wrong. Try again keeps your answer, so you only fix the wrong pieces. Tap 💡 Hint while you fix it.</div>';
      mark([$('#pAct .btn')]); return;
    }
    const d = diagnose(q, false); S.hc[k] = (S.hc[k] || 0) + 1;
    const c = $('#pCoach'); c.className = 'coach on';
    c.innerHTML = `<span class="cbulb">💡</span><div><b>Hint</b>${d.msg}${d.act ? ` <em>${d.act}</em>` : ''}${d.reveal ? '<div class="crow"><button class="cshow">Show me one piece</button></div>' : ''}</div><button class="cx" title="Close">×</button>`;
    c.querySelector('.cx').onclick = coachHide;
    if (d.mark) mark(d.mark);
    if (d.reveal) c.querySelector('.cshow').onclick = () => {
      AU.click(); const d2 = diagnose(q, false), r = d2.reveal || d.reveal;
      c.querySelector('.crow').innerHTML = `<span class="cans">👉 ${r.msg}</span>`;
      mark(r.els);
    };
    S.qAct = Date.now(); $('#pHint').classList.remove('nudge'); $('#hintBtn').classList.remove('nudge');
  }
  function hint(auto) {
    if (!S.started || S.escaped) return;
    if (S.cur) { if (auto) { $('#pHint').classList.add('nudge'); say('Stuck on this lock? Tap 💡 Hint at the top of it.'); return; } return questionHint(); }
    const h = roomHint();
    mark(h.els);
    say((auto ? 'Stuck? ' : '') + h.line);
    S.idle = 0; $('#hintBtn').classList.remove('nudge');
  }
  $('#pHint').onclick = () => { AU.click(); questionHint(); };
  $('#hintBtn').onclick = () => { AU.click(); hint(false); };

  $('#notesBtn').onclick = () => {
    AU.click();
    $('#journal').innerHTML = `<h2>Notes</h2>${S.notes.length ? `<ol>${S.notes.map(n => `<li>${QR.inline(n.clue)}${n.digit ? `<div class="d">Keypad digit ${CIRCLED[n.digit.n]} = ${QR.esc(n.digit.riddle)}</div>` : ''}</li>`).join('')}</ol>` : '<p class="empty">No notes yet. Open something first.</p>'}<button class="btn" id="jClose" style="width:100%">Close</button>`;
    $('#journalOv').classList.add('on');
    $('#jClose').onclick = () => $('#journalOv').classList.remove('on');
  };
  if ($('#resetBtn')) $('#resetBtn').onclick = () => {
    if (!S.started) return;
    AU.click();
    const a = S.att, isTest = !!(a && a.is_test);
    const ls = !TRACK.on ? localStatus() : null;
    const max = (a && a.max_attempts) || MAX_ATTEMPTS;
    const used = a ? (a.attempt_no || (a.attempts_used + 1)) : (ls ? ls.attempts_used : 1);
    const left = isTest ? 99 : Math.max(0, max - used);
    if (!isTest && left <= 0) {
      $('#resetBox').innerHTML = `<div class="lockbig">${svg(IC.lock)}</div>
        <h2>No resets left</h2>
        <p>You are on your final attempt (<b>${used} of ${max}</b>).</p>
        <p class="muted">${S.escaped ? 'You have used all attempts for this room.' : 'Finish this attempt to see your final score.'}</p>
        <div class="introacts"><button class="btn" id="rstCancel">Back</button></div>`;
      $('#resetOv').classList.add('on');
      $('#rstCancel').onclick = () => $('#resetOv').classList.remove('on');
      return;
    }
    $('#resetBox').innerHTML = `<div class="lockbig rst">${svg(IC.reset)}</div>
      <h2>Reset attempt?</h2>
      <p>${S.escaped ? 'Ready to start your next attempt?' : `All progress in attempt <b>#${used}</b> will be cleared.`}</p>
      <p class="muted">${isTest ? 'Test account: unlimited resets.' : `You have <b>${left}</b> of ${max} attempts remaining.`}</p>
      <div class="introacts"><button class="btn ghost" id="rstCancel">Cancel</button><button class="btn" id="rstGo">Reset & start over</button></div>`;
    $('#resetOv').classList.add('on');
    $('#rstCancel').onclick = () => $('#resetOv').classList.remove('on');
    $('#rstGo').onclick = () => {
      $('#rstGo').disabled = true; $('#rstGo').textContent = 'Resetting…';
      if (!S.escaped) {
        TRACK.update(S.opened.size, S.cur ? S.cur.id : null, S.elapsed);
        updateLocalRun('left');
      }
      setTimeout(() => location.reload(), TRACK.on ? 350 : 60);
    };
  };
  /* full screen: the whole game fills the screen (Esc or the button again to leave) */
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const fsOk = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  function goFull() {
    if (!fsOk || fsEl()) return;
    const d = document.documentElement, r = (d.requestFullscreen || d.webkitRequestFullscreen).call(d);
    if (r && r.catch) r.catch(() => {});
  }
  function toggleFull() {
    AU.click();
    const d = document.documentElement;
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else { const r = (d.requestFullscreen || d.webkitRequestFullscreen).call(d); if (r && r.catch) r.catch(() => {}); }
  }
  function fsShow() {
    const on = !!fsEl();
    $('#fullBtn').innerHTML = svg(on ? IC.unfull : IC.full); $('#fullBtn').title = on ? 'Exit full screen' : 'Full screen';
    $('#introFull').textContent = on ? '⛶ Exit full screen' : '⛶ Play in full screen';
  }
  if (!fsOk) document.querySelectorAll('.fullbtn').forEach(b => b.hidden = true);   // e.g. iPhone Safari has no full screen
  $('#fullBtn').onclick = toggleFull; $('#introFull').onclick = toggleFull;
  document.addEventListener('fullscreenchange', fsShow); document.addEventListener('webkitfullscreenchange', fsShow);
  $('#soundBtn').onclick = () => { S.sound = !S.sound; $('#soundBtn').innerHTML = svg(S.sound ? IC.sound : IC.mute); };
  document.querySelectorAll('.ov').forEach(ov => ov.addEventListener('click', e => {
    if (e.target === ov && (ov.id === 'journalOv' || ov.id === 'kpOv' || ov.id === 'resetOv')) ov.classList.remove('on');
  }));

  /* ---------------- particles + confetti ---------------- */
  const cv = $('#fx'), cx = cv.getContext('2d'); let parts = [], raf = null;
  function fit() { cv.width = innerWidth; cv.height = innerHeight; }
  addEventListener('resize', fit); fit();
  function run() {
    cx.clearRect(0, 0, cv.width, cv.height);
    parts = parts.filter(p => p.life > 0);
    parts.forEach(p => {
      p.x += p.vx; p.y += p.vy; p.vy += p.g; p.vx *= .99; p.life--; p.r += p.spin;
      cx.save(); cx.globalAlpha = Math.min(1, p.life / 30); cx.translate(p.x, p.y); cx.rotate(p.r); cx.fillStyle = p.c;
      p.sq ? cx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2) : (cx.beginPath(), cx.arc(0, 0, p.s / 2, 0, 7), cx.fill());
      cx.restore();
    });
    raf = parts.length ? requestAnimationFrame(run) : null;
  }
  const COLS = ['#ffb547', '#3fd6c6', '#ff7a66', '#b58cff', '#9be564', '#fff3d6'];
  function burst(el) {
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    for (let i = 0; i < 46; i++) { const a = Math.random() * 6.28, v = 2 + Math.random() * 6; parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, g: .15, life: 50 + Math.random() * 30, s: 4 + Math.random() * 5, c: COLS[i % 6], r: 0, spin: 0, sq: false }); }
    if (!raf) run();
  }
  function confetti() {
    for (let i = 0; i < 220; i++) parts.push({ x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * .6, vx: (Math.random() - .5) * 3, vy: 2 + Math.random() * 3, g: .05, life: 220 + Math.random() * 120, s: 8 + Math.random() * 8, c: COLS[i % 6], r: Math.random() * 6, spin: (Math.random() - .5) * .3, sq: true });
    if (!raf) run();
  }

  drawSlots(); hud();
})();
