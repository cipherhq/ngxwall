-- Bounded RSS evidence and one admitted attempt per fixed policy version.
-- Existing billing/tag rows remain immutable; prices and financial caps unchanged.
create table public.news_article_contexts (
 id uuid primary key default gen_random_uuid(),
 article_id uuid not null references public.news_articles(id),
 market text not null default 'NGX' check(market='NGX'), currency text not null default 'NGN' check(currency='NGN'),
 excerpt text not null check(length(excerpt) between 1 and 500 and excerpt !~ '[[:cntrl:]]' and excerpt !~ '<[^>]*>'),
 created_at timestamptz not null default clock_timestamp(),
 unique(article_id,excerpt)
);
alter table public.news_article_contexts enable row level security;
create index news_article_context_latest_idx on public.news_article_contexts(article_id,created_at desc,id desc);
create trigger news_article_context_immutable before update or delete on public.news_article_contexts for each row execute function public.llm_immutable();

create table public.news_tag_quality_campaigns (
 policy_version text primary key check(policy_version='rss-context-v2'),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 owner_id uuid not null references public.app_allowlist(user_id),
 cutoff_at timestamptz not null
);
alter table public.news_tag_quality_campaigns enable row level security;
create index news_tag_quality_owner_idx on public.news_tag_quality_campaigns(owner_id);
create trigger news_tag_quality_campaign_immutable before update or delete on public.news_tag_quality_campaigns for each row execute function public.llm_immutable();
create table public.news_tag_quality_cohort (
 policy_version text not null references public.news_tag_quality_campaigns(policy_version),
 article_id uuid not null references public.news_articles(id),
 cluster_id uuid not null references public.news_clusters(id),
 context_id uuid references public.news_article_contexts(id),
 before_tag_id uuid references public.news_tags(id),
 before_has_sectors boolean not null,before_has_tickers boolean not null,
 primary key(policy_version,article_id)
);
alter table public.news_tag_quality_cohort enable row level security;
create index news_tag_quality_article_idx on public.news_tag_quality_cohort(article_id);
create index news_tag_quality_cluster_idx on public.news_tag_quality_cohort(cluster_id);
create index news_tag_quality_context_idx on public.news_tag_quality_cohort(context_id) where context_id is not null;
create index news_tag_quality_tag_idx on public.news_tag_quality_cohort(before_tag_id) where before_tag_id is not null;
create trigger news_tag_quality_cohort_immutable before update or delete on public.news_tag_quality_cohort for each row execute function public.llm_immutable();

alter table public.llm_reservations add column policy_version text not null default 'headline-v1' check(policy_version in ('headline-v1','rss-context-v2'));
alter table public.llm_reservations add column context_id uuid references public.news_article_contexts(id);
create index llm_reservation_context_idx on public.llm_reservations(context_id) where context_id is not null;
alter table public.news_tags add column policy_version text not null default 'headline-v1' check(policy_version in ('headline-v1','rss-context-v2'));
alter table public.news_tags add column context_id uuid references public.news_article_contexts(id);
create index news_tag_context_idx on public.news_tags(context_id) where context_id is not null;
create table public.news_tag_policy_attempts (
 article_id uuid not null references public.news_articles(id),
 policy_version text not null check(policy_version='rss-context-v2'),
 reservation_id uuid not null unique references public.llm_reservations(id),
 primary key(article_id,policy_version)
);
alter table public.news_tag_policy_attempts enable row level security;
create trigger news_tag_policy_attempt_immutable before update or delete on public.news_tag_policy_attempts for each row execute function public.llm_immutable();
revoke all on public.news_article_contexts,public.news_tag_quality_campaigns,public.news_tag_quality_cohort,public.news_tag_policy_attempts from public,anon,authenticated,service_role;
grant select on public.news_article_contexts,public.news_tag_quality_campaigns,public.news_tag_quality_cohort,public.news_tag_policy_attempts to service_role;

-- New old-format source/reservation admissions stop immediately. In-flight
-- old source leases can still finish; unchanged money settlement remains live.
create or replace function public.news_claim_source(p_source text) returns uuid language sql security definer set search_path='' as $$ select null::uuid $$;
create or replace function public.llm_reserve(p_article uuid,p_provider text,p_model text,p_version text) returns uuid language sql security definer set search_path='' as $$ select null::uuid $$;
alter table public.news_sources add column context_generation integer not null default 0 check(context_generation in (0,1));

create function public.news_claim_source_context(p_source text) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.news_sources%rowtype; token uuid;
begin
 select * into s from public.news_sources where id=p_source and enabled and readiness='ready' and next_poll_at<=clock_timestamp() and (lease_token is null or lease_expires_at<=clock_timestamp()) for update;
 if not found then return null;end if;
 token:=gen_random_uuid();
 update public.news_sources set lease_token=token,lease_expires_at=clock_timestamp()+interval '60 seconds',next_poll_at=clock_timestamp()+interval '30 minutes',
  etag=case when context_generation=0 then null else etag end,last_modified=case when context_generation=0 then null else last_modified end,context_generation=1
 where id=p_source returning * into s;
 return jsonb_build_object('token',token,'etag',s.etag,'last_modified',s.last_modified,'generation',s.context_generation);
end $$;
create function public.news_finish_source_context(p_source text,p_token uuid,p_records jsonb,p_not_modified boolean,p_etag text,p_last_modified text,p_rejected integer) returns integer
language plpgsql security definer set search_path='' as $$
declare item jsonb; stripped jsonb; inserted integer; aid uuid;
begin
 perform 1 from public.news_sources where id=p_source and enabled and readiness='ready' and context_generation=1 and lease_token=p_token and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'Stale context source lease';end if;
 if p_records is null or jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records)>200 then raise exception 'Invalid context records';end if;
 for item in select value from jsonb_array_elements(p_records) loop
  if jsonb_typeof(item) is distinct from 'object' or (select count(*) from jsonb_object_keys(item))<>6 or not item ?& array['headline','url','publishedAt','normalizedHeadline','itemKey','excerpt'] then raise exception 'Invalid context fields';end if;
  if item->'excerpt'<>'null'::jsonb and (jsonb_typeof(item->'excerpt') is distinct from 'string' or length(item->>'excerpt') not between 1 and 500 or item->>'excerpt'~'[[:cntrl:]]' or item->>'excerpt'~'<[^>]*>') then raise exception 'Invalid bounded context';end if;
 end loop;
 select coalesce(jsonb_agg(value-'excerpt'),'[]'::jsonb) into stripped from jsonb_array_elements(p_records);
 inserted:=public.news_finish_source(p_source,p_token,stripped,p_not_modified,p_etag,p_last_modified,p_rejected);
 -- Match complete stored publication identity, never just a similar headline.
 for item in select value from jsonb_array_elements(p_records) loop
  if item->'excerpt'='null'::jsonb then continue;end if;
  select a.id into aid from public.news_articles a where a.source_id=p_source and a.url=item->>'url' and a.item_key=item->>'itemKey'
    and a.published_at=(item->>'publishedAt')::timestamptz
    and btrim(lower(regexp_replace(normalize(a.headline,NFKC),'[[:space:]]+',' ','g')))=item->>'normalizedHeadline'
    and btrim(lower(regexp_replace(normalize(item->>'headline',NFKC),'[[:space:]]+',' ','g')))=item->>'normalizedHeadline';
  if aid is null then continue;end if;
  insert into public.news_article_contexts(article_id,excerpt) values(aid,item->>'excerpt') on conflict(article_id,excerpt) do nothing;
 end loop;
 return inserted;
end $$;

create function public.news_start_quality_pass(p_actor uuid) returns boolean language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz;
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_actor and role='owner' and status='active') then raise exception 'Owner required';end if;
 perform 1 from public.llm_settings where id for update;
 if exists(select 1 from public.news_tag_quality_campaigns where policy_version='rss-context-v2') then return false;end if;
 if exists(select 1 from public.llm_reservations where state in ('reserved','uncertain')) then raise exception 'Drain or reconcile prior usage before capturing the cohort';end if;
 perform pg_advisory_xact_lock(hashtextextended('ngxwall-news-cluster',0));
 cutoff:=clock_timestamp();
 insert into public.news_tag_quality_campaigns(policy_version,owner_id,cutoff_at) values('rss-context-v2',p_actor,cutoff);
 insert into public.news_tag_quality_cohort(policy_version,article_id,cluster_id,context_id,before_tag_id,before_has_sectors,before_has_tickers)
 select 'rss-context-v2',a.id,a.cluster_id,c.id,t.id,coalesce(jsonb_array_length(t.sectors)>0,false),coalesce(jsonb_array_length(t.tickers)>0,false)
 from public.news_articles a left join lateral(select x.id from public.news_article_contexts x where x.article_id=a.id order by x.created_at desc,x.id desc limit 1)c on true
 left join lateral(select x.id,x.sectors,x.tickers from public.news_tags x where x.article_id=a.id order by x.created_at desc,x.id desc limit 1)t on true
 where a.first_seen_at<=cutoff and a.market='NGX' and a.currency='NGN';
 return true;
end $$;
create function public.news_quality_pending_article() returns table(id uuid,headline text,excerpt text,source_name text,source_type text,published_at timestamptz,context_id uuid)
language sql stable security definer set search_path='' as $$
 select a.id,a.headline,c.excerpt,s.name,s.source_type,a.published_at,c.id
 from public.news_articles a join public.news_sources s on s.id=a.source_id
 left join lateral(select x.id,x.excerpt from public.news_article_contexts x where x.article_id=a.id order by x.created_at desc,x.id desc limit 1)c on true
 where exists(select 1 from public.news_tag_quality_campaigns where policy_version='rss-context-v2')
 and a.market='NGX' and a.currency='NGN' and a.published_at<=clock_timestamp()
 and not exists(select 1 from public.news_tag_policy_attempts q where q.article_id=a.id and q.policy_version='rss-context-v2')
 and not exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=a.id and r.state<>'settled')
 order by (exists(select 1 from public.news_tag_quality_cohort q where q.article_id=a.id and q.policy_version='rss-context-v2')) desc,a.first_seen_at,a.id limit 1
$$;
create function public.llm_reserve_quality(p_article uuid,p_provider text,p_model text,p_version text,p_policy_version text,p_context_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; expired boolean; latest_context uuid;
begin
 select * into settings from public.llm_settings where id for update;
 if not found or settings.safety_paused or p_policy_version is distinct from 'rss-context-v2' or not exists(select 1 from public.news_tag_quality_campaigns where policy_version='rss-context-v2') then return null; end if;
 -- One global settings lock serializes reserve/settle/cap/reconciliation.
 select exists(select 1 from public.llm_reservations where state='uncertain' or (state='reserved' and lease_expires_at<=clock_timestamp())) into expired;
 if expired then
  update public.llm_reservations set state='uncertain' where state='reserved' and lease_expires_at<=clock_timestamp();
  update public.llm_settings set safety_paused=true where id;
  -- An alert outage must never undo the durable financial safety fence.
  begin
   insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM usage is uncertain. Tagging is paused until owner reconciliation.');
  exception when others then
   raise warning 'LLM uncertainty alert persistence failed';
  end;
  return null;
 end if;
 if clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz or p_version not in ('2026-11-29-standard','2026-11-29-claude55') then return null; end if;
 if p_model in ('claude-haiku-5-5','claude-sonnet-5-5') and p_version<>'2026-11-29-claude55' then return null;end if;
 maximum:=public.llm_cost_micro(p_provider,p_model,case when p_provider='openai' then 1047576 when p_model in ('claude-haiku-5-5','claude-sonnet-5-5') then 1000000 else 200000 end,1600,0);
 if not exists(select 1 from public.news_articles where id=p_article and market='NGX' and currency='NGN' and published_at<=clock_timestamp()) or exists(select 1 from public.news_tag_policy_attempts where article_id=p_article and policy_version=p_policy_version) then return null; end if;
 select id into latest_context from public.news_article_contexts where article_id=p_article order by created_at desc,id desc limit 1;
 if latest_context is distinct from p_context_id then return null;end if;
 if exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=p_article and r.state<>'settled') then return null; end if;
 current_day:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 insert into public.llm_days(wat_day) values(current_day) on conflict do nothing;
 select * into day from public.llm_days where wat_day=current_day for update;
 if day.paused then return null; end if;
 if day.committed_micro+day.reserved_micro+maximum>settings.daily_cap_micro then
  update public.llm_days set paused=true where wat_day=current_day;
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','The daily LLM budget cannot admit another maximum-cost request. Tagging is paused.');
  return null;
 end if;
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state,policy_version,context_id) values(p_article,current_day,p_provider,p_model,p_version,maximum,'reserved',p_policy_version,p_context_id) returning id into token;
 insert into public.news_tag_policy_attempts(article_id,policy_version,reservation_id) values(p_article,p_policy_version,token);
 insert into public.news_tag_jobs(article_id,reservation_id) values(p_article,token) on conflict(article_id) do update set reservation_id=excluded.reservation_id,next_attempt_at=clock_timestamp();
 update public.llm_days set reserved_micro=reserved_micro+maximum where wat_day=current_day;
 if (day.committed_micro+day.reserved_micro+maximum)*5>=settings.daily_cap_micro*4 and not day.alerted_80 then
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM exposure has reached 80% of the daily budget.');
  update public.llm_days set alerted_80=true where wat_day=current_day;
 end if;
 if day.committed_micro+day.reserved_micro+maximum>=settings.daily_cap_micro then
  update public.llm_days set paused=true where wat_day=current_day;
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','The daily LLM budget is fully reserved or spent. Tagging is paused.');
 end if;
 return token;
end $$;

create or replace function public.llm_settle(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_tag jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; actual bigint; valid boolean:=false; t jsonb; s jsonb;
begin
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation for update;
 if not found then raise exception 'Unknown reservation'; end if;
 if r.state='settled' then return false; end if;
 actual:=public.llm_cost_micro(r.provider,r.model,p_input,p_output,p_cached);
 if actual>r.maximum_micro or length(p_request) not between 1 and 200 then raise exception 'Unmeasurable usage'; end if;
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(r.id,p_input,p_output,p_cached,actual,p_request);
 update public.llm_days set reserved_micro=reserved_micro-r.maximum_micro,committed_micro=committed_micro+actual where wat_day=r.wat_day;
 update public.llm_reservations set state='settled' where id=r.id;
 update public.news_tag_jobs set next_attempt_at=clock_timestamp()+interval '30 minutes' where article_id=r.article_id and reservation_id=r.id;
 if p_tag is not null and r.lease_expires_at>clock_timestamp() and exists(select 1 from public.news_tag_jobs where article_id=r.article_id and reservation_id=r.id) then
  -- Defensive schema/universe validation, in addition to application validation.
  valid:=jsonb_typeof(p_tag)='object' and (select count(*) from jsonb_object_keys(p_tag))=10 and p_tag->>'article_id'=r.article_id::text
    and (p_tag-'article_id'-'summary'-'why'-'tickers'-'sectors'-'event_type'-'sentiment'-'impact'-'horizon'-'confidence')='{}'::jsonb;
  if valid is distinct from true then raise exception 'Invalid tag'; end if;
  if jsonb_typeof(p_tag->'tickers') is distinct from 'array' or jsonb_typeof(p_tag->'sectors') is distinct from 'array' then raise exception 'Invalid tag'; end if;
  for t in select value from jsonb_array_elements(p_tag->'tickers') loop
   if jsonb_typeof(t) is distinct from 'object' or (select count(*) from jsonb_object_keys(t))<>2 or not t ?& array['symbol','direction'] or jsonb_typeof(t->'symbol') is distinct from 'string' or jsonb_typeof(t->'direction') is distinct from 'string' or coalesce(t->>'direction' not in ('up','down','neutral'),true) or not exists(select 1 from public.market_instruments where market='NGX' and symbol=t->>'symbol') then raise exception 'Unknown ticker'; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_tag->'tickers'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_tag->'tickers')) then raise exception 'Duplicate ticker'; end if;
  for s in select value from jsonb_array_elements(p_tag->'sectors') loop
   if jsonb_typeof(s) is distinct from 'string' or coalesce(not (s#>>'{}')=any(array['Banking','Telecom','Oil & gas','Industrial goods','Consumer goods','Agriculture','Insurance','Financial services','Healthcare','Real estate','Macro']),true) then raise exception 'Unknown sector'; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_tag->'sectors'))<>(select count(distinct value) from jsonb_array_elements(p_tag->'sectors')) then raise exception 'Duplicate sector';end if;
  if r.policy_version='rss-context-v2' and not exists(select 1 from public.news_tag_policy_attempts where article_id=r.article_id and policy_version=r.policy_version and reservation_id=r.id) then raise exception 'Policy admission required';end if;
  insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,policy_version,context_id)
  values(r.article_id,r.id,p_tag->>'summary',p_tag->>'why',p_tag->'tickers',p_tag->'sectors',p_tag->>'event_type',(p_tag->>'sentiment')::numeric,(p_tag->>'impact')::integer,(p_tag->>'horizon')::integer,(p_tag->>'confidence')::numeric,r.policy_version,r.context_id);
  return true;
 end if;
 return false;
end $$;

create function public.news_quality_status(p_actor uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cutoff timestamptz; result jsonb;
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_actor and role='owner' and status='active') then raise exception 'Owner required';end if;
 select cutoff_at into cutoff from public.news_tag_quality_campaigns where policy_version='rss-context-v2';
 with rows as (
  select c.*,t.id as after_tag_id,coalesce(jsonb_array_length(t.sectors)>0,false) as after_sectors,coalesce(jsonb_array_length(t.tickers)>0,false) as after_tickers,
   a.reservation_id,r.state,r.lease_expires_at,r.context_id as used_context,p.id as published_tag_id
  from public.news_tag_quality_cohort c
  left join lateral(select x.id,x.sectors,x.tickers from public.news_tags x where x.article_id=c.article_id order by x.created_at desc,x.id desc limit 1)t on true
  left join public.news_tag_policy_attempts a on a.article_id=c.article_id and a.policy_version=c.policy_version
  left join public.llm_reservations r on r.id=a.reservation_id
  left join public.news_tags p on p.reservation_id=r.id
  where c.policy_version='rss-context-v2'
 ), stories as (
  select cluster_id,bool_or(before_has_sectors) as bs,bool_or(before_has_tickers) as bt,bool_or(after_sectors) as a_s,bool_or(after_tickers) as a_t
  from rows group by cluster_id
 )
 select jsonb_build_object('started',cutoff is not null,'version','rss-context-v2','cutoff',cutoff,
  'totalArticles',count(*),'totalStories',(select count(*) from stories),
  'attempted',count(reservation_id),'remaining',count(*)-count(reservation_id),
  'valid',count(published_tag_id),'invalid',count(*) filter(where state='settled' and published_tag_id is null),
  'uncertain',count(*) filter(where state='uncertain' or (state='reserved' and lease_expires_at<=clock_timestamp())),
  'inFlight',count(*) filter(where state='reserved' and lease_expires_at>clock_timestamp()),
  'completed',cutoff is not null and count(*)=count(reservation_id) and count(*) filter(where state is distinct from 'settled')=0,
  'contextArticles',count(context_id),'contextUsedArticles',count(used_context),
  'beforeTagged',count(before_tag_id),'afterTagged',count(after_tag_id),'pending',count(*)-count(after_tag_id),
  'beforeSectors',count(*) filter(where before_has_sectors),'beforeTickers',count(*) filter(where before_has_tickers),
  'afterSectors',count(*) filter(where after_sectors),'afterTickers',count(*) filter(where after_tickers),
  'beforeSectorStories',(select count(*) from stories where bs),'beforeTickerStories',(select count(*) from stories where bt),
  'afterSectorStories',(select count(*) from stories where a_s),'afterTickerStories',(select count(*) from stories where a_t)) into result from rows;
 return result;
end $$;

revoke all on function public.news_claim_source(text) from public,anon,authenticated;
grant execute on function public.news_claim_source(text) to service_role;
revoke all on function public.llm_reserve(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.llm_reserve(uuid,text,text,text) to service_role;
revoke all on function public.news_claim_source_context(text) from public,anon,authenticated;
grant execute on function public.news_claim_source_context(text) to service_role;
revoke all on function public.news_finish_source_context(text,uuid,jsonb,boolean,text,text,integer) from public,anon,authenticated;
grant execute on function public.news_finish_source_context(text,uuid,jsonb,boolean,text,text,integer) to service_role;
revoke all on function public.news_start_quality_pass(uuid) from public,anon,authenticated;
grant execute on function public.news_start_quality_pass(uuid) to service_role;
revoke all on function public.news_quality_pending_article() from public,anon,authenticated;
grant execute on function public.news_quality_pending_article() to service_role;
revoke all on function public.llm_reserve_quality(uuid,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.llm_reserve_quality(uuid,text,text,text,text,uuid) to service_role;
revoke all on function public.llm_settle(uuid,integer,integer,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.llm_settle(uuid,integer,integer,integer,text,jsonb) to service_role;
revoke all on function public.news_quality_status(uuid) from public,anon,authenticated;
grant execute on function public.news_quality_status(uuid) to service_role;
