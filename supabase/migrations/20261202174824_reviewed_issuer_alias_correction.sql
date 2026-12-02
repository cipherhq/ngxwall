-- Additive, once-only corrections preserve both model tags and the first
-- deterministic projection. Their timestamp keeps historical reads honest.
alter table public.news_tags add column reviewed_ticker_additions jsonb;
alter table public.news_tags add column reviewed_ticker_added_at timestamptz;
alter table public.news_articles add column reviewed_ticker_additions jsonb;
alter table public.news_articles add column reviewed_ticker_added_at timestamptz;

create function public.news_reviewed_issuer_symbols(p_text text) returns text[] language sql immutable set search_path='' as $$
 select array_remove(array[
  case when p_text ~* '\mOando\M' then 'OANDO' end,
  case when p_text ~* '\m(cornerstone[[:space:]]+insurance|aiico[[:space:]]*(-|and|,)[[:space:]]*cornerstone|cornerstone[[:space:]]*(-|and|,)[[:space:]]*aiico)\M' then 'CORNERST' end
 ],null)
$$;
revoke all on function public.news_reviewed_issuer_symbols(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create or replace function public.news_reject_precomputed_insert() returns trigger language plpgsql set search_path='' as $$
begin
 if new.deterministic_tickers is not null or new.deterministic_matched_at is not null or new.reviewed_ticker_additions is not null or new.reviewed_ticker_added_at is not null then raise exception 'Derived values require backfill';end if;
 return new;
end $$;

create function public.news_reviewed_derived_guard() returns trigger language plpgsql set search_path='' as $$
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
    and new.reviewed_ticker_added_at is not null and new.reviewed_ticker_added_at>=old.deterministic_matched_at and jsonb_typeof(new.reviewed_ticker_additions)='array' and jsonb_array_length(new.reviewed_ticker_additions) between 1 and 2
    and jsonb_array_length(old.deterministic_tickers)+jsonb_array_length(new.reviewed_ticker_additions)<=12
    and (to_jsonb(new)-'reviewed_ticker_additions'-'reviewed_ticker_added_at') is not distinct from (to_jsonb(old)-'reviewed_ticker_additions'-'reviewed_ticker_added_at')
    and not exists(select 1 from jsonb_array_elements(new.reviewed_ticker_additions) x where jsonb_typeof(x)<>'object' or (select count(*) from jsonb_object_keys(x))<>2 or not(x ?& array['symbol','direction']) or jsonb_typeof(x->'symbol') is distinct from 'string' or jsonb_typeof(x->'direction') is distinct from 'string' or x->>'symbol' not in ('OANDO','CORNERST') or x->>'direction' not in ('up','down','neutral') or old.deterministic_tickers @> jsonb_build_array(jsonb_build_object('symbol',x->>'symbol')))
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
drop trigger news_tags_immutable on public.news_tags;
create trigger news_tags_immutable before update or delete on public.news_tags for each row execute function public.news_reviewed_derived_guard();
drop trigger news_articles_append_only on public.news_articles;
create trigger news_articles_append_only before update or delete on public.news_articles for each row execute function public.news_reviewed_derived_guard();

-- No caller supplies IDs, ticker values, or source text. Every addition is
-- derived from the immutable headline and its stored RSS context; at most 500
-- affected rows per table are changed per call. Direct UPDATE remains revoked.
create function public.news_repair_reviewed_issuer_aliases() returns jsonb language plpgsql security definer set search_path='' as $$
declare r record; sym text; additions jsonb; entry jsonb; article_count integer:=0; tag_count integer:=0;
begin
 for r in select a.id,a.deterministic_tickers,public.news_reviewed_issuer_symbols(a.headline||' '||coalesce(c.excerpt,'')) symbols
  from public.news_articles a left join lateral(select x.excerpt from public.news_article_contexts x where x.article_id=a.id order by x.created_at desc,x.id desc limit 1)c on true
  where a.deterministic_matched_at is not null and a.reviewed_ticker_added_at is null and jsonb_array_length(a.deterministic_tickers)<12
    and exists(select 1 from unnest(public.news_reviewed_issuer_symbols(a.headline||' '||coalesce(c.excerpt,''))) s where not a.deterministic_tickers @> jsonb_build_array(jsonb_build_object('symbol',s)))
  order by a.id limit 500 for update of a loop
  additions:='[]'::jsonb;
  foreach sym in array r.symbols loop
   if not r.deterministic_tickers @> jsonb_build_array(jsonb_build_object('symbol',sym)) and jsonb_array_length(r.deterministic_tickers)+jsonb_array_length(additions)<12 and exists(select 1 from public.market_instruments where market='NGX' and symbol=sym) then additions:=additions||jsonb_build_array(jsonb_build_object('symbol',sym,'direction','neutral'));end if;
  end loop;
  if jsonb_array_length(additions)>0 then update public.news_articles set reviewed_ticker_additions=additions,reviewed_ticker_added_at=clock_timestamp() where id=r.id;article_count:=article_count+1;end if;
 end loop;
 for r in select t.id,t.tickers,t.deterministic_tickers,public.news_reviewed_issuer_symbols(a.headline||' '||coalesce(c.excerpt,'')) symbols
  from public.news_tags t join public.news_articles a on a.id=t.article_id left join public.news_article_contexts c on c.id=t.context_id and c.article_id=a.id
  where t.deterministic_matched_at is not null and t.reviewed_ticker_added_at is null and jsonb_array_length(t.deterministic_tickers)<12
    and exists(select 1 from unnest(public.news_reviewed_issuer_symbols(a.headline||' '||coalesce(c.excerpt,''))) s where not t.deterministic_tickers @> jsonb_build_array(jsonb_build_object('symbol',s)))
  order by t.id limit 500 for update of t loop
  additions:='[]'::jsonb;
  foreach sym in array r.symbols loop
   if not r.deterministic_tickers @> jsonb_build_array(jsonb_build_object('symbol',sym)) and jsonb_array_length(r.deterministic_tickers)+jsonb_array_length(additions)<12 and exists(select 1 from public.market_instruments where market='NGX' and symbol=sym) then
    select x into entry from jsonb_array_elements(r.tickers)x where x->>'symbol'=sym and x->>'direction' in ('up','down','neutral') limit 1;
    additions:=additions||jsonb_build_array(jsonb_build_object('symbol',sym,'direction',coalesce(entry->>'direction','neutral')));entry:=null;
   end if;
  end loop;
  if jsonb_array_length(additions)>0 then update public.news_tags set reviewed_ticker_additions=additions,reviewed_ticker_added_at=clock_timestamp() where id=r.id;tag_count:=tag_count+1;end if;
 end loop;
 return jsonb_build_object('articles_updated',article_count,'tags_updated',tag_count);
end $$;
revoke all on function public.news_repair_reviewed_issuer_aliases() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.news_repair_reviewed_issuer_aliases() to service_role;

create or replace view public.news_latest_tags with (security_invoker=true) as
 select distinct on (article_id) id,article_id,summary,impact,why,sentiment,coalesce(deterministic_tickers,tickers)||coalesce(reviewed_ticker_additions,'[]'::jsonb) as tickers,sectors,event_type,horizon,confidence,created_at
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
    and (p_symbol is null or coalesce(t.tickers,coalesce(a.deterministic_tickers,'[]'::jsonb)||coalesce(a.reviewed_ticker_additions,'[]'::jsonb)) @> jsonb_build_array(jsonb_build_object('symbol',p_symbol)))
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
 return query select c.id,c.headline,c.latest_published_at,symbols from public.news_clusters c where exists(select 1 from public.news_articles a left join public.news_latest_tags t on t.article_id=a.id where a.cluster_id=c.id and(p_min_impact is null or t.impact>=p_min_impact)and exists(select 1 from jsonb_array_elements(coalesce(t.tickers,coalesce(a.deterministic_tickers,'[]'::jsonb)||coalesce(a.reviewed_ticker_additions,'[]'::jsonb)))k where k->>'symbol'=any(symbols)))order by c.latest_published_at desc,c.id asc limit p_limit+1 offset p_page*p_limit;
end$$;
notify pgrst,'reload schema';
