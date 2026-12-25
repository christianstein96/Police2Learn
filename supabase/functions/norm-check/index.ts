// Nächtlicher Normabgleich, eine Quelle pro Aufruf.
// POST {mode: 'run'|'probe', source: string, run_id?: uuid}, Header `x-cron-secret` = NORM_CHECK_SECRET.
// `run` schreibt je Norm eine Zeile in norm_check_results (Text und Hash nur bei `changed`), `probe` schreibt nichts.
// Karten und Normen ändert diese Funktion nie; das übernimmt finalize_norm_check.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { fetchNormBySource } from '../_shared/norms/sources.mjs';
import { classifySourceBatch } from '../_shared/norms/classify.mjs';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE = /^(kba|(gii|bayern|eu):[\w.-]+)$/;
// Gleichzeitige Abrufe je Aufruf; Dokumente einer Quelle werden über den Cache nur einmal geladen.
const CONCURRENCY = 4;
// Zeitbudget: Das Wall-Clock-Limit der Funktion liegt bei 150 s. Je Abruf 2 Versuche à 55 s plus 1 s Backoff;
// zusätzlich endet jede Norm spätestens nach DEADLINE_MS als `unchecked` mit Fehlertext, damit eine hängende
// Quelle nie zu einem abgebrochenen Aufruf ohne Antwort und ohne Ergebniszeilen führt.
const FETCH_OPTS = { tries: 2, timeoutMs: 55_000 };
const DEADLINE_MS = 120_000;

function withDeadline<T>(p: Promise<T>, deadline: number): Promise<T> {
  let timer: number | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Zeitlimit: keine Antwort der Quelle binnen ${DEADLINE_MS / 1000} s`)),
      Math.max(0, deadline - Date.now()),
    );
  });
  return Promise.race([p, expired]).finally(() => clearTimeout(timer));
}

function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

type Norm = { id: string; ref: string; text_hash: string };
type Item = { ref: string; storedHash: string; result?: { text: string; text_hash: string }; error?: Error };

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const secret = Deno.env.get('NORM_CHECK_SECRET') ?? '';
  if (!secret || !sameSecret(req.headers.get('x-cron-secret') ?? '', secret)) return json({ error: 'unauthorized' }, 401);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: 'bad_request' }, 400); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return json({ error: 'bad_request' }, 400);
  const mode = b.mode;
  const source = typeof b.source === 'string' ? b.source : '';
  const runId = typeof b.run_id === 'string' ? b.run_id : '';
  if (mode !== 'run' && mode !== 'probe') return json({ error: 'bad_mode' }, 400);
  if (!SOURCE.test(source)) return json({ error: 'bad_source' }, 400);
  if (mode === 'run' && !UUID.test(runId)) return json({ error: 'bad_run_id' }, 400);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Nur Normen mit mindestens einer verknüpften Karte.
  const { data: rows, error: loadErr } = await db
    .from('norms').select('id, ref, text_hash, card_norms!inner(norm_id)').eq('source', source);
  if (loadErr) return json({ error: 'server_error', detail: loadErr.message }, 500);
  const seen = new Set<string>();
  const norms: Norm[] = [];
  for (const r of rows ?? []) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    norms.push({ id: r.id, ref: r.ref, text_hash: r.text_hash });
  }

  // Neuer Cache je Aufruf: der Modul-Cache würde in einer warmen Funktion alte Dokumente liefern.
  const cache = new Map();
  const deadline = Date.now() + DEADLINE_MS;
  const items: Item[] = await mapPool(norms, CONCURRENCY, async (n) => {
    try {
      const result = await withDeadline(fetchNormBySource({ source, ref: n.ref }, { ...FETCH_OPTS, cache }), deadline);
      return { ref: n.ref, storedHash: n.text_hash, result };
    } catch (error) {
      return { ref: n.ref, storedHash: n.text_hash, error: error instanceof Error ? error : new Error(String(error)) };
    }
  });
  const results = classifySourceBatch(items) as Array<{ ref: string; status: string; error?: string }>;

  if (mode === 'run' && norms.length > 0) {
    const resultRows = norms.map((n, i) => {
      const r = results[i];
      const changedText = r.status === 'changed' ? items[i].result : undefined;
      return {
        run_id: runId,
        norm_id: n.id,
        status: r.status,
        new_text: changedText?.text ?? null,
        new_hash: changedText?.text_hash ?? null,
        error: r.error ?? null,
      };
    });
    const { error: writeErr } = await db.from('norm_check_results').upsert(resultRows, { onConflict: 'run_id,norm_id' });
    if (writeErr) return json({ error: 'server_error', detail: writeErr.message }, 500);
  }

  return json({
    source,
    results: results.map((r) => (r.error ? { ref: r.ref, status: r.status, error: r.error } : { ref: r.ref, status: r.status })),
  });
});
