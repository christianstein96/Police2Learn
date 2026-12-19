-- 0002_rpc: Sync und Lerntage

-- Elemente: {client_id, card_id, known, reviewed_at, box, due_on}
-- Älteste zuerst, damit auch mehrere Reviews derselben Karte in einem Batch korrekt zusammenlaufen.
create function public.sync_reviews(reviews jsonb) returns void
language plpgsql security invoker set search_path = ''
as $$
declare
  r record;
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  for r in
    select (e->>'client_id')::uuid as client_id,
           (e->>'card_id')::uuid as card_id,
           (e->>'known')::boolean as known,
           (e->>'reviewed_at')::timestamptz as reviewed_at,
           (e->>'box')::int as box,
           (e->>'due_on')::date as due_on
    from jsonb_array_elements(coalesce(reviews, '[]'::jsonb)) e
    order by (e->>'reviewed_at')::timestamptz
  loop
    insert into public.review_log(client_id, user_id, card_id, known, reviewed_at)
    values (r.client_id, uid, r.card_id, r.known, r.reviewed_at)
    on conflict (client_id) do nothing;

    insert into public.progress(user_id, card_id, box, due_on, last_reviewed_at)
    values (uid, r.card_id, r.box, r.due_on, r.reviewed_at)
    on conflict (user_id, card_id) do update
      set box = excluded.box, due_on = excluded.due_on, last_reviewed_at = excluded.last_reviewed_at
      where excluded.last_reviewed_at > public.progress.last_reviewed_at;
  end loop;
end;
$$;
revoke execute on function public.sync_reviews(jsonb) from public, anon;
grant execute on function public.sync_reviews(jsonb) to authenticated;

create function public.my_review_days() returns setof date
language sql stable security invoker set search_path = ''
as $$
  select distinct (reviewed_at at time zone 'Europe/Berlin')::date
  from public.review_log where user_id = (select auth.uid());
$$;
revoke execute on function public.my_review_days() from public, anon;
grant execute on function public.my_review_days() to authenticated;
