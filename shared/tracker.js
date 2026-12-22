/* Student details + progress tracking with Supabase (database/schema.sql + database/no-password.sql).
   Needs window.ESCAPE_DB = { url, anonKey } from shared/config.js and supabase-js loaded before this file.
   Without the config TRACK.on is false (practice mode: nothing is saved).
   With password: students register once with NIAT + email + password, then log in with email + password. */
window.TRACK = (function () {
  const C = window.ESCAPE_DB || {};
  const on = !!(C.url && C.anonKey && !/YOUR[-_]/i.test(C.url + C.anonKey));
  const KEY = 'escape-student';                    // the details saved in this browser (shared by every game on the site)
  const sb = on && window.supabase ? window.supabase.createClient(C.url, C.anonKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  const queue = [];
  let run = null, flushing = false, me = null;

  async function rpc(fn, args) {
    const { data, error, status } = await sb.rpc(fn, args);
    if (error) { const e = new Error(error.message || 'Server error'); e.status = status || 0; e.code = error.code; throw e; }
    return data;
  }
  const offline = e => !e.status || e.status >= 500;

  /* progress events go through a queue, so a short network drop loses nothing */
  async function flush() {
    if (flushing) return;
    flushing = true;
    while (queue.length) {
      try { await rpc(queue[0][0], queue[0][1]); queue.shift(); }
      catch (e) { if (offline(e)) await new Promise(r => setTimeout(r, 4000)); else queue.shift(); }
    }
    flushing = false;
  }
  function send(fn, args) { if (!sb || !run) return; queue.push([fn, Object.assign({ p_run_id: run }, args)]); flush(); }
  async function drained(ms = 12000) { const end = Date.now() + ms; while (queue.length && Date.now() < end) await new Promise(r => setTimeout(r, 200)); }

  /* Supabase error text → one clear line for the student */
  function niceError(m) {
    m = m || '';
    if (/fetch|network|failed to/i.test(m)) return 'Can\'t reach the server. Check your internet and try again.';
    if (/rate|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
    if (/duplicate key|unique.*constraint|already exists|_pkey/i.test(m)) return 'This NIAT ID is already registered. Log in or use forgot password.';
    if (/email.*already|already.*email/i.test(m)) return 'This email is already registered with another account.';
    return m.replace(/^.*?: /, '');
  }

  return {
    on,
    ready: !!sb,                                   // false: config is set but supabase-js did not load
    /* the details saved in this browser, or null */
    saved() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } },
    forget() { try { localStorage.removeItem(KEY); } catch (e) { } },

    /* register a new student with password */
    async register(d, room) {
      let a;
      try {
        a = await rpc('student_register', { p_niat: d.niat, p_name: d.name, p_email: d.email, p_university: d.university, p_section: d.section, p_password: d.password });
      } catch (e) { e.message = niceError(e.message); throw e; }
      me = a.user_id;
      try { localStorage.setItem(KEY, JSON.stringify({ niat: a.user_id, name: a.name, email: a.email, university: a.university, section: a.section })); } catch (e) { }
      // after registration, get attempts for this room
      return this.getAttempts(a, room);
    },

    /* log in with email + password */
    async login(email, password, room) {
      let a;
      try { a = await rpc('student_login', { p_email: email, p_password: password }); }
      catch (e) { e.message = niceError(e.message); throw e; }
      me = a.user_id;
      try { localStorage.setItem(KEY, JSON.stringify({ niat: a.user_id, name: a.name, email: a.email, university: a.university, section: a.section })); } catch (e) { }
      // after login, get attempts for this room
      return this.getAttempts(a, room);
    },

    /* reset password (verify NIAT + email, then set new password) */
    async resetPassword(niat, email, newPassword) {
      try { return await rpc('student_reset_password', { p_niat: niat, p_email: email, p_new_password: newPassword }); }
      catch (e) { e.message = niceError(e.message); throw e; }
    },

    /* get attempts for a room (used after register/login) */
    async getAttempts(d, room) {
      const args = { p_niat: d.niat || d.user_id, p_name: d.name || '', p_email: d.email || '', p_university: d.university || '', p_section: d.section || '', p_room: room };
      try { return await rpc('student_start', args); }
      catch (e) {
        if (/PGRST202|could not find the function/i.test((e.code || '') + ' ' + e.message)) {
          try { const { p_university, ...old } = args; const a = await rpc('student_start', { ...old, p_batch: '' }); a.university = a.university || a.batch; return a; }
          catch (e2) { e2.message = niceError(e2.message); throw e2; }
        } else { e.message = niceError(e.message); throw e; }
      }
    },

    /* save the details (database + this browser) and get this student's attempts for the room - legacy for existing students */
    async begin(d, room) {
      let a;
      const args = { p_niat: d.niat, p_name: d.name, p_email: d.email, p_university: d.university, p_section: d.section, p_room: room };
      try { a = await rpc('student_start', args); }
      catch (e) {
        /* database not updated yet (add-validation.sql not run): the older function takes the university as p_batch */
        if (/PGRST202|could not find the function/i.test((e.code || '') + ' ' + e.message)) {
          try { const { p_university, ...old } = args; a = await rpc('student_start', { ...old, p_batch: p_university }); a.university = a.university || a.batch; }
          catch (e2) { e2.message = niceError(e2.message); throw e2; }
        } else { e.message = niceError(e.message); throw e; }
      }
      me = a.user_id;
      try { localStorage.setItem(KEY, JSON.stringify({ niat: a.user_id, name: a.name, email: a.email, university: a.university, section: a.section })); } catch (e) { }
      return a;
    },
    async start(room, total, locksTotal) {
      const j = await rpc('student_run', { p_niat: me, p_room: room, p_total: total, p_locks_total: locksTotal });
      if (j && j.run_id) run = j.run_id;
      return j;
    },
    answer: (objectId, idx, question, correct, firstTry, tryNo) =>
      send('log_answer', { p_object_id: objectId, p_question_idx: idx, p_question: question, p_correct: correct, p_first_try: firstTry, p_try_no: tryNo }),
    update: (locksOpened, currentLock, elapsed) => send('update_run', { p_locks_opened: locksOpened, p_current_lock: currentLock, p_elapsed_sec: elapsed }),
    async finish(elapsed) {
      if (!sb || !run) return null;
      await drained();
      try { return await rpc('finish_run', { p_run_id: run, p_elapsed_sec: elapsed }); } catch (e) { return null; }
    }
  };
})();
