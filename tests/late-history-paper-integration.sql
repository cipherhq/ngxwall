-- Run only against a fully migrated, disposable local database.
-- Exercise the actual historical importer and paper execution functions.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required'; end if; end$$;
set local session_replication_role = replica;
insert into auth.users(id,email) values ('ab000000-0000-4000-8000-000000000001','late-paper@synthetic.test');
insert into public.app_allowlist(user_id,email,role,status) values ('ab000000-0000-4000-8000-000000000001','late-paper@synthetic.test','owner','active');
set local session_replication_role = origin;
update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';
insert into public.paper_accounts(id,scope,user_id,opened_at) values ('ab100000-0000-4000-8000-000000000001','shared',null,'2026-11-01');
insert into public.paper_ledger(account_id,event_key,kind,cash_minor) values ('ab100000-0000-4000-8000-000000000001','late-paper-opening','opening',100000000);
insert into public.market_instruments(market,symbol,currency,name,sector) values ('NGX','LATEPROOF','NGN','LATE PROOF PLC','Banking');
insert into public.paper_execution_policies(id,actor_id,effective_date,policy) values ('ab200000-0000-4000-8000-000000000001','ab000000-0000-4000-8000-000000000001','2026-11-01','{"slippageBps":0,"buy":{"components":[{"name":"synthetic fee","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sell":{"components":[{"name":"synthetic fee","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sourceUrl":"https://synthetic.test/fee","limitSourceUrl":"https://synthetic.test/limits","limitEffectiveDate":"2026-11-01","lowerLimitPct":10,"upperLimitPct":10,"exceptions":[]}');
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id) values ('ab300000-0000-4000-8000-000000000001',repeat('a',64),'LATEPROOF','buy','satellite','Banking','2026-12-02',100,90,115,130,'{"score":80,"stale":false,"coverage":100,"volume":1000,"avgDailyValue":1000000}',public.paper_defaults(),0,'ab200000-0000-4000-8000-000000000001');
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id) values ('ab300000-0000-4000-8000-000000000002',repeat('b',64),'LATEPROOF','buy','satellite','Banking','2026-11-30',100,90,115,130,'{"score":80,"stale":false,"coverage":100,"volume":1000,"avgDailyValue":1000000}',public.paper_defaults(),0,'ab200000-0000-4000-8000-000000000001');
set local session_replication_role = replica;
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at) values ('ab400000-0000-4000-8000-000000000001','ab100000-0000-4000-8000-000000000001','ab300000-0000-4000-8000-000000000001',10,public.paper_defaults(),0,'{}','2026-12-03T15:00:00Z','2026-12-02T16:00:00Z');
insert into public.paper_decisions(id,proposal_id,account_id,action,quantity,created_at) values ('ab500000-0000-4000-8000-000000000001','ab400000-0000-4000-8000-000000000001','ab100000-0000-4000-8000-000000000001','approve',10,'2026-12-03T14:00:00Z');
-- An earlier synthetic holding ensures a stale close cannot be used as a
-- fresh account valuation by the full scheduled paper job.
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at) values ('ab400000-0000-4000-8000-000000000002','ab100000-0000-4000-8000-000000000001','ab300000-0000-4000-8000-000000000002',1,public.paper_defaults(),0,'{}','2026-12-01T15:00:00Z','2026-11-30T16:00:00Z');
insert into public.paper_decisions(id,proposal_id,account_id,action,quantity,created_at) values ('ab500000-0000-4000-8000-000000000002','ab400000-0000-4000-8000-000000000002','ab100000-0000-4000-8000-000000000001','approve',1,'2026-12-01T14:00:00Z');
insert into public.paper_fills(id,proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor) values ('ab800000-0000-4000-8000-000000000001','ab400000-0000-4000-8000-000000000002','ab100000-0000-4000-8000-000000000001','ab500000-0000-4000-8000-000000000002','LATEPROOF','2026-12-01','2026-12-01T15:00:00Z',1,100,10000,0,10000);
insert into public.paper_ledger(account_id,event_key,kind,fill_id,symbol,cash_minor,quantity,basis_minor) values ('ab100000-0000-4000-8000-000000000001','late-proof-holding','fill','ab800000-0000-4000-8000-000000000001','LATEPROOF',-10000,1,10000);
insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date) values ('ab400000-0000-4000-8000-000000000002','ab100000-0000-4000-8000-000000000001','filled','Synthetic earlier holding','2026-12-01');
insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision) values ('2026-12-04','21:00','awaiting_publication','ab700000-0000-4000-8000-000000000001',clock_timestamp(),clock_timestamp(),clock_timestamp(),clock_timestamp(),1);
insert into public.market_history_targets(trade_date,run_id,late_check_date,late_check_slot,status,step,lease_token,started_at,expires_at,summary_sha256,shares_date) values ('2026-12-03',null,'2026-12-04','21:00','running','import','ab600000-0000-4000-8000-000000000001',clock_timestamp(),clock_timestamp()+interval '1 minute',repeat('a',64),'2026-12-03');
set local session_replication_role = origin;
insert into public.market_document_cache(source_url,body_base64,body_sha256) values ('https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2003-12-2026.pdf','JVBERi0=',repeat('a',64));
insert into public.market_historical_identities(report_date,source_url,body_sha256,identities) values ('2026-12-03','https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%2003-12-2026.pdf',repeat('b',64),'[{"symbol":"LATEPROOF","name":"LATE PROOF PLC"}]');
select public.market_history_import('2026-12-03','ab600000-0000-4000-8000-000000000001','[{"symbol":"LATEPROOF","name":"LATE PROOF PLC","market":"NGX","currency":"NGN","tradeDate":"2026-12-03","close":100,"volume":1000,"marketCap":1000000,"open":null,"high":null,"low":null,"changePct":null,"sector":"Banking"}]');
select public.paper_set_enabled('ab000000-0000-4000-8000-000000000001',true);
select public.paper_claim_job('late-proof') as paper_job_token \gset
select public.paper_run_job('late-proof',:'paper_job_token','[]'::jsonb);
do $$ begin
 if not exists(select 1 from public.market_verified_sessions where trade_date='2026-12-03' and row_count=1) then raise exception 'Late session was not actually imported'; end if;
 if exists(select 1 from public.paper_fills where proposal_id='ab400000-0000-4000-8000-000000000001') then raise exception 'Late import caused a retroactive paper fill'; end if;
 if exists(select 1 from public.paper_valuations where account_id='ab100000-0000-4000-8000-000000000001') then raise exception 'Late import created an automatic valuation'; end if;
 if public.paper_account_snapshot('ab100000-0000-4000-8000-000000000001')->>'equityMinor' is not null then raise exception 'Stale late close was valued as current'; end if;
 if not exists(select 1 from public.paper_order_events where proposal_id='ab400000-0000-4000-8000-000000000001' and kind='expired') then raise exception 'Expired proposal was not reconciled'; end if;
end $$;
rollback;
