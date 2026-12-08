/* Idle pause for every timed practice (escape rooms, classroom quizzes, coding practice).
   After WARN seconds with no click, key press, scroll or touch, a "Still there?" bar counts down.
   At PAUSE seconds the game pauses behind a Resume screen. The clock stops at the moment the student
   went quiet + PAUSE, even when the check runs late (a hidden tab gets no input and its timers slow down),
   so time away is never counted in the student's time or on the dashboard.

   const guard = IdleGuard({
     running: () => true while the clock runs,
     onPause: t => stop the clock at time t (ms),
     onResume: ms => move the clock's start forward by ms (the paused time),
     pausedAt: optional saved pause time, to show the Resume screen again after a reload
   });
   guard.check() pauses now if the idle limit has passed (call it before saving the time). */
window.IdleGuard = function (o) {
  const WARN = (o.warn || 90) * 1000, PAUSE = (o.pause || 120) * 1000;
  let last = Date.now(), pausedAt = 0, ov = null, bar = null;

  const css = document.createElement('style');
  css.textContent = `
.idl-bar{position:fixed;left:50%;bottom:22px;transform:translate(-50%,30px);opacity:0;transition:.3s;z-index:2147483000;background:#1b1f2e;color:#fff;border-radius:14px;padding:12px 18px;font:500 15px/1.4 system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35);pointer-events:none;max-width:90vw;text-align:center}
.idl-bar.on{opacity:1;transform:translate(-50%,0)}.idl-bar b{color:#FFC93C}
.idl-ov{position:fixed;inset:0;z-index:2147483001;display:grid;place-items:center;background:rgba(8,10,20,.78);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.idl-card{background:#fff;color:#1b1f2e;border-radius:20px;padding:30px 34px;max-width:420px;width:calc(100vw - 40px);text-align:center;font:400 15px/1.5 system-ui,sans-serif;box-shadow:0 24px 60px rgba(0,0,0,.4)}
.idl-card h2{margin:0 0 8px;font:800 26px/1.2 system-ui,sans-serif}.idl-card p{margin:0 0 20px;color:#4a5068}
.idl-card button{font:700 17px system-ui,sans-serif;border:0;border-radius:12px;padding:13px 34px;background:#5a4bea;color:#fff;cursor:pointer}
.idl-card button:focus-visible{outline:3px solid #FFC93C;outline-offset:3px}`;
  document.head.appendChild(css);

  const hideBar = () => bar && bar.classList.remove('on');
  function showBar(sec) {
    if (!bar) { bar = document.createElement('div'); bar.className = 'idl-bar'; bar.setAttribute('role', 'status'); document.body.appendChild(bar); }
    bar.innerHTML = `Still there? The game pauses in <b>${sec} s</b> and your clock stops. Click or press any key to keep going`;
    bar.classList.add('on');
  }
  function showOverlay() {
    if (ov) return;
    ov = document.createElement('div'); ov.className = 'idl-ov';
    ov.innerHTML = `<div class="idl-card" role="dialog" aria-modal="true" aria-labelledby="idlH"><h2 id="idlH">Game paused</h2>
      <p>There was no activity for ${Math.round(PAUSE / 60000)} minutes, so we paused the game and stopped your clock. Your progress is saved.</p>
      <button type="button" id="idlGo">Resume</button></div>`;
    ov.addEventListener('pointerdown', e => e.stopPropagation(), true);
    ov.addEventListener('click', e => e.stopPropagation());
    document.body.appendChild(ov);
    const b = ov.querySelector('#idlGo');
    b.onclick = e => { e.stopPropagation(); resume(); };
    b.focus();
  }

  function pause(t) {
    if (pausedAt) return;
    pausedAt = t; hideBar(); showOverlay();
    try { o.onPause && o.onPause(t); } catch (e) { console.error(e); }
  }
  function resume() {
    if (!pausedAt) return;
    const ms = Math.max(0, Date.now() - pausedAt);
    pausedAt = 0; last = Date.now();
    if (ov) { ov.remove(); ov = null; }
    try { o.onResume && o.onResume(ms); } catch (e) { console.error(e); }
  }
  function check() {
    if (pausedAt) return true;
    const now = Date.now();
    if (!o.running()) { last = now; hideBar(); return false; }
    const idle = now - last;
    if (idle >= PAUSE) { pause(last + PAUSE); return true; }
    if (idle >= WARN) showBar(Math.ceil((PAUSE - idle) / 1000)); else hideBar();
    return false;
  }

  /* any input counts as activity, except while paused (only the Resume button ends a pause) */
  let lastMove = 0;
  const poke = e => {
    if (pausedAt) { if (e && e.type === 'keydown' && ov && (e.key === 'Enter' || e.key === ' ') && document.activeElement && document.activeElement.id === 'idlGo') return; if (e && e.type === 'keydown') { e.stopPropagation(); e.preventDefault(); } return; }
    if (e && e.type === 'pointermove') { const n = Date.now(); if (n - lastMove < 1000) return; lastMove = n; }
    if (Date.now() - last >= PAUSE && o.running()) return check();   // too late: the limit passed while the tab slept
    last = Date.now(); hideBar();
  };
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'input'].forEach(t => addEventListener(t, poke, { capture: true, passive: t !== 'keydown' }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  setInterval(check, 1000);

  if (o.pausedAt) { pausedAt = o.pausedAt; addEventListener('DOMContentLoaded', showOverlay); if (document.readyState !== 'loading') showOverlay(); }
  return { check, poke, resume, paused: () => !!pausedAt };
};
