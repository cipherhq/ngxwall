-- Record rejected paper signals on the existing private owner alerts page.
create or replace function public.paper_run_job(p_key text,p_token uuid,p_signals jsonb default '[]')returns jsonb language plpgsql security definer set search_path=''as $$
declare filled integer;exits integer;cash integer;a public.paper_accounts;s jsonb;v jsonb;issued integer:=0;finger text;target record;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 if not public.paper_enabled()or not exists(select 1 from public.paper_job_claims where job_key=p_key and token=p_token and status='running'and lease_until>clock_timestamp()for update)then raise exception'Paper job lease unavailable';end if;
 if jsonb_typeof(p_signals)is distinct from'array'or jsonb_array_length(p_signals)>20 then raise exception'Paper signal bound exceeded';end if;
 cash:=public.paper_post_corporate_cash();
 for v in select *from jsonb_array_elements(p_signals)loop
 for target in select 'shared'::text as scope,null::uuid as actor union all select 'mine'::text, ownacct.user_id from public.paper_accounts ownacct join public.app_allowlist u on u.user_id=ownacct.user_id and u.role='owner' and u.status='active' where ownacct.scope='mine' loop
 begin finger:=v->>'fingerprint';perform public.paper_issue(target.actor,target.scope,finger,v->'signal','satellite');issued:=issued+1;exception when raise_exception then
  insert into public.app_operational_alerts(kind,detail) values('job_failed',left('Paper signal rejected; stage=paper_issue; input=' || case when coalesce(v->'signal'->>'symbol','') ~ '^[A-Z0-9][A-Z0-9.-]{0,19}$' then v->'signal'->>'symbol' else 'invalid' end || '; reason=' || case when sqlerrm in ('Invalid proposal actor','Start account first','Owner execution setup required','Complete fresh corroborated signal required','Signal is stale','Exact stored independent ticker corroboration required','House rules changed; revalidate signal','Opportunity changed; new validated identity required','Current safe size unavailable') then sqlerrm else 'Paper issue validation rejected (SQLSTATE ' || sqlstate || ')' end,500));
 when others then
  insert into public.app_operational_alerts(kind,detail) values('job_failed',left('Paper signal rejected; stage=paper_issue; input=' || case when coalesce(v->'signal'->>'symbol','') ~ '^[A-Z0-9][A-Z0-9.-]{0,19}$' then v->'signal'->>'symbol' else 'invalid' end || '; reason=SQLSTATE ' || sqlstate,500));
 end;end loop;end loop;
 filled:=public.paper_execute();exits:=public.paper_generate_exits();
 for a in select *from public.paper_accounts limit 1000 loop s:=public.paper_account_snapshot(a.id);if s->>'equityMinor'is not null and(s->>'equityMinor')::numeric>=0 then insert into public.paper_valuations(account_id,equity_minor,trade_date)values(a.id,floor((s->>'equityMinor')::numeric),(s->>'valuationDate')::date)on conflict do nothing;end if;end loop;
 -- Store separate private counterfactual observations without using volume/cash.
 insert into public.paper_shadow(account_id,proposal_id,decision_id,trade_date,observation)select d.account_id,p.id,d.id,px.trade_date,jsonb_build_object('close',px.close::text,'volume',px.volume::text,'observedAt',(px.trade_date::text||'T16:00:00+01:00'),'state','Observation only; Stage 6 performance unavailable')from public.paper_decisions d join public.paper_proposals p on p.id=d.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id join public.market_eod_prices px on px.market='NGX'and px.symbol=o.symbol and px.trade_date>o.observed_date and(px.trade_date::text||'T16:00:00+01:00')::timestamptz>d.created_at and(px.trade_date::text||'T16:00:00+01:00')::timestamptz<=p.expires_at where d.action='reject'and px.volume>0 on conflict do nothing;
 if not exists(select 1 from public.paper_job_claims where job_key=p_key and token=p_token and status='running'and lease_until>clock_timestamp())then raise exception'Paper job lease expired';end if;
 update public.paper_job_claims set status='done'where job_key=p_key and token=p_token;return jsonb_build_object('fills',filled,'exits',exits,'cashEvents',cash,'proposals',issued);
end$$;
