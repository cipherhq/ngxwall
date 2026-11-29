begin;
do $$declare claim jsonb;t uuid;old_token uuid:=gen_random_uuid();payload jsonb;bad jsonb;denied boolean;aid uuid;stamp timestamptz:=clock_timestamp()-interval '1 hour';begin
 if current_database() not like '%disposable%' then raise exception 'Disposable required';end if;
 update public.news_sources set enabled=true,readiness='ready',next_poll_at=clock_timestamp()+interval '1 hour',etag='old',last_modified='old-date',failures=2 where id='punch';
 if public.news_claim_source_context('punch') is not null or (select etag<>'old' or context_generation<>0 from public.news_sources where id='punch') then raise exception 'Reset shortened schedule';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 hour',lease_token=old_token,lease_expires_at=clock_timestamp()+interval '1 minute' where id='punch';
 if public.news_claim_source_context('punch') is not null then raise exception 'Live legacy lease stolen';end if;
 -- Legacy work admitted before migration can finish with its original schema.
 perform public.news_finish_source('punch',old_token,'[]',false,'legacy-body',null,0);
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 hour',failures=2 where id='punch';
 claim:=public.news_claim_source_context('punch');t:=(claim->>'token')::uuid;
 if t is null or claim->>'etag' is not null or claim->>'last_modified' is not null or (claim->>'generation')::int<>1 or (select failures<>2 from public.news_sources where id='punch') then raise exception 'Effective reset wrong %',claim;end if;
 denied:=false;begin perform public.news_finish_source('punch',old_token,'[]',false,null,null,0);exception when others then denied:=true;end;if not denied then raise exception 'Stale legacy completion accepted';end if;
 payload:=jsonb_build_array(jsonb_build_object('headline','Quality source identity','url','https://punchng.com/quality-source/','publishedAt',stamp,'normalizedHeadline','quality source identity','itemKey',repeat('e',64),'excerpt','CBN interest rate evidence.'));
 foreach bad in array array[jsonb_set(payload,'{0,excerpt}',to_jsonb(repeat('x',501))),jsonb_set(payload,'{0,excerpt}','"<b>bad</b>"'),jsonb_set(payload,'{0,excerpt}','42')] loop
 denied:=false;begin perform public.news_finish_source_context('punch',t,bad,false,'fresh',null,0);exception when others then denied:=true;end;if not denied then raise exception 'Unsafe context accepted';end if;end loop;
 if public.news_finish_source_context('punch',t,payload,false,'fresh',null,0)<>1 then raise exception 'Fresh context insert failed';end if;
 select id into aid from public.news_articles where url='https://punchng.com/quality-source/';
 if (select count(*) from public.news_article_contexts where article_id=aid)<>1 then raise exception 'Context missing';end if;
 -- One reset only; normal later due request receives validators from committed body.
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 second' where id='punch';claim:=public.news_claim_source_context('punch');t:=(claim->>'token')::uuid;
 if claim->>'etag'<>'fresh' then raise exception 'Repeated generation reset';end if;
 perform public.news_finish_source_context('punch',t,payload,false,'fresh',null,0);
 if (select count(*) from public.news_article_contexts where article_id=aid)<>1 then raise exception 'Duplicate context stored';end if;
 -- A reused source URL with changed publication identity must never attach evidence.
 foreach bad in array array[jsonb_set(payload,'{0,publishedAt}',to_jsonb(stamp-interval '1 day')),jsonb_set(payload,'{0,headline}','"Different headline"')||'[]'::jsonb] loop
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 second' where id='punch';t:=(public.news_claim_source_context('punch')->>'token')::uuid;
 bad:=jsonb_set(bad,'{0,excerpt}','"Wrong evidence must not attach."');
 perform public.news_finish_source_context('punch',t,bad,false,'fresh',null,0);
 if (select count(*) from public.news_article_contexts where article_id=aid)<>1 then raise exception 'Mismatched identity attached';end if;end loop;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 second' where id='punch';t:=(public.news_claim_source_context('punch')->>'token')::uuid;
 perform public.news_finish_source_context('punch',t,'[]',true,'fresh',null,0);
 if (select etag<>'fresh' from public.news_sources where id='punch') then raise exception '304 validator lost';end if;
end$$;
rollback;
