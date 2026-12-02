\set ON_ERROR_STOP on
begin;
set local session_replication_role=replica;
insert into auth.users(id) values('e7000000-0000-4000-8000-000000000001');
insert into public.app_allowlist(user_id,email,role,status) values('e7000000-0000-4000-8000-000000000001','summary@synthetic.test','owner','active');
set local session_replication_role=origin;
select public.paper_set_enabled('e7000000-0000-4000-8000-000000000001',true);
do $$ declare t uuid; summary jsonb; n int; begin
 t:=public.paper_claim_job('summary-fixture');
 perform public.paper_run_job('summary-fixture',t,'{"signals":[{"fingerprint":"fixture","signal":{"symbol":"TEST"}}],"counts":{"score_missing":148,"stale":2},"symbols":["AAA","BBB","CCC","DDD","EEE"],"unavailable":false}'::jsonb);
 select count(*),max(paper_summary::text)::jsonb into n,summary from public.app_operational_alerts where paper_summary->>'job'='summary-fixture';
 if n<>1 or summary->'counts'->>'score_missing'<>'148' or summary->'counts'->>'stale'<>'2' or summary->'counts'->>'issue: Start account first'<>'1' or jsonb_array_length(summary->'top_symbols')<>5 then raise exception 'incorrect summary: %',summary;end if;
end $$;
select paper_summary from public.app_operational_alerts where paper_summary->>'job'='summary-fixture';
rollback;
