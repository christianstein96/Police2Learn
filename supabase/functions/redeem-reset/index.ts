import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: 'reset_invalid' }, 400); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ error: 'reset_invalid' }, 400);
  const token = typeof b.token === 'string' ? b.token.trim() : '';
  const password = typeof b.password === 'string' ? b.password : '';

  if (!UUID.test(token)) return json({ error: 'reset_invalid' }, 400);
  if (password.length < 8) return json({ error: 'password_too_short' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: row } = await db.from('password_resets').select('token, user_id, expires_at, used_at')
    .eq('token', token).maybeSingle();
  if (!row) return json({ error: 'reset_invalid' }, 400);
  if (row.used_at) return json({ error: 'reset_used' }, 400);
  if (new Date(row.expires_at).getTime() <= Date.now()) return json({ error: 'reset_expired' }, 400);

  // Atomar beanspruchen (Ablauf erneut in der Bedingung).
  const nowIso = new Date().toISOString();
  const { data: claimed, error: claimErr } = await db.from('password_resets')
    .update({ used_at: nowIso }).eq('token', token).is('used_at', null).gt('expires_at', nowIso)
    .select('user_id');
  if (claimErr) return json({ error: 'server_error' }, 500);
  if (!claimed || claimed.length === 0) return json({ error: 'reset_used' }, 400);

  const { error: updErr } = await db.auth.admin.updateUserById(claimed[0].user_id, { password });
  if (updErr) {
    await db.from('password_resets').update({ used_at: null }).eq('token', token);
    if ((updErr as { code?: string }).code === 'weak_password') return json({ error: 'password_too_short' }, 400);
    return json({ error: 'server_error' }, 500);
  }
  return json({ ok: true });
});
