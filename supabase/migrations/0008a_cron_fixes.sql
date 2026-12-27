-- 0008a_cron_fixes: Review Task 5, Fix-Runde 1.
--
-- I1: norm-check-finalize schließt nur einen offenen Lauf im Bereich 'nacht', der höchstens 2 Stunden alt
-- ist (also den Lauf derselben Nacht). Ein offener Bundeslauf der Claude-Sitzung oder ein liegen gebliebener
-- alter Nachtlauf wird nie automatisch abgeschlossen. Zeitplan und active (false, R11) bleiben unverändert.
--
-- M3 (nicht umgesetzt): anon und authenticated lesen net.http_request_queue und net._http_response über
-- ein PUBLIC-Recht, das supabase_admin vergeben hat. Ein REVOKE als postgres bleibt wirkungslos (live
-- in einer zurückgerollten Transaktion geprüft); deshalb steht hier keins. Das Schema net darf nie als
-- API-Schema freigegeben werden.
--
-- Kein DROP.

select cron.alter_job(jobid,
  command := $cmd$select public.finalize_norm_check(id) from public.check_runs where finished_at is null and scope = 'nacht' and started_at > now() - interval '2 hours' order by started_at desc limit 1$cmd$)
from cron.job where jobname = 'norm-check-finalize';
