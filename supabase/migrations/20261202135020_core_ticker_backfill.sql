-- Preserve model-produced tags, reservations, and article provenance. The one-time
-- deterministic result is separate from model output and is write-once.
alter table public.news_tags add column deterministic_tickers jsonb;
alter table public.news_tags add column deterministic_matched_at timestamptz;
alter table public.news_articles add column deterministic_tickers jsonb;
alter table public.news_articles add column deterministic_matched_at timestamptz;

-- Existing UPDATE grants were already ineffective because articles are append
-- only. Keep service-role writes on original rows closed; the validated RPC is
-- the sole route to the separate write-once projection.
revoke update on public.news_articles from service_role;
create function public.news_reject_precomputed_insert() returns trigger language plpgsql set search_path='' as $$
begin
 if new.deterministic_tickers is not null or new.deterministic_matched_at is not null then raise exception 'Derived values require backfill';end if;
 return new;
end $$;
revoke all on function public.news_reject_precomputed_insert() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create trigger news_article_no_derived_insert before insert on public.news_articles for each row execute function public.news_reject_precomputed_insert();
create trigger news_tag_no_derived_insert before insert on public.news_tags for each row execute function public.news_reject_precomputed_insert();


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
-- Article provenance stays immutable; only the separate derived projection
-- may be written once, through the service-only bounded backfill function.
create or replace function public.news_reject_article_mutation() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op<>'UPDATE' or old.deterministic_matched_at is not null or old.deterministic_tickers is not null
  or new.deterministic_matched_at is null or new.deterministic_tickers is null
  or (to_jsonb(new)-'deterministic_tickers'-'deterministic_matched_at') is distinct from (to_jsonb(old)-'deterministic_tickers'-'deterministic_matched_at') then raise exception 'News provenance is append only'; end if;
 return new;
end $$;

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


create function public.news_backfill_deterministic_articles(p_rows jsonb) returns integer language plpgsql security definer set search_path='' as $$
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
  update public.news_articles set deterministic_tickers=v_tickers,deterministic_matched_at=clock_timestamp() where id=tag and deterministic_matched_at is null;
  if found then updated:=updated+1;end if;
 end loop;
 return updated;
end $$;
revoke all on function public.news_backfill_deterministic_articles(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.news_backfill_deterministic_articles(jsonb) to service_role;

create or replace view public.news_latest_tags with (security_invoker=true) as
 select distinct on (article_id) id,article_id,summary,impact,why,sentiment,coalesce(deterministic_tickers,tickers) as tickers,sectors,event_type,horizon,confidence,created_at
 from public.news_tags order by article_id,created_at desc,id desc;
create or replace function public.news_filtered_clusters(p_type text,p_min_impact integer,p_symbol text,p_page integer,p_limit integer)
returns table(id uuid,headline text,latest_published_at timestamptz)
language plpgsql stable security invoker set search_path='' as $$
begin
 if (p_type is not null and p_type not in ('news','filing','macro','world','social')) or
    (p_min_impact is not null and p_min_impact not between 1 and 5) or
    (p_symbol is not null and p_symbol !~ '^[A-Z0-9][A-Z0-9.-]{0,19}$') or
    p_page is null or p_page not between 0 and 9998 or p_limit is null or p_limit not between 1 and 50 then
  raise exception 'Invalid news query';
 end if;
 return query
 select c.id,c.headline,c.latest_published_at
 from public.news_clusters c
 where exists (
  select 1 from public.news_articles a
  join public.news_sources s on s.id=a.source_id
  left join public.news_latest_tags t on t.article_id=a.id
  where a.cluster_id=c.id
    and (p_type is null or s.source_type=p_type)
    and (p_min_impact is null or t.impact>=p_min_impact)
    and (p_symbol is null or coalesce(t.tickers,a.deterministic_tickers,'[]'::jsonb) @> jsonb_build_array(jsonb_build_object('symbol',p_symbol)))
 )
 order by c.latest_published_at desc,c.id asc
 limit p_limit+1 offset p_page*p_limit;
end $$;
create or replace function public.portfolio_news_clusters(p_actor uuid,p_min_impact integer,p_page integer,p_limit integer)
returns table(id uuid,headline text,latest_published_at timestamptz,held_symbols text[])language plpgsql stable security definer set search_path=''as $$
declare symbols text[];begin
 perform public.portfolio_check_bound(p_actor);
 if(p_min_impact is not null and p_min_impact not between 1 and 5)or p_page is null or p_page not between 0 and 9998 or p_limit is null or p_limit not between 1 and 50 then raise exception 'Invalid holdings news query';end if;
 select coalesce(array_agg(h.symbol),'{}')into symbols from public.portfolio_holding_revisions h where h.user_id=p_actor and h.quantity>0 and not exists(select 1 from public.portfolio_holding_revisions n where n.previous_id=h.id);
 return query select c.id,c.headline,c.latest_published_at,symbols from public.news_clusters c where exists(select 1 from public.news_articles a left join public.news_latest_tags t on t.article_id=a.id where a.cluster_id=c.id and(p_min_impact is null or t.impact>=p_min_impact)and exists(select 1 from jsonb_array_elements(coalesce(t.tickers,a.deterministic_tickers,'[]'::jsonb))k where k->>'symbol'=any(symbols)))order by c.latest_published_at desc,c.id asc limit p_limit+1 offset p_page*p_limit;
end$$;
notify pgrst,'reload schema';
