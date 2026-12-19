// HTTP-Smoke-Test der Edge Functions. Phase 1: node scripts/smoke.mjs
// Danach supabase/tests/smoke_phase2.sql ausführen, dann: node scripts/smoke.mjs phase2
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.production', import.meta.url), 'utf8')
    .split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
);
const URL_ = env.VITE_SUPABASE_URL;
const KEY = env.VITE_SUPABASE_ANON_KEY;
const INV_ADMIN = '00000000-0000-4000-8000-0000000000a1';
const INV_LEARNER = '00000000-0000-4000-8000-0000000000a2';
const RESET = '00000000-0000-4000-8000-0000000000b1';
const ADMIN = { email: 'smoke-admin@example.test', pw: 'smoke-pass-1234' };
const LEARNER = { email: 'smoke-learner@example.test', pw: 'smoke-pass-1234', pw2: 'smoke-new-5678' };

let failed = 0;
const check = (name, ok, info = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : ' ' + info}`);
  if (!ok) failed++;
};
async function fn(name, body, jwt) {
  try {
    const r = await fetch(`${URL_}/functions/v1/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: KEY, authorization: `Bearer ${jwt ?? KEY}` },
      body: JSON.stringify(body),
    });
    let j = null;
    try { j = await r.json(); } catch {}
    return { status: r.status, body: j };
  } catch (e) { return { status: 0, body: { error: String(e) } }; }
}
async function login(email, password) {
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { 'content-type': 'application/json', apikey: KEY },
    body: JSON.stringify({ email, password }),
  });
  const j = await r.json();
  return r.ok ? j.access_token : null;
}

async function phase1() {
  let r = await fn('redeem-invite', { token: INV_ADMIN, display_name: 'Smoke Admin', email: ADMIN.email, password: 'short' });
  check('password_too_short', r.status === 400 && r.body?.error === 'password_too_short', JSON.stringify(r));
  r = await fn('redeem-invite', { token: 'nope', display_name: 'X', email: 'x@example.test', password: 'long-enough-1' });
  check('invite_invalid', r.status === 400 && r.body?.error === 'invite_invalid', JSON.stringify(r));
  r = await fn('redeem-invite', { token: INV_ADMIN, display_name: 'Smoke Admin', email: ADMIN.email, password: ADMIN.pw });
  check('redeem admin invite', r.status === 200 && r.body?.ok === true, JSON.stringify(r));
  r = await fn('redeem-invite', { token: INV_LEARNER, display_name: 'Smoke Learner', email: LEARNER.email, password: LEARNER.pw });
  check('redeem learner invite', r.status === 200 && r.body?.ok === true, JSON.stringify(r));
  check('login admin', !!(await login(ADMIN.email, ADMIN.pw)));
  check('login learner', !!(await login(LEARNER.email, LEARNER.pw)));
  r = await fn('redeem-invite', { token: INV_ADMIN, display_name: 'Again', email: 'again@example.test', password: 'long-enough-1' });
  check('second use -> invite_used', r.status === 400 && r.body?.error === 'invite_used', JSON.stringify(r));
}

async function phase2() {
  let r = await fn('redeem-reset', { token: RESET, password: 'short' });
  check('reset password_too_short', r.status === 400 && r.body?.error === 'password_too_short', JSON.stringify(r));
  r = await fn('redeem-reset', { token: 'nope', password: LEARNER.pw2 });
  check('reset_invalid', r.status === 400 && r.body?.error === 'reset_invalid', JSON.stringify(r));
  r = await fn('redeem-reset', { token: RESET, password: LEARNER.pw2 });
  check('redeem reset', r.status === 200, JSON.stringify(r));
  check('login new password', !!(await login(LEARNER.email, LEARNER.pw2)));
  check('old password rejected', !(await login(LEARNER.email, LEARNER.pw)));
  r = await fn('redeem-reset', { token: RESET, password: LEARNER.pw2 });
  check('second reset -> reset_used', r.status === 400 && r.body?.error === 'reset_used', JSON.stringify(r));

  const lj = await login(LEARNER.email, LEARNER.pw2);
  const aj = await login(ADMIN.email, ADMIN.pw);
  const lid = JSON.parse(Buffer.from(lj.split('.')[1], 'base64url')).sub;
  const aid = JSON.parse(Buffer.from(aj.split('.')[1], 'base64url')).sub;
  r = await fn('admin-delete-user', { user_id: aid }, lj);
  check('learner delete -> 403', r.status === 403, JSON.stringify(r));
  r = await fn('admin-delete-user', { user_id: aid }, aj);
  check('admin self-delete -> 400', r.status === 400 && r.body?.error === 'cannot_delete_self', JSON.stringify(r));
  r = await fn('admin-delete-user', { user_id: lid }, aj);
  check('admin delete learner -> 200', r.status === 200, JSON.stringify(r));
  check('deleted learner cannot login', !(await login(LEARNER.email, LEARNER.pw2)));
}

await (process.argv[2] === 'phase2' ? phase2() : phase1());
console.log(failed ? `${failed} FAILED` : 'ALL OK');
process.exit(failed ? 1 : 0);
