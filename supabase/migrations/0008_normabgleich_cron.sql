-- 0008_normabgleich_cron: nächtlicher Normabgleich per pg_cron und pg_net (Task 5, Nachtrag 2026-12-26).
--
-- run_norm_check() legt per start_norm_check() einen Lauf im Bereich 'nacht' an und schickt für jede
-- Quelle der Normen mit Karte außer gesetze-im-internet.de (source not like 'gii:%') einen asynchronen
-- POST an die Edge Function norm-check ({mode:'run', source, run_id}). Das Secret für den Header
-- x-cron-secret kommt zur Laufzeit aus vault.decrypted_secrets (norm_check_secret) und steht nirgends
-- im Klartext. Bundesnormen prüft die tägliche Claude-Sitzung (start_federal_check).
--
-- Cron-Jobs (UTC): norm-check-start 0 1 * * *, norm-check-finalize 45 1 * * *. Beide werden INAKTIV
-- angelegt (R11): Sie werden erst nach dem ersten Bundeslauf der Claude-Sitzung aktiviert, sonst würde
-- das 7-Tage-Sicherheitsnetz die noch nie geprüften Bundesnormen ausblenden.
--
-- Kein DROP (eine Rückfrage des Servers wäre nicht beantwortbar).

create extension if not exists pg_cron;
create extension if not exists pg_net;

create function public.run_norm_check() returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_run uuid;
  v_secret text;
  r record;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'norm_check_secret';
  if v_secret is null then raise exception 'Vault-Secret norm_check_secret fehlt'; end if;

  v_run := public.start_norm_check();

  for r in
    select distinct n.source
    from public.norms n
    where n.source not like 'gii:%'
      and exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
    order by n.source
  loop
    perform net.http_post(
      url := 'https://ncxluhrsnjvjgcbgijzr.supabase.co/functions/v1/norm-check',
      body := jsonb_build_object('mode', 'run', 'source', r.source, 'run_id', v_run),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
      timeout_milliseconds := 150000
    );
  end loop;

  return v_run;
end;
$$;

revoke execute on function public.run_norm_check() from public, anon, authenticated;
grant execute on function public.run_norm_check() to service_role;

select cron.schedule('norm-check-start', '0 1 * * *', $cmd$select public.run_norm_check()$cmd$);
select cron.schedule('norm-check-finalize', '45 1 * * *',
  $cmd$select public.finalize_norm_check(id) from public.check_runs where finished_at is null order by started_at desc limit 1$cmd$);

select cron.alter_job(jobid, active := false)
from cron.job where jobname in ('norm-check-start', 'norm-check-finalize');
