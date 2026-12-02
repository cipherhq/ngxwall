-- One transactional summary per paper job, in the existing owner-visible alert table.
alter table public.app_operational_alerts add column paper_summary jsonb check (paper_summary is null or (jsonb_typeof(paper_summary)='object' and pg_column_size(paper_summary)<=16384));
create or replace function public.paper_run_job(p_key text,p_token uuid,p_signals jsonb default '[]')returns jsonb language plpgsql security definer set search_path=''as $$
declare filled integer;exits integer;cash integer;a public.paper_accounts;s jsonb;v jsonb;issued integer:=0;finger text;target record;items jsonb;counts jsonb:='{}'::jsonb;symbols jsonb:='[]'::jsonb;unavailable boolean:=false;entry record;reason text;symbol text;issue_failure boolean:=false;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 if not public.paper_enabled()or not exists(select 1 from public.paper_job_claims where job_key=p_key and token=p_token and status='running'and lease_until>clock_timestamp()for update)then raise exception'Paper job lease unavailable';end if;
 if jsonb_typeof(p_signals)='array' then items:=p_signals;
 elsif jsonb_typeof(p_signals)='object' and (select count(*) from jsonb_object_keys(p_signals))=4 and p_signals ?& array['signals','counts','symbols','unavailable'] then
  items:=p_signals->'signals';counts:=p_signals->'counts';symbols:=p_signals->'symbols';
  if jsonb_typeof(counts)<>'object' or jsonb_typeof(symbols)<>'array' or jsonb_typeof(p_signals->'unavailable')<>'boolean' or jsonb_array_length(symbols)>5 then raise exception'Invalid paper summary';end if;
  unavailable:=(p_signals->>'unavailable')::boolean;
  for entry in select key,value from jsonb_each(counts) loop
   if entry.key not in ('score_missing','score_below_threshold','coverage_below_threshold','stale','levels_missing','volume_missing','sector_missing','candidate_limit','signals_unavailable') or jsonb_typeof(entry.value)<>'number' or entry.value::text !~ '^[0-9]{1,4}$' or entry.value::text::integer>2000 then raise exception'Invalid paper summary';end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(symbols) x where jsonb_typeof(x)<>'string' or (x#>>'{}') !~ '^[A-Z0-9][A-Z0-9.-]{0,19}$' and x#>>'{}'<>'invalid_symbol') then raise exception'Invalid paper summary';end if;
 else raise exception'Paper signal bound exceeded';end if;
 if jsonb_typeof(items)is distinct from'array'or jsonb_array_length(items)>20 then raise exception'Paper signal bound exceeded';end if;
 cash:=public.paper_post_corporate_cash();
 for v in select *from jsonb_array_elements(items)loop
 for target in select 'shared'::text as scope,null::uuid as actor union all select 'mine'::text, ownacct.user_id from public.paper_accounts ownacct join public.app_allowlist u on u.user_id=ownacct.user_id and u.role='owner' and u.status='active' where ownacct.scope='mine' loop
 begin finger:=v->>'fingerprint';perform public.paper_issue(target.actor,target.scope,finger,v->'signal','satellite');issued:=issued+1;exception when others then
  reason:=case when sqlstate='P0001' and sqlerrm in ('AI daily new-buy limit','Account activation denied','Approval expired or quantity invalid','Auto approval scope denied','Calendar coverage unavailable','Cancellation denied','Complete fresh corroborated signal required','Current rule revision required','Current rule snapshot required','Current safe quantity exceeded','Current safe size unavailable','Exact stored independent ticker corroboration required','Exit current safety blocked','Exit lot required','Fresh signal threshold requirements not met','House rules changed; revalidate signal','Inactive account','Invalid correction','Invalid decision scope','Invalid decision time','Invalid immutable proposal','Invalid proposal actor','Invalid proposal scope','Invalid provenance','Invalid terminal decision','Lot share reservation exceeded','Not expired','Observed verified close required','Opportunity changed; new validated identity required','Outcome lease expired','Outcome lease unavailable','Owner execution setup required','Owner required','Paper job lease expired','Paper job lease unavailable','Paper read denied','Paper signal bound exceeded','Pending proposal limit','Private decision denied','Proposal already decided','Signal is stale','Start account first','Unknown corporate cash terms','Verified complete owner execution policy required','Verified corporate cash terms required') then sqlerrm else 'SQLSTATE '||sqlstate end;
  counts:=jsonb_set(counts,array['issue: '||reason],to_jsonb(coalesce((counts->>('issue: '||reason))::integer,0)+1),true);
  symbol:=case when coalesce(v->'signal'->>'symbol','') ~ '^[A-Z0-9][A-Z0-9.-]{0,19}$' then v->'signal'->>'symbol' else 'invalid_symbol' end;
  if jsonb_array_length(symbols)<5 and not symbols ? symbol then symbols:=symbols||to_jsonb(symbol);end if;
  issue_failure:=issue_failure or reason<>sqlerrm;
 end;end loop;end loop;
 filled:=public.paper_execute();exits:=public.paper_generate_exits();
 for a in select *from public.paper_accounts limit 1000 loop s:=public.paper_account_snapshot(a.id);if s->>'equityMinor'is not null and(s->>'equityMinor')::numeric>=0 then insert into public.paper_valuations(account_id,equity_minor,trade_date)values(a.id,floor((s->>'equityMinor')::numeric),(s->>'valuationDate')::date)on conflict do nothing;end if;end loop;
 -- Store separate private counterfactual observations without using volume/cash.
 insert into public.paper_shadow(account_id,proposal_id,decision_id,trade_date,observation)select d.account_id,p.id,d.id,px.trade_date,jsonb_build_object('close',px.close::text,'volume',px.volume::text,'observedAt',(px.trade_date::text||'T16:00:00+01:00'),'state','Observation only; Stage 6 performance unavailable')from public.paper_decisions d join public.paper_proposals p on p.id=d.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id join public.market_eod_prices px on px.market='NGX'and px.symbol=o.symbol and px.trade_date>o.observed_date and(px.trade_date::text||'T16:00:00+01:00')::timestamptz>d.created_at and(px.trade_date::text||'T16:00:00+01:00')::timestamptz<=p.expires_at where d.action='reject'and px.volume>0 on conflict do nothing;
 if not exists(select 1 from public.paper_job_claims where job_key=p_key and token=p_token and status='running'and lease_until>clock_timestamp())then raise exception'Paper job lease expired';end if;
 insert into public.app_operational_alerts(kind,detail,resolved_at,paper_summary) values('job_failed','Paper job summary; stage prefilter and paper_issue; job '||p_key||'.',case when unavailable or issue_failure then null else clock_timestamp() end,jsonb_build_object('job',p_key,'counts',counts,'top_symbols',symbols));
 update public.paper_job_claims set status='done'where job_key=p_key and token=p_token;return jsonb_build_object('fills',filled,'exits',exits,'cashEvents',cash,'proposals',issued);
end$$;
