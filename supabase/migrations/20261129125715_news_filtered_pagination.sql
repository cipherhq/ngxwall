-- Apply filters inside PostgreSQL before paginating clusters. This removes the
-- old application-side 10,000 historical-article scan and URL-sized ID lists.
create function public.news_filtered_clusters(p_type text,p_min_impact integer,p_symbol text,p_page integer,p_limit integer)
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
    and (p_symbol is null or t.tickers @> jsonb_build_array(jsonb_build_object('symbol',p_symbol)))
 )
 order by c.latest_published_at desc,c.id asc
 limit p_limit+1 offset p_page*p_limit;
end $$;
revoke all on function public.news_filtered_clusters(text,integer,text,integer,integer) from public,anon,authenticated;
grant execute on function public.news_filtered_clusters(text,integer,text,integer,integer) to service_role;
