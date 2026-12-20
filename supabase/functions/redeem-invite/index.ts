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
  try { b = await req.json(); } catch { return json({ error: 'invite_invalid' }, 400); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ error: 'invite_invalid' }, 400);
  const token = typeof b.token === 'string' ? b.token.trim() : '';
  const displayName = typeof b.display_name === 'string' ? b.display_name.trim() : '';
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  const password = typeof b.password === 'string' ? b.password : '';

  if (!UUID.test(token)) return json({ error: 'invite_invalid' }, 400);
  if (password.length < 8) return json({ error: 'password_too_short' }, 400);
  if (!displayName || !email) return json({ error: 'invite_invalid' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Atomar beanspruchen, bevor der Nutzer angelegt wird.
  const { data: claimed, error: claimErr } = await db
    .from('invites').update({ used_at: new Date().toISOString() })
    .eq('token', token).is('used_at', null).select('token');
  if (claimErr) return json({ error: 'server_error' }, 500);
  if (!claimed || claimed.length === 0) {
    const { data: ex } = await db.from('invites').select('token').eq('token', token).maybeSingle();
    return json({ error: ex ? 'invite_used' : 'invite_invalid' }, 400);
  }
  const release = () => db.from('invites').update({ used_at: null, used_by: null }).eq('token', token);

  const { data: created, error: createErr } = await db.auth.admin.createUser({
    email, password, email_confirm: true,
  });
  if (createErr || !created?.user) {
    await release();
    const msg = (createErr?.message ?? '').toLowerCase();
    const code = (createErr as { code?: string } | null)?.code ?? '';
    if (code === 'email_exists' || msg.includes('already') || msg.includes('registered')) {
      return json({ error: 'email_taken' }, 400);
    }
    if (code === 'weak_password') return json({ error: 'password_too_short' }, 400);
    if (code === 'email_address_invalid' || code === 'validation_failed') return json({ error: 'invite_invalid' }, 400);
    return json({ error: 'server_error' }, 500);
  }

  const uid = created.user.id;
  const { error: profErr } = await db.from('profiles').insert({ id: uid, display_name: displayName, role: 'learner' });
  if (profErr) {
    await db.auth.admin.deleteUser(uid);
    await release();
    return json({ error: 'server_error' }, 500);
  }
  await db.from('invites').update({ used_by: uid }).eq('token', token);
  return json({ ok: true });
});
