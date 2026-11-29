-- The held-ticker filter must precede pagination, with latest recorded chains.
begin;
insert into auth.users(id)values('77200000-0000-4000-8000-000000000001'),('77200000-0000-4000-8000-000000000002');
insert into public.app_allowlist(user_id,email,role,status)values('77200000-0000-4000-8000-000000000001','held-one@synthetic.test','member','active'),('77200000-0000-4000-8000-000000000002','held-two@synthetic.test','member','active');
insert into public.market_instruments(market,symbol,currency,name)values('NGX','HELDONE','NGN','Own fixture'),('NGX','HELDTWO','NGN','Other fixture');
select public.portfolio_save_revision('77200000-0000-4000-8000-000000000001','holding',jsonb_build_object('symbol','HELDONE','quantity','1','totalCost','1','asOf','2026-01-01','expectedRevision',null));
select public.portfolio_save_revision('77200000-0000-4000-8000-000000000002','holding',jsonb_build_object('symbol','HELDTWO','quantity','1','totalCost','1','asOf','2026-01-01','expectedRevision',null));
insert into public.llm_days(wat_day)values('2026-01-01')on conflict do nothing;
do $$declare cluster_id uuid;article uuid;reservation uuid;tick text;h uuid;first_head text;begin
 for i in 1..7 loop
  cluster_id:=gen_random_uuid();article:=gen_random_uuid();reservation:=gen_random_uuid();tick:=case when i<=5 then'HELDTWO'else'HELDONE'end;
  insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at)values(cluster_id,'Portfolio fixture '||i,'portfolio fixture '||i,'2026-01-01'::timestamptz-i*interval'1 hour','2026-01-01'::timestamptz-i*interval'1 hour');
  insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key)values(article,'punch',cluster_id,'Portfolio fixture '||i,'https://synthetic.test/portfolio-news-'||i,'2026-01-01'::timestamptz-i*interval'1 hour',md5('portfolio-news-a'||i)||md5('portfolio-news-b'||i));
  insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state)values(reservation,article,'2026-01-01','anthropic','claude-haiku-5-5','2026-11-29-claude55',504000,'settled');
  insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id)values(reservation,1,1,0,1,'synthetic-portfolio-'||i);
  insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence)values(article,reservation,'Synthetic fixture.','Synthetic fixture.',jsonb_build_array(jsonb_build_object('symbol',tick,'direction','neutral')),'[]','other',0,4,1,1);
 end loop;
 select headline into first_head from public.portfolio_news_clusters('77200000-0000-4000-8000-000000000001',null,0,1)limit 1;
 if first_head<>'Portfolio fixture 6'then raise exception 'Unrelated stories consumed own holdings page: %',first_head;end if;
 select headline into first_head from public.portfolio_news_clusters('77200000-0000-4000-8000-000000000001',null,1,1)limit 1;
 if first_head<>'Portfolio fixture 7'then raise exception 'Held pagination did not retain matching next page';end if;
 if exists(select 1 from public.portfolio_news_clusters('77200000-0000-4000-8000-000000000001',5,0,50))then raise exception 'Impact filter ignored';end if;
 select id into h from public.portfolio_holding_revisions where user_id='77200000-0000-4000-8000-000000000001';
 perform public.portfolio_save_revision('77200000-0000-4000-8000-000000000001','holding',jsonb_build_object('symbol','HELDONE','quantity','0','totalCost','0','asOf','2025-01-01','expectedRevision',h));
 if exists(select 1 from public.portfolio_news_clusters('77200000-0000-4000-8000-000000000001',null,0,50))then raise exception 'Earlier asserted correction resurrected closed holding';end if;
 if(select count(*)from public.portfolio_news_clusters('77200000-0000-4000-8000-000000000002',null,0,50))<>5 then raise exception 'Another user holdings affected';end if;
end$$;
rollback;
