-- daily-import-news-freshness-v1 N1: only publication-date class precedes old ties.
create or replace function public.news_quality_pending_article() returns table(id uuid,headline text,excerpt text,source_name text,source_type text,published_at timestamptz,context_id uuid)
language sql stable security definer set search_path='' as $$
 select a.id,a.headline,c.excerpt,s.name,s.source_type,a.published_at,c.id
 from public.news_articles a join public.news_sources s on s.id=a.source_id
 left join lateral(select x.id,x.excerpt from public.news_article_contexts x where x.article_id=a.id order by x.created_at desc,x.id desc limit 1)c on true
 where exists(select 1 from public.news_tag_quality_campaigns where policy_version='rss-context-v2')
 and a.market='NGX' and a.currency='NGN' and a.published_at<=clock_timestamp()
 and not exists(select 1 from public.news_tag_policy_attempts q where q.article_id=a.id and q.policy_version='rss-context-v2')
 and not exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=a.id and r.state<>'settled')
 order by ((a.published_at at time zone'Africa/Lagos')::date=(statement_timestamp()at time zone'Africa/Lagos')::date)desc,(exists(select 1 from public.news_tag_quality_cohort q where q.article_id=a.id and q.policy_version='rss-context-v2')) desc,a.first_seen_at,a.id limit 1
$$;
revoke all on function public.news_quality_pending_article() from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.news_quality_pending_article() to service_role;
