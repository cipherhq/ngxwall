-- Service-only shared news. No publisher descriptions, article bodies or feed XML are retained.
alter table public.app_operational_alerts add column resolved_at timestamptz;
create table public.news_sources (
 id text primary key check(id~'^[a-z][a-z0-9_]{0,39}$'),
 name text not null check(length(name) between 1 and 100),
 feed_url text not null check(length(feed_url)<=2048 and feed_url~'^https://'),
 feed_hosts text[] not null, article_hosts text[] not null,
 source_type text not null check(source_type in ('news','filing','macro','world','social')),
 publisher_group text not null,
 independence_verified boolean not null default false,
 enabled boolean not null default false,
 readiness text not null check(readiness in ('ready','unverified','blocked','credentials_required')),
 readiness_note text not null,
 etag text check(length(etag)<=500), last_modified text check(length(last_modified)<=200),
 next_poll_at timestamptz not null default now(),
 lease_token uuid, lease_expires_at timestamptz,
 last_success_at timestamptz,last_failure_at timestamptz,
 failures integer not null default 0 check(failures>=0),
 active_alert_id uuid references public.app_operational_alerts(id),
 last_item_count integer,last_rejected_count integer,
 check((lease_token is null)=(lease_expires_at is null)),
 check(not enabled or readiness='ready')
);
alter table public.news_sources enable row level security;
create index news_sources_due_idx on public.news_sources(next_poll_at) where enabled;
create index news_sources_active_alert_idx on public.news_sources(active_alert_id) where active_alert_id is not null;
create table public.news_clusters (
 id uuid primary key default gen_random_uuid(),market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 headline text not null check(length(headline) between 1 and 500), normalized_headline text not null check(length(normalized_headline) between 1 and 1000),
 first_published_at timestamptz not null,latest_published_at timestamptz not null,
 check(latest_published_at>=first_published_at)
);
alter table public.news_clusters enable row level security;
create index news_clusters_latest_idx on public.news_clusters(latest_published_at desc,id);
create index news_clusters_headline_idx on public.news_clusters(normalized_headline,first_published_at);
create table public.news_articles (
 id uuid primary key default gen_random_uuid(), market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 source_id text not null references public.news_sources(id), cluster_id uuid not null references public.news_clusters(id),
 headline text not null check(length(headline) between 1 and 500),url text not null check(length(url)<=2048 and url~'^https://'),
 published_at timestamptz not null,first_seen_at timestamptz not null default now(),
 item_key text not null check(item_key~'^[a-f0-9]{64}$'),
 unique(source_id,item_key),unique(source_id,url)
);
alter table public.news_articles enable row level security;
create index news_articles_cluster_idx on public.news_articles(cluster_id,published_at desc);
create index news_articles_url_idx on public.news_articles(url);
create index news_articles_published_idx on public.news_articles(published_at desc,id);
revoke all on public.news_sources,public.news_clusters,public.news_articles from public,anon,authenticated;
grant select on public.news_sources,public.news_clusters,public.news_articles to service_role;

create function public.news_reject_article_mutation() returns trigger language plpgsql set search_path='' as $$ begin raise exception 'News provenance is append only'; end $$;
create trigger news_articles_append_only before update or delete on public.news_articles for each row execute function public.news_reject_article_mutation();
revoke all on function public.news_reject_article_mutation() from public,anon,authenticated;

insert into public.news_sources(id,name,feed_url,feed_hosts,article_hosts,source_type,publisher_group,readiness,readiness_note) values
 ('nairametrics','Nairametrics','https://nairametrics.com/feed/',array['nairametrics.com'],array['nairametrics.com'],'news','nairametrics','ready','Official RSS and robots verified 2026-11-29. Private headline/link/time reader only; no broad redistribution grant claimed.'),
 ('punch','Punch','https://rss.punchng.com/v1/category/latest_news',array['rss.punchng.com'],array['punchng.com','www.punchng.com'],'news','punch','ready','Official RSS directory permits aggregators subject to discontinuation. Latest news used because Business feed empty; robots verified 2026-11-29.'),
 ('premium_times','Premium Times','https://www.premiumtimesng.com/feed',array['www.premiumtimesng.com'],array['www.premiumtimesng.com','premiumtimesng.com'],'news','premium_times','unverified','Disabled pending personal-use versus redistribution terms clarification.'),
 ('thecable','TheCable','https://www.thecable.ng/feed/',array['www.thecable.ng'],array['www.thecable.ng','thecable.ng'],'news','thecable','blocked','Official feed returned HTTP 403; no challenge bypass.');

create function public.news_claim_source(p_source text) returns uuid language plpgsql security definer set search_path='' as $$
declare token uuid;
begin
 update public.news_sources set lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '60 seconds',next_poll_at=clock_timestamp()+interval '30 minutes'
 where id=p_source and enabled and readiness='ready' and next_poll_at<=clock_timestamp() and (lease_token is null or lease_expires_at<=clock_timestamp())
 returning lease_token into token; return token;
end $$;
create function public.news_admit_source(p_source text,p_token uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.news_sources where id=p_source and enabled and readiness='ready' and lease_token=p_token and lease_expires_at>clock_timestamp() for update;
 return found;
end $$;
create function public.news_finish_source(p_source text,p_token uuid,p_records jsonb,p_not_modified boolean,p_etag text,p_last_modified text,p_rejected integer) returns integer language plpgsql security definer set search_path='' as $$
declare s public.news_sources%rowtype; item jsonb; cid uuid; published timestamptz; inserted integer:=0; host text; aid uuid;
begin
 select * into s from public.news_sources where id=p_source and enabled and readiness='ready' and lease_token=p_token and lease_expires_at>clock_timestamp() for update;
 if not found then raise exception 'Stale news lease';end if;
 if p_records is null or p_not_modified is null or p_rejected is null or jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records)>200 or p_rejected<0 or p_rejected>200 or length(p_etag)>500 or length(p_last_modified)>200 then raise exception 'Invalid news payload';end if;
 if p_not_modified and (jsonb_array_length(p_records)>0 or s.last_success_at is null or (s.etag is null and s.last_modified is null)) then raise exception 'Unexpected unchanged source';end if;
 -- One lock makes canonical/headline clustering deterministic across publishers.
 perform pg_advisory_xact_lock(hashtextextended('ngxwall-news-cluster',0));
 for item in select value from jsonb_array_elements(p_records) loop
  if jsonb_typeof(item) is distinct from 'object' or (select count(*) from jsonb_object_keys(item))<>5 or not item ?& array['headline','url','publishedAt','normalizedHeadline','itemKey'] then raise exception 'Invalid news fields';end if;
  if exists(select 1 from jsonb_each(item) e where jsonb_typeof(e.value) is distinct from 'string') then raise exception 'Invalid news value types';end if;
  published:=(item->>'publishedAt')::timestamptz;
  host:=substring(item->>'url' from '^https://([^/:?#]+)(?:/|$)');
  if published is null or published>clock_timestamp()+interval '5 minutes' or length(item->>'headline') not between 1 and 500 or item->>'headline'~'[[:cntrl:]]' or item->>'headline'~'<[^>]*>' or
    length(item->>'url')>2048 or host is null or not host=any(s.article_hosts) or item->>'url'~'[[:cntrl:]@]' or length(item->>'normalizedHeadline') not between 1 and 1000 or item->>'itemKey'!~'^[a-f0-9]{64}$' then raise exception 'Invalid news record';end if;
  if exists(select 1 from public.news_articles where source_id=p_source and (item_key=item->>'itemKey' or url=item->>'url')) then continue;end if;
  select cluster_id into cid from public.news_articles where url=item->>'url' order by first_seen_at,id limit 1;
  if cid is null then
   select id into cid from public.news_clusters where normalized_headline=item->>'normalizedHeadline' and published>=latest_published_at-interval '72 hours' and published<=first_published_at+interval '72 hours' order by first_published_at,id limit 1;
  end if;
  if cid is null then
   insert into public.news_clusters(headline,normalized_headline,first_published_at,latest_published_at) values(item->>'headline',item->>'normalizedHeadline',published,published) returning id into cid;
  else
   update public.news_clusters set first_published_at=least(first_published_at,published),latest_published_at=greatest(latest_published_at,published) where id=cid;
  end if;
  insert into public.news_articles(source_id,cluster_id,headline,url,published_at,item_key) values(p_source,cid,item->>'headline',item->>'url',published,item->>'itemKey');
  inserted:=inserted+1;cid:=null;
 end loop;
 if s.active_alert_id is not null then update public.app_operational_alerts set resolved_at=clock_timestamp() where id=s.active_alert_id and resolved_at is null;end if;
 update public.news_sources set etag=p_etag,last_modified=p_last_modified,last_success_at=clock_timestamp(),failures=0,active_alert_id=null,lease_token=null,lease_expires_at=null,last_item_count=jsonb_array_length(p_records),last_rejected_count=p_rejected where id=p_source;
 return inserted;
end $$;
create function public.news_fail_source(p_source text,p_token uuid,p_delay integer) returns boolean language plpgsql security definer set search_path='' as $$
declare s public.news_sources%rowtype; aid uuid;
begin
 select * into s from public.news_sources where id=p_source and enabled and lease_token=p_token and lease_expires_at>clock_timestamp() for update;
 if not found then return false;end if;
 -- NULL is a deliberate fail-closed pause for an unrepresentable Retry-After.
 if p_delay is not null and p_delay<1800 then raise exception 'Invalid backoff';end if;
 aid:=s.active_alert_id;
 if aid is null then
  -- Notification persistence is best effort; a source-mandated wait must survive
  -- an alert outage. Isolate only this insert in a PL/pgSQL subtransaction.
  begin
   insert into public.app_operational_alerts(kind,detail) values('job_failed','News source '||s.name||' failed. Showing the last available stories.') returning id into aid;
  exception when others then
   aid:=null;
   raise warning 'News failure alert persistence unavailable';
  end;
 end if;
 update public.news_sources set failures=failures+1,last_failure_at=clock_timestamp(),next_poll_at=case when p_delay is null then 'infinity'::timestamptz else clock_timestamp()+make_interval(secs=>p_delay) end,active_alert_id=aid,lease_token=null,lease_expires_at=null where id=p_source;
 return true;
end $$;
create function public.news_set_source_enabled(p_actor uuid,p_source text,p_enabled boolean) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_actor and role='owner' and status='active') then raise exception 'Owner required';end if;
 update public.news_sources set enabled=p_enabled,lease_token=null,lease_expires_at=null where id=p_source and (not p_enabled or readiness='ready');
 return found;
end $$;
revoke all on function public.news_claim_source(text) from public,anon,authenticated;
grant execute on function public.news_claim_source(text) to service_role;
revoke all on function public.news_admit_source(text,uuid) from public,anon,authenticated;
grant execute on function public.news_admit_source(text,uuid) to service_role;
revoke all on function public.news_finish_source(text,uuid,jsonb,boolean,text,text,integer) from public,anon,authenticated;
grant execute on function public.news_finish_source(text,uuid,jsonb,boolean,text,text,integer) to service_role;
revoke all on function public.news_fail_source(text,uuid,integer) from public,anon,authenticated;
grant execute on function public.news_fail_source(text,uuid,integer) to service_role;
revoke all on function public.news_set_source_enabled(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.news_set_source_enabled(uuid,text,boolean) to service_role;
