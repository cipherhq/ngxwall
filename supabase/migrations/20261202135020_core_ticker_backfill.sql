-- Preserve model-produced tags, reservations, and article provenance. The one-time
-- deterministic result is separate from model output and is write-once.
alter table public.news_tags add column deterministic_tickers jsonb;
alter table public.news_tags add column deterministic_matched_at timestamptz;

create function public.news_tag_derived_once_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op<>'UPDATE' or old.deterministic_matched_at is not null or old.deterministic_tickers is not null
  or new.deterministic_matched_at is null or new.deterministic_tickers is null
  or (to_jsonb(new)-'deterministic_tickers'-'deterministic_matched_at') is distinct from (to_jsonb(old)-'deterministic_tickers'-'deterministic_matched_at') then
  raise exception 'Append-only record';
 end if;
 return new;
end $$;
revoke all on function public.news_tag_derived_once_guard() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
drop trigger news_tags_immutable on public.news_tags;
create trigger news_tags_immutable before update or delete on public.news_tags for each row execute function public.news_tag_derived_once_guard();

-- Only the server service may submit a bounded batch; no source/model text or
-- billing records are mutated. Existing labels and scores remain untouched.
create function public.news_backfill_deterministic_tickers(p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare row_item jsonb; entry jsonb; updated integer:=0; tag uuid; v_tickers jsonb;
begin
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>1000 then raise exception 'Invalid ticker backfill batch'; end if;
 for row_item in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(row_item) is distinct from 'object' or (select count(*) from jsonb_object_keys(row_item))<>2 or not(row_item ?& array['id','tickers'])
     or jsonb_typeof(row_item->'id') is distinct from 'string' or jsonb_typeof(row_item->'tickers') is distinct from 'array' or jsonb_array_length(row_item->'tickers')>12 then raise exception 'Invalid ticker backfill row';end if;
  tag:=(row_item->>'id')::uuid; v_tickers:=row_item->'tickers';
  if (select count(distinct x->>'symbol') from jsonb_array_elements(v_tickers)x)<>jsonb_array_length(v_tickers) then raise exception 'Duplicate backfill symbol';end if;
  for entry in select value from jsonb_array_elements(v_tickers) loop
   if jsonb_typeof(entry) is distinct from 'object' or (select count(*) from jsonb_object_keys(entry))<>2 or not(entry ?& array['symbol','direction'])
    or jsonb_typeof(entry->'symbol') is distinct from 'string' or jsonb_typeof(entry->'direction') is distinct from 'string'
    or entry->>'direction' not in ('up','down','neutral') or not exists(select 1 from public.market_instruments where market='NGX' and symbol=entry->>'symbol') then
    raise exception 'Invalid backfill ticker';end if;
  end loop;
  update public.news_tags set deterministic_tickers=v_tickers,deterministic_matched_at=clock_timestamp() where id=tag and deterministic_matched_at is null;
  if found then updated:=updated+1;end if;
 end loop;
 return updated;
end $$;
revoke all on function public.news_backfill_deterministic_tickers(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.news_backfill_deterministic_tickers(jsonb) to service_role;

create or replace view public.news_latest_tags with (security_invoker=true) as
 select distinct on (article_id) id,article_id,summary,impact,why,sentiment,coalesce(deterministic_tickers,tickers) as tickers,sectors,event_type,horizon,confidence,created_at
 from public.news_tags order by article_id,created_at desc,id desc;
notify pgrst,'reload schema';
