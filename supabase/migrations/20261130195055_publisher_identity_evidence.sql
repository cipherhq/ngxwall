-- Reviewed Release A only: primary publisher governance, not article originality.
-- No network, new source enablement, tag/cluster mutation, or request/budget change.
create table public.news_publisher_verifications (
 source_id text not null references public.news_sources(id),
 manifest_version text not null check(manifest_version='data-readiness-publishers-v1'),
 publisher_group text not null check(publisher_group=source_id),
 evidence_kind text not null check(evidence_kind='research_excerpt'),
 canonical_facts text not null check(octet_length(canonical_facts) between 1 and 4096),
 normalized_fact_sha256 text not null check(normalized_fact_sha256 ~ '^[0-9a-f]{64}$'),
 body_sha256 text check(body_sha256 is null),
 research_date date not null check(research_date=date '2026-11-30'),
 verified_at timestamptz not null default clock_timestamp(),
 reviewer_role text not null check(reviewer_role='R2 Requirements Validator'),
 reviewer_identity text not null check(reviewer_identity='/root/r2_data_spec'),
 spec_version text not null check(spec_version='data-readiness-A-v1'),
 primary key(source_id,manifest_version),
 check(source_id in ('punch','nairametrics')),
 check((canonical_facts::jsonb->>'version')=manifest_version),
 check((canonical_facts::jsonb->>'sourceId')=source_id),
 check((canonical_facts::jsonb->>'publisherGroup')=publisher_group),
 check(normalized_fact_sha256=pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(canonical_facts,'UTF8')),'hex')),
 check((verified_at at time zone 'UTC')::date>=research_date)
);
alter table public.news_publisher_verifications enable row level security;
revoke all on public.news_publisher_verifications from public,anon,authenticated,service_role;
grant select on public.news_publisher_verifications to service_role;
comment on column public.news_publisher_verifications.normalized_fact_sha256 is
 'SHA-256 of exact canonical UTF-8 research-fact JSON; never a source-response body hash.';
comment on table public.news_publisher_verifications is
 'Reviewed separate publishing/control groups. Not a beneficial-ownership audit, original-reporting proof or article-level corroboration.';

create function public.news_reject_publisher_verification_mutation() returns trigger
language plpgsql set search_path='' as $$
begin raise exception 'Publisher verification history is append only'; end $$;
revoke all on function public.news_reject_publisher_verification_mutation() from public,anon,authenticated,service_role;
create trigger news_publisher_verifications_immutable before update or delete
 on public.news_publisher_verifications for each row execute function public.news_reject_publisher_verification_mutation();
create trigger news_publisher_verifications_no_truncate before truncate
 on public.news_publisher_verifications for each statement execute function public.news_reject_publisher_verification_mutation();

-- Migration-owner only, fixed manifest, SECURITY INVOKER: no runtime/API promotion.
-- All source rows are locked in the same order before checking or changing either.
create function public.news_apply_publisher_manifest() returns integer
language plpgsql security invoker set search_path='' as $$
declare item record; source_row public.news_sources%rowtype;
 proof public.news_publisher_verifications%rowtype; added integer:=0;
begin
 perform 1 from public.news_sources where id in ('punch','nairametrics') order by id for update;
 if (select count(*) from public.news_sources where id in ('punch','nairametrics'))<>2 then
  raise exception 'Reviewed publisher source missing';
 end if;
 for item in select * from (values
 ('punch','{"version":"data-readiness-publishers-v1","sourceId":"punch","publisherGroup":"punch","evidence":[{"url":"https://punchng.com/about-us/","normalizedFact":"PUNCH (Nigeria) Limited identifies its publishing company and Aboderin founding leadership and separate board/management"}]}','8a0d58302856b870fd7d8ef92c4fd7a7ac78f163f2e232106c995fbc5fe29c48'),
 ('nairametrics','{"version":"data-readiness-publishers-v1","sourceId":"nairametrics","publisherGroup":"nairametrics","evidence":[{"url":"https://nairametrics.com/about-nairametrics/","normalizedFact":"Nairametrics identifies founder/CEO Ugochukwu Obi-Chukwu"},{"url":"https://nairametrics.com/2019/03/06/about-nairametrics-com-and-its-management-and-editorial-team/","normalizedFact":"Nairametrics Financial Advocates Limited is identified as owner."}]}','5a57eb28ef19fccb29903449f8f77a55e2ce672e9847fb7996869c172d66e0cf')
 ) as frozen(source_id,canonical_facts,fact_sha) loop
  select * into strict source_row from public.news_sources where id=item.source_id;
  if source_row.publisher_group is distinct from item.source_id or source_row.source_type is distinct from 'news' then
   raise exception 'Reviewed publisher identity changed';
  end if;
  select * into proof from public.news_publisher_verifications where source_id=item.source_id and manifest_version='data-readiness-publishers-v1';
  if found then
   if proof.canonical_facts is distinct from item.canonical_facts or proof.normalized_fact_sha256 is distinct from item.fact_sha
    or proof.publisher_group is distinct from item.source_id or source_row.independence_verified is distinct from true then
    raise exception 'Reviewed publisher evidence conflict';
   end if;
  else
   if source_row.independence_verified is distinct from false then
    raise exception 'Reviewed publisher expected unverified state';
   end if;
   insert into public.news_publisher_verifications(source_id,manifest_version,publisher_group,evidence_kind,canonical_facts,normalized_fact_sha256,body_sha256,research_date,reviewer_role,reviewer_identity,spec_version)
   values(item.source_id,'data-readiness-publishers-v1',item.source_id,'research_excerpt',item.canonical_facts,item.fact_sha,null,date '2026-11-30','R2 Requirements Validator','/root/r2_data_spec','data-readiness-A-v1');
   update public.news_sources set independence_verified=true where id=item.source_id and publisher_group=item.source_id and not independence_verified;
   if not found then raise exception 'Reviewed publisher promotion fence rejected'; end if;
   added:=added+1;
  end if;
 end loop;
 return added;
end $$;
revoke all on function public.news_apply_publisher_manifest() from public,anon,authenticated,service_role;
select public.news_apply_publisher_manifest();
