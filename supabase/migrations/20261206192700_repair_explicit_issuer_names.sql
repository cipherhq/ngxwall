create or replace function public.news_reviewed_issuer_symbols(p_text text) returns text[] language sql immutable set search_path='' as $$
 select array_remove(array[
  case when p_text ~* '\mDangote[[:space:]]+(Petroleum[[:space:]]+)?Refinery\M' then 'DANGREF' end,
  case when p_text ~* '\mHoneywell[[:space:]]+Flour[[:space:]]+Mills?\M' then 'HONYFLOUR' end,
  case when p_text ~* '\mOando\M' then 'OANDO' end,
  case when p_text ~* '\m(cornerstone[[:space:]]+insurance|aiico[[:space:]]*(-|and|,)[[:space:]]*cornerstone|cornerstone[[:space:]]*(-|and|,)[[:space:]]*aiico)\M' then 'CORNERST' end
 ],null)
$$;
revoke all on function public.news_reviewed_issuer_symbols(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create or replace function public.news_reviewed_derived_guard() returns trigger language plpgsql set search_path='' as $$
declare supported text[];
begin
 if tg_op<>'UPDATE' then if tg_table_name='news_articles' then raise exception 'News provenance is append only';else raise exception 'Append-only record';end if;end if;
 -- Original backfill remains write-once, with no supplied corrections.
 if old.deterministic_matched_at is null and old.deterministic_tickers is null and new.deterministic_matched_at is not null and new.deterministic_tickers is not null
    and old.reviewed_ticker_additions is null and old.reviewed_ticker_added_at is null and new.reviewed_ticker_additions is null and new.reviewed_ticker_added_at is null
    and (to_jsonb(new)-'deterministic_tickers'-'deterministic_matched_at') is not distinct from (to_jsonb(old)-'deterministic_tickers'-'deterministic_matched_at') then return new;end if;
 -- Only a single additive reviewed correction is allowed; all old fields,
 -- including the initial derived array and timestamp, remain unchanged.
 if old.deterministic_matched_at is not null and old.deterministic_tickers is not null and old.reviewed_ticker_additions is null and old.reviewed_ticker_added_at is null
    and new.reviewed_ticker_added_at is not null and new.reviewed_ticker_added_at>=old.deterministic_matched_at and jsonb_typeof(new.reviewed_ticker_additions)='array' and jsonb_array_length(new.reviewed_ticker_additions) between 1 and 4
    and jsonb_array_length(old.deterministic_tickers)+jsonb_array_length(new.reviewed_ticker_additions)<=12
    and (to_jsonb(new)-'reviewed_ticker_additions'-'reviewed_ticker_added_at') is not distinct from (to_jsonb(old)-'reviewed_ticker_additions'-'reviewed_ticker_added_at')
    and not exists(select 1 from jsonb_array_elements(new.reviewed_ticker_additions) x where jsonb_typeof(x)<>'object' or (select count(*) from jsonb_object_keys(x))<>2 or not(x ?& array['symbol','direction']) or jsonb_typeof(x->'symbol') is distinct from 'string' or jsonb_typeof(x->'direction') is distinct from 'string' or x->>'symbol' not in ('OANDO','CORNERST','HONYFLOUR','DANGREF') or x->>'direction' not in ('up','down','neutral') or old.deterministic_tickers @> jsonb_build_array(jsonb_build_object('symbol',x->>'symbol')))
    and (select count(distinct x->>'symbol') from jsonb_array_elements(new.reviewed_ticker_additions)x)=jsonb_array_length(new.reviewed_ticker_additions) then
  if tg_table_name='news_tags' then
   select public.news_reviewed_issuer_symbols(a.headline||' '||coalesce(c.excerpt,'')) into supported from public.news_articles a left join public.news_article_contexts c on c.id=old.context_id and c.article_id=a.id where a.id=old.article_id;
   if exists(select 1 from jsonb_array_elements(new.reviewed_ticker_additions) x where x->>'direction' is distinct from coalesce((select o->>'direction' from jsonb_array_elements(old.tickers)o where o->>'symbol'=x->>'symbol' and o->>'direction' in ('up','down','neutral') limit 1),'neutral')) then raise exception 'Append-only record';end if;
  else
   select public.news_reviewed_issuer_symbols(old.headline||' '||coalesce(c.excerpt,'')) into supported from (select 1) seed left join lateral(select x.excerpt from public.news_article_contexts x where x.article_id=old.id order by x.created_at desc,x.id desc limit 1)c on true;
   if exists(select 1 from jsonb_array_elements(new.reviewed_ticker_additions)x where x->>'direction'<>'neutral') then raise exception 'News provenance is append only';end if;
  end if;
  if exists(select 1 from jsonb_array_elements(new.reviewed_ticker_additions)x where not coalesce((x->>'symbol')=any(supported),false) or not exists(select 1 from public.market_instruments i where i.market='NGX' and i.symbol=x->>'symbol')) then if tg_table_name='news_articles' then raise exception 'News provenance is append only';else raise exception 'Append-only record';end if;end if;
  return new;
 end if;
 if tg_table_name='news_articles' then raise exception 'News provenance is append only';else raise exception 'Append-only record';end if;
end $$;
revoke all on function public.news_reviewed_derived_guard() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
