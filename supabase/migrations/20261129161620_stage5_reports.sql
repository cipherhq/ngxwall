-- Shared ledger expansion: tagging retains its original 1,600 output bound.
-- Report billing identity and maximum output are durable workload provenance.
alter table public.llm_reservations alter column article_id drop not null;
alter table public.llm_reservations add column purpose text not null default 'tagging' check(purpose in ('tagging','report'));
alter table public.llm_reservations add column max_output_tokens integer not null default 1600;
alter table public.llm_reservations add constraint llm_workload_provenance check((purpose='tagging' and article_id is not null and max_output_tokens=1600) or (purpose='report' and article_id is null and max_output_tokens=6000));
create table public.forecast_attempts (
 id uuid primary key default gen_random_uuid(),
 fingerprint text not null unique check(fingerprint ~ '^[a-f0-9]{64}$'),
 trigger_window text not null unique check(length(trigger_window) between 1 and 100),
 snapshot jsonb not null check(jsonb_typeof(snapshot)='object' and octet_length(snapshot::text)<=200000),
 reservation_id uuid not null unique references public.llm_reservations(id),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.forecast_attempts enable row level security;
create table public.forecast_reports (
 id uuid primary key default gen_random_uuid(),
 attempt_id uuid not null unique references public.forecast_attempts(id),
 reservation_id uuid not null unique references public.llm_usage_ledger(reservation_id),
 trigger text not null,
 snapshot jsonb not null,
 content jsonb not null check(jsonb_typeof(content)='object' and octet_length(content::text)<=40000),
 provider text not null,
 model text not null,
 policy_version text not null check(policy_version='cited-report-v1'),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.forecast_reports enable row level security;
create index forecast_reports_created_idx on public.forecast_reports(created_at desc);
create table public.forecast_job_status(id boolean primary key default true check(id),reason text not null check(length(reason) between 1 and 250),updated_at timestamptz not null default clock_timestamp());
alter table public.forecast_job_status enable row level security;
revoke all on public.forecast_attempts,public.forecast_reports,public.forecast_job_status from public,anon,authenticated,service_role;
grant select on public.forecast_attempts,public.forecast_reports,public.forecast_job_status to service_role;
create trigger forecast_attempts_immutable before update or delete on public.forecast_attempts for each row execute function public.llm_immutable();
create trigger forecast_reports_immutable before update or delete on public.forecast_reports for each row execute function public.llm_immutable();
create function public.forecast_cost_micro(p_provider text,p_model text,p_input integer,p_output integer,p_cached integer) returns bigint
language plpgsql immutable set search_path='' as $$
declare i bigint; o bigint; c bigint; maximum_input integer;
begin
 if p_input is null or p_output is null or p_cached is null or p_input<0 or p_output<0 or p_output>6000 or p_cached<0 or p_cached>p_input then raise exception 'Unmeasurable usage'; end if;
 if p_provider='openai' and p_model='gpt-4.1-mini-2025-04-14' then i:=400000;o:=1600000;c:=100000;maximum_input:=1047576;
 elsif p_provider='anthropic' and p_model='claude-haiku-4-5-20251001' then i:=1000000;o:=5000000;c:=100000;maximum_input:=200000;
 elsif p_provider='anthropic' and p_model='claude-haiku-5-5' then
  maximum_input:=1000000;
  if p_input<=100000 then i:=100000;o:=500000;c:=10000; else i:=500000;o:=2500000;c:=50000;end if;
 elsif p_provider='anthropic' and p_model='claude-sonnet-5-5' then i:=2000000;o:=10000000;c:=100000;maximum_input:=1000000;
 else raise exception 'Unverified pricing'; end if;
 if p_input>maximum_input then raise exception 'Unmeasurable usage';end if;
 return ceil(((p_input-p_cached)::numeric*i+p_cached::numeric*c+p_output::numeric*o)/1000000)::bigint;
end $$;

-- A second validator at the SQL publication boundary rejects forged schema,
-- numeric assertions, model URLs, citations and unqualified ticker actions.
create function public.forecast_validate(p_content jsonb,p_snapshot jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare section text; row jsonb; citation jsonb; symbol text; expected integer;
begin
 if p_content is null or octet_length(p_content::text)>40000 or jsonb_typeof(p_content)<>'object' or (select count(*) from jsonb_object_keys(p_content))<>12 or p_content-array['headline','whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard']<>'{}'::jsonb then return false;end if;
 foreach section in array array['headline','whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'] loop
  if section<>'headline' and (jsonb_typeof(p_content->section)<>'array' or jsonb_array_length(p_content->section)>8) then return false;end if;
  if section in ('calendar','scorecard') and p_content->section<>'[]'::jsonb then return false;end if;
  for row in select value from jsonb_array_elements(case when section='headline' then jsonb_build_array(p_content->section) else p_content->section end) loop
   expected:=case when section in ('buyNow','trim','sellWatch','hold') then 3 else 2 end;
   if jsonb_typeof(row)<>'object' or (select count(*) from jsonb_object_keys(row))<>expected or row-array['text','evidence','symbol']<>'{}'::jsonb or (section not in ('buyNow','trim','sellWatch','hold') and row ? 'symbol') or jsonb_typeof(row->'text')<>'string' or length(trim(row->>'text')) not between 1 and 600 then return false;end if;
   if row->>'text' ~ '[^ -~]' or row->>'text' ~ '[0-9$%<>[:cntrl:]]' or row->>'text' ~* '(https?:|www\.|\m(percent|percentage|million|billion|trillion|naira|dollars?|shares?|quantity|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand)\M)' then return false;end if;
   if jsonb_typeof(row->'evidence')<>'array' or jsonb_array_length(row->'evidence') not between 1 and 8 or (select count(*) from jsonb_array_elements(row->'evidence'))<>(select count(distinct value) from jsonb_array_elements(row->'evidence')) then return false;end if;
   for citation in select value from jsonb_array_elements(row->'evidence') loop
    if jsonb_typeof(citation)<>'string' or not exists(select 1 from jsonb_array_elements(p_snapshot->'sources') s where s->>'id'=citation#>>'{}') then return false;end if;
    if section in ('buyNow','trim','sellWatch','hold') and not exists(select 1 from jsonb_array_elements(p_snapshot->'signals') s where s->>'symbol'=row->>'symbol' and s->'eligible'='true'::jsonb and s->'allowedActions' @> jsonb_build_array(section) and s->'evidence' @> jsonb_build_array(citation)) then return false;end if;
   end loop;
   for symbol in select m[1] from regexp_matches(row->>'text','\m[A-Z][A-Z0-9.-]{1,19}\M','g') m loop
    if not(section in ('buyNow','trim','sellWatch','hold') and symbol=row->>'symbol') and (
      p_snapshot->'knownSymbols' @> jsonb_build_array(symbol) or
      (symbol<>all(array['NGX','CBN','WAT','US','UK','EU','OPEC','FED','FX','GDP','AI','RSS']) and not exists(
       select 1 from jsonb_array_elements(p_snapshot->'sources') src, lateral regexp_matches((src->>'headline')||' '||(src->>'summary'),'\m[A-Z][A-Z0-9.-]{1,19}\M','g') observed where observed[1]=symbol
      ))) then return false;end if;
   end loop;
  end loop;
 end loop;
 return true;
exception when others then return false;
end $$;

create function public.forecast_record_status(p_reason text) returns void language plpgsql security definer set search_path='' as $$
begin
 if length(p_reason) not between 1 and 250 then raise exception 'Invalid status';end if;
 insert into public.forecast_job_status(id,reason) values(true,p_reason) on conflict(id) do update set reason=excluded.reason,updated_at=clock_timestamp();
end $$;

create function public.forecast_reserve(p_fingerprint text,p_window text,p_snapshot jsonb,p_provider text,p_model text,p_version text) returns uuid
language plpgsql security definer set search_path='' as $$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; source jsonb; cutoff timestamptz; sig jsonb; action jsonb; context jsonb; house jsonb;
begin
 -- The exact same global settings lock is held by all legacy tagging paths.
 select * into settings from public.llm_settings where id for update;
 if not found or public.llm_expire_uncertain() or clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz or p_version<>'2026-11-29-claude55' then return null;end if;
 if p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_window is null or length(p_window) not between 1 and 100 then raise exception 'Invalid report identity';end if;
 if exists(select 1 from public.forecast_attempts where fingerprint=p_fingerprint or trigger_window=p_window) then return null;end if;
 if jsonb_typeof(p_snapshot)<>'object' or (select count(*) from jsonb_object_keys(p_snapshot))<>6 or p_snapshot-array['cutoff','sources','signals','knownSymbols','gaps','houseRevision']<>'{}'::jsonb then raise exception 'Invalid snapshot';end if;
 if octet_length(p_snapshot::text)>200000 or jsonb_typeof(p_snapshot->'sources')<>'array' or jsonb_array_length(p_snapshot->'sources') not between 1 and 24 or jsonb_typeof(p_snapshot->'signals')<>'array' or jsonb_array_length(p_snapshot->'signals')>2000 or jsonb_typeof(p_snapshot->'gaps')<>'array' or jsonb_typeof(p_snapshot->'knownSymbols')<>'array' then raise exception 'Invalid snapshot bounds';end if;
 if jsonb_typeof(p_snapshot->'cutoff') is distinct from 'string' or jsonb_typeof(p_snapshot->'houseRevision') is distinct from 'number' or p_snapshot->>'houseRevision' !~ '^[0-9]{1,9}$' then raise exception 'Invalid snapshot metadata';end if;
 if coalesce((select revision from public.strategy_rule_versions where scope='house' and created_at<=(p_snapshot->>'cutoff')::timestamptz order by revision desc limit 1),0)<>(p_snapshot->>'houseRevision')::integer then raise exception 'Stale house revision';end if;
 if (p_snapshot->>'houseRevision')::integer<>0 and not exists(select 1 from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer and created_at<=(p_snapshot->>'cutoff')::timestamptz) then raise exception 'Unknown house revision';end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'knownSymbols') k where jsonb_typeof(k)<>'string' or not exists(select 1 from public.market_instruments where market='NGX' and symbol=k#>>'{}')) or (select count(*) from jsonb_array_elements(p_snapshot->'knownSymbols'))<>(select count(distinct value) from jsonb_array_elements(p_snapshot->'knownSymbols')) then raise exception 'Invalid known universe';end if;
 if (select count(*) from jsonb_array_elements(p_snapshot->'sources'))<>(select count(distinct value->>'id') from jsonb_array_elements(p_snapshot->'sources')) then raise exception 'Duplicate sources';end if;
 cutoff:=(p_snapshot->>'cutoff')::timestamptz;
 if cutoff>clock_timestamp() or cutoff<clock_timestamp()-interval '2 minutes' then raise exception 'Stale snapshot';end if;
 for source in select value from jsonb_array_elements(p_snapshot->'sources') loop
  if jsonb_typeof(source)<>'object' or (select count(*) from jsonb_object_keys(source))<>7 or source-array['id','headline','summary','url','sourceName','publishedAt','impact']<>'{}'::jsonb or not exists(
   select 1 from public.news_articles a join public.news_sources s on s.id=a.source_id join lateral(select t.* from public.news_tags t where t.article_id=a.id and t.created_at<=cutoff order by t.created_at desc,t.id desc limit 1)t on true
   where a.id::text=source->>'id' and a.headline=source->>'headline' and a.url=source->>'url' and s.name=source->>'sourceName' and a.published_at=(source->>'publishedAt')::timestamptz and a.published_at<=cutoff and a.published_at>=cutoff-interval '7 days' and t.summary=source->>'summary' and t.impact=(source->>'impact')::integer and t.impact between 1 and 5 and a.market='NGX' and a.currency='NGN'
  ) then raise exception 'Invalid stored source';end if;
 end loop;
 if jsonb_array_length(p_snapshot->'gaps')>8 or exists(select 1 from jsonb_array_elements(p_snapshot->'gaps') g where jsonb_typeof(g)<>'string' or length(g#>>'{}') not between 1 and 250) then raise exception 'Invalid data-gap projection';end if;
 select coalesce((select rules from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer),jsonb_build_object('stopPct',10,'target1Pct',15,'target2Pct',30)) into house;
 -- Only the explicit frozen public projection is accepted. No private account
 -- or arbitrary model-supplied amounts can hide in this durable snapshot.
 if (select count(*) from jsonb_array_elements(p_snapshot->'signals'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_snapshot->'signals')) then raise exception 'Duplicate signals';end if;
 for sig in select value from jsonb_array_elements(p_snapshot->'signals') loop
  if jsonb_typeof(sig) is distinct from 'object' or (select count(*) from jsonb_object_keys(sig))<>10 or sig-array['symbol','eligible','evidence','score','levels','tradeDate','price','policyVersion','allowedActions','positionContext']<>'{}'::jsonb then raise exception 'Invalid signal shape';end if;
  if jsonb_typeof(sig->'symbol') is distinct from 'string' or not p_snapshot->'knownSymbols' @> jsonb_build_array(sig->'symbol') or jsonb_typeof(sig->'eligible') is distinct from 'boolean' or jsonb_typeof(sig->'evidence') is distinct from 'array' or jsonb_typeof(sig->'allowedActions') is distinct from 'array' or jsonb_typeof(sig->'positionContext') is distinct from 'array' or jsonb_array_length(sig->'allowedActions')>4 or jsonb_typeof(sig->'policyVersion') is distinct from 'string' or length(sig->>'policyVersion') not between 1 and 100 or jsonb_typeof(sig->'tradeDate') is distinct from 'string' or (sig->>'tradeDate')::date>(cutoff at time zone 'Africa/Lagos')::date then raise exception 'Invalid signal metadata';end if;
  if jsonb_typeof(sig->'score') not in ('number','null') or jsonb_typeof(sig->'price') not in ('number','null') or (sig->'score'<>'null'::jsonb and ((sig->>'score')::numeric not between 0 and 100 or (sig->>'score')::numeric<>floor((sig->>'score')::numeric))) then raise exception 'Invalid frozen numerical facts';end if;
  if sig->'price'<>'null'::jsonb and not exists(select 1 from public.market_eod_prices where market='NGX' and currency='NGN' and symbol=sig->>'symbol' and trade_date=(sig->>'tradeDate')::date and close=(sig->>'price')::numeric) then raise exception 'Unverified frozen price';end if;
  if jsonb_typeof(sig->'levels') is distinct from 'null' then
   if jsonb_typeof(sig->'levels') is distinct from 'object' or (select count(*) from jsonb_object_keys(sig->'levels'))<>5 or sig->'levels'-array['entry','stop','target1','target2','rulesRevision']<>'{}'::jsonb or exists(select 1 from jsonb_each(sig->'levels') e where jsonb_typeof(e.value)<>'number') then raise exception 'Invalid frozen level shape';end if;
   if (sig->'levels'->>'entry')::numeric<>(sig->>'price')::numeric or (sig->'levels'->>'rulesRevision')::integer<>(p_snapshot->>'houseRevision')::integer or (sig->'levels'->>'stop')::numeric<>trunc((sig->>'price')::numeric*(1-(house->>'stopPct')::numeric/100),4) or (sig->'levels'->>'target1')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target1Pct')::numeric/100),4) or (sig->'levels'->>'target2')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target2Pct')::numeric/100),4) then raise exception 'Unsupported frozen numerical level';end if;
  end if;
  if (sig->>'eligible')::boolean is distinct from (jsonb_array_length(sig->'allowedActions')>0) then raise exception 'Invalid action eligibility';end if;
  if (sig->>'eligible')::boolean and (jsonb_typeof(sig->'score') is distinct from 'number' or jsonb_typeof(sig->'price') is distinct from 'number' or jsonb_array_length(sig->'evidence')<2) then raise exception 'Incomplete action evidence';end if;
  if exists(select 1 from jsonb_array_elements(sig->'evidence') e where jsonb_typeof(e)<>'string' or not exists(select 1 from jsonb_array_elements(p_snapshot->'sources') src where src->'id'=e)) then raise exception 'Unknown signal evidence';end if;
  for action in select value from jsonb_array_elements(sig->'allowedActions') loop
   if jsonb_typeof(action)<>'string' or action#>>'{}' not in ('buyNow','trim','sellWatch','hold') then raise exception 'Unsupported action';end if;
   if action='"buyNow"'::jsonb and ((sig->>'score')::numeric<70 or jsonb_typeof(sig->'levels') is distinct from 'object') then raise exception 'Incomplete buy signal';end if;
   if action<>'"buyNow"'::jsonb and not exists(select 1 from jsonb_array_elements(sig->'positionContext') pos where pos->'action'=action) then raise exception 'Missing shared position context';end if;
  end loop;
  for context in select value from jsonb_array_elements(sig->'positionContext') loop
   if jsonb_typeof(context)<>'object' or (select count(*) from jsonb_object_keys(context))<>4 or context-array['symbol','action','opportunityId','reason']<>'{}'::jsonb or context->'symbol'<>sig->'symbol' or not exists(select 1 from jsonb_array_elements(public.paper_shared_report_inputs()) actual where actual=context) then raise exception 'Invalid shared position context';end if;
  end loop;
 end loop;
 maximum:=public.forecast_cost_micro(p_provider,p_model,case when p_provider='openai' then 1047576 when p_model in ('claude-haiku-5-5','claude-sonnet-5-5') then 1000000 else 200000 end,6000,0);
 current_day:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 insert into public.llm_days(wat_day) values(current_day) on conflict do nothing;
 select * into day from public.llm_days where wat_day=current_day for update;
 if day.paused or day.committed_micro+day.reserved_micro+maximum>settings.daily_cap_micro then return null;end if;
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state,purpose,max_output_tokens) values(null,current_day,p_provider,p_model,p_version,maximum,'reserved','report',6000) returning id into token;
 insert into public.forecast_attempts(fingerprint,trigger_window,snapshot,reservation_id) values(p_fingerprint,p_window,p_snapshot,token);
 update public.llm_days set reserved_micro=reserved_micro+maximum where wat_day=current_day;
 if (day.committed_micro+day.reserved_micro+maximum)*5>=settings.daily_cap_micro*4 and not day.alerted_80 then
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','Shared LLM exposure has reached the daily alert threshold.');
  update public.llm_days set alerted_80=true where wat_day=current_day;
 end if;
 return token;
end $$;

create function public.forecast_settle(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_content jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; a public.forecast_attempts%rowtype; actual bigint; valid boolean;
begin
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation and purpose='report' for update;
 if not found then raise exception 'Unknown report reservation';end if;
 if r.state='settled' then return false;end if;
 actual:=public.forecast_cost_micro(r.provider,r.model,p_input,p_output,p_cached);
 if p_output>r.max_output_tokens or actual>r.maximum_micro or p_request is null or p_request !~ '^[A-Za-z0-9_.:-]{1,200}$' then raise exception 'Unmeasurable report usage';end if;
 select * into a from public.forecast_attempts where reservation_id=r.id;
 if not found then raise exception 'Missing attempt fence';end if;
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(r.id,p_input,p_output,p_cached,actual,p_request);
 update public.llm_days set reserved_micro=reserved_micro-r.maximum_micro,committed_micro=committed_micro+actual where wat_day=r.wat_day;
 update public.llm_reservations set state='settled' where id=r.id;
 valid:=r.state='reserved' and r.lease_expires_at>clock_timestamp() and public.forecast_validate(p_content,a.snapshot);
 if valid then
  insert into public.forecast_reports(attempt_id,reservation_id,trigger,snapshot,content,provider,model,policy_version) values(a.id,r.id,a.trigger_window,a.snapshot,p_content,r.provider,r.model,'cited-report-v1');
  perform public.forecast_record_status('A cited report was published from stored evidence.');
 else
  perform public.forecast_record_status('Report attempt did not publish. Invalid output or an expired lease consumed its single attempt.');
  begin
   insert into public.app_operational_alerts(kind,detail) values('job_failed','Forecast output failed validation or publication fencing. No model text was retained.');
  exception when others then raise warning 'Forecast validation alert unavailable';end;
 end if;
 return valid;
end $$;

-- Preserve tagging's exact existing settlement implementation behind a workload
-- dispatcher so owner reconciliation uses the original reservation's bound.
alter function public.llm_settle(uuid,integer,integer,integer,text,jsonb) rename to llm_settle_tag;
create function public.llm_settle(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_tag jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.llm_reservations where id=p_reservation and purpose='report') then
  if p_tag is not null then raise exception 'Report publication requires its fenced path';end if;
  return public.forecast_settle(p_reservation,p_input,p_output,p_cached,p_request,null);
 end if;
 return public.llm_settle_tag(p_reservation,p_input,p_output,p_cached,p_request,p_tag);
end $$;
revoke all on function public.llm_settle_tag(uuid,integer,integer,integer,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.forecast_cost_micro(text,text,integer,integer,integer) from public,anon,authenticated;
revoke all on function public.forecast_validate(jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.forecast_record_status(text) from public,anon,authenticated;
revoke all on function public.forecast_reserve(text,text,jsonb,text,text,text) from public,anon,authenticated;
revoke all on function public.forecast_settle(uuid,integer,integer,integer,text,jsonb) from public,anon,authenticated;
revoke all on function public.llm_settle(uuid,integer,integer,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.forecast_cost_micro(text,text,integer,integer,integer) to service_role;
grant execute on function public.forecast_record_status(text) to service_role;
grant execute on function public.forecast_reserve(text,text,jsonb,text,text,text) to service_role;
grant execute on function public.forecast_settle(uuid,integer,integer,integer,text,jsonb) to service_role;
grant execute on function public.llm_settle(uuid,integer,integer,integer,text,jsonb) to service_role;

