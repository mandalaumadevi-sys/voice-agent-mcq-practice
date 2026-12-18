/* Student account + progress tracking with Supabase (database/schema.sql + accounts.sql + add-validation.sql + add-production-rag.sql).
   Needs window.ESCAPE_DB = { url, anonKey } from shared/config.js and supabase-js loaded before this file.
   Without the config TRACK.on is false (practice mode: nothing is saved).
   Students log in with their NIAT number + password; the login email is niat@students.escape-rooms.app. */
window.TRACK = (function () {
  const C = window.ESCAPE_DB || {};
  const on = !!(C.url && C.anonKey && !/YOUR[-_]/i.test(C.url + C.anonKey));
  const MAIL = '@students.escape-rooms.app';
  // own storage key, so a dashboard login on the same site never becomes the student login
  const sb = on && window.supabase ? window.supabase.createClient(C.url, C.anonKey, { auth: { storageKey: 'escape-rooms-student', persistSession: true, autoRefreshToken: true } }) : null;
  const queue = [];
  let run = null, flushing = false;

  async function rpc(fn, args) {
    const { data, error, status } = await sb.rpc(fn, args);
    if (error) { const e = new Error(error.message || 'Server error'); e.status = status || 0; throw e; }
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
  function authError(m) {
    m = m || '';
    if (/registered|already exists/i.test(m)) return 'An account with this NIAT number already exists. Log in instead.';
    if (/database error|students_email_unique/i.test(m)) return 'Another account already uses this email.';
    if (/invalid login/i.test(m)) return 'NIAT number or password is wrong.';
    if (/not confirmed/i.test(m)) return 'Accounts are not switched on yet. Ask your instructor.';
    if (/rate|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
    if (/fetch|network/i.test(m)) return 'Can’t reach the server. Check your internet and try again.';
    return m;
  }

  return {
    on,
    ready: !!sb,                                   // false: config is set but supabase-js did not load
    async session() { if (!sb) return null; const { data } = await sb.auth.getSession(); return data.session; },
    /* the database creates the login (already confirmed, no email sent), then we log in with it */
    async signUp(niat, name, email, password) {
      const { error } = await sb.rpc('create_student_account', { p_niat: niat, p_name: name, p_email: email, p_password: password });
      if (error) throw new Error(authError(error.message));
      return this.signIn(niat, password);
    },
    async signIn(niat, password) {
      const r = await sb.auth.signInWithPassword({ email: niat.toLowerCase() + MAIL, password });
      if (r.error) throw new Error(authError(r.error.message));
      return r.data.session;
    },
    async changePassword(current, next) {
      const { data: { user } } = await sb.auth.getUser();
      const chk = await sb.auth.signInWithPassword({ email: user.email, password: current });
      if (chk.error) throw new Error(/invalid login/i.test(chk.error.message) ? 'Your current password is wrong.' : authError(chk.error.message));
      const { error } = await sb.auth.updateUser({ password: next });
      if (error) throw new Error(authError(error.message));
    },
    signOut: () => sb ? sb.auth.signOut({ scope: 'local' }) : Promise.resolve(),
    async resetPassword(niat, email, newPassword) {
      const { error } = await sb.rpc('reset_student_password', { p_niat: niat, p_email: email, p_new_password: newPassword });
      if (error) throw new Error(authError(error.message));
    },
    check: room => rpc('my_status', { p_room: room }),
    async start(room, total, locksTotal) {
      const j = await rpc('start_my_run', { p_room: room, p_total: total, p_locks_total: locksTotal });
      if (j && j.run_id) run = j.run_id;
      return j;
    },
    answer: (objectId, idx, question, correct, firstTry, tryNo) =>
      send('log_answer', { p_object_id: objectId, p_question_idx: idx, p_question: question, p_correct: correct, p_first_try: firstTry, p_try_no: tryNo }),
    update: (locksOpened, currentLock, elapsed) => send('update_run', { p_locks_opened: locksOpened, p_current_lock: currentLock, p_elapsed_sec: elapsed }),
    /* feedback after an attempt (database/add-production-rag.sql); the database adds who sent it */
    async feedback(b) {
      if (!sb) return;
      try {
        await rpc('submit_room_feedback', { p_room: b.room, p_attempt_no: b.attempt_no, p_score: b.score, p_total: b.total, p_passed: !!b.passed,
          p_timed_out: !!b.timed_out, p_elapsed_sec: b.elapsed_sec, p_rating: b.rating, p_learned: b.learned || null, p_parts: b.parts || {}, p_comment: b.comment || '' });
      } catch (e) { throw new Error(offline(e) ? 'Couldn’t send it. Check your internet and try again.' : authError(e.message)); }
    },
    async finish(elapsed) {
      if (!sb || !run) return null;
      await drained();
      try { return await rpc('finish_run', { p_run_id: run, p_elapsed_sec: elapsed }); } catch (e) { return null; }
    }
  };
})();
