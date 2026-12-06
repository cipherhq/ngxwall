-- Run only against an isolated disposable database containing the migrations.
do $$ begin
 if current_database() not like '%_disposable' then raise exception 'Disposable database required'; end if;
end $$;
begin;
set local session_replication_role=replica;
insert into auth.users(id) values('79000000-0000-4000-8000-000000000001');
insert into public.app_allowlist(user_id,email,role,status) values('79000000-0000-4000-8000-000000000001','rank-fixture@example.test','owner','active');
insert into public.paper_accounts(id,scope,user_id) values
 ('79000000-0000-4000-8000-000000000002','shared',null),
 ('79000000-0000-4000-8000-000000000003','mine','79000000-0000-4000-8000-000000000001');
set local session_replication_role=origin;
select public.paper_set_enabled('79000000-0000-4000-8000-000000000001',true);
create temp table dispatch_calls(id bigint generated always as identity,scope text,symbol text);
create or replace function public.paper_issue(p_actor uuid,p_scope text,p_fingerprint text,p_signal jsonb,p_bucket text default 'satellite')
returns uuid language plpgsql security definer set search_path='' as $$
begin insert into pg_temp.dispatch_calls(scope,symbol) values(p_scope,p_signal->>'symbol');return gen_random_uuid();end $$;
create or replace function public.paper_post_corporate_cash() returns integer language sql as $$select 0$$;
create or replace function public.paper_execute() returns integer language sql as $$select 0$$;
create or replace function public.paper_generate_exits() returns integer language sql as $$select 0$$;
create or replace function public.paper_account_snapshot(p_account uuid,p_exclude uuid default null) returns jsonb language sql as $$select '{}'::jsonb$$;

do $$
declare token uuid; result jsonb; wanted text[]:=array['ZZZ','AAA','MID']; shared_order text[]; owner_order text[];
 items jsonb:='[{"fingerprint":"z","signal":{"symbol":"ZZZ"}},{"fingerprint":"a","signal":{"symbol":"AAA"}},{"fingerprint":"m","signal":{"symbol":"MID"}}]'::jsonb;
begin
 token:=public.paper_claim_job('ranked-summary-fixture');
 result:=public.paper_run_job('ranked-summary-fixture',token,jsonb_build_object('signals',items,'counts',jsonb_build_object('stale',3),'symbols',jsonb_build_array('OLD'),'unavailable',false));
 select array_agg(symbol order by id) filter(where scope='shared'),array_agg(symbol order by id) filter(where scope='mine') into shared_order,owner_order from pg_temp.dispatch_calls;
 if shared_order is distinct from wanted or owner_order is distinct from wanted or (result->>'proposals')::int<>6 then raise exception 'Ranked summary dispatch order changed';end if;
 if not exists(select 1 from public.app_operational_alerts where paper_summary->>'job'='ranked-summary-fixture' and paper_summary->'counts'->>'stale'='3') then raise exception 'Stored diagnostic changed';end if;
 truncate pg_temp.dispatch_calls;
 token:=public.paper_claim_job('ranked-legacy-fixture');
 perform public.paper_run_job('ranked-legacy-fixture',token,items);
 select array_agg(symbol order by id) filter(where scope='shared'),array_agg(symbol order by id) filter(where scope='mine') into shared_order,owner_order from pg_temp.dispatch_calls;
 if shared_order is distinct from wanted or owner_order is distinct from wanted then raise exception 'Legacy array dispatch order changed';end if;
 if has_function_privilege('anon','public.paper_run_job(text,uuid,jsonb)','EXECUTE') or has_function_privilege('authenticated','public.paper_run_job(text,uuid,jsonb)','EXECUTE') or not has_function_privilege('service_role','public.paper_run_job(text,uuid,jsonb)','EXECUTE') then raise exception 'Paper job grants changed';end if;
end $$;
rollback;
