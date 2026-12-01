import {seedPublicationGrant} from './fixtures/publication-grant-db.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const enabled = process.env.NGX_STRIP_DISPOSABLE === '1';
const owner = '33000000-0000-4000-8000-000000000001', member = '33000000-0000-4000-8000-000000000002';
const q = v => `'${String(v).replaceAll("'", "''")}'`, json = v => `${q(JSON.stringify(v))}::jsonb`;
function cmd(name, args, env = process.env) { const r = spawnSync(name, args, { env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); }
const sql = (s, env) => cmd('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', s], env);
const svc = (s, env) => sql('set role service_role;' + s, env);
const rejects = (s, env, pattern) => { const r = spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', s], { env, encoding: 'utf8' }); assert.notEqual(r.status, 0, 'SQL unexpectedly succeeded: ' + s); if (pattern)
    assert.match(r.stderr, pattern); };
function parallel(s, env) { return new Promise((resolve, reject) => { const p = spawn('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', 'set role service_role;' + s], { env }); let out = '', err = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.on('error', reject); p.on('close', c => c ? reject(Error(err)) : resolve(out.trim())); }); }
let serial = 0;
function fixture() { const base = process.env.PGDATABASE; if (!base?.includes('disposable'))
    throw Error('Explicit disposable template required'); const name = `ngx_strip_${process.pid}_${++serial}_disposable`; cmd('createdb', ['-T', base, name]); const env = { ...process.env, PGDATABASE: name }; if (sql("select to_regclass('public.strip_sources')is not null", env) !== 't')
    sql(readFileSync(new URL('../supabase/migrations/20261130023318_official_market_strip_reconciled.sql', import.meta.url), 'utf8'), env); if(sql("select to_regclass('public.market_ngx_policy_jobs')is not null",env)!=='t')sql(readFileSync(new URL('../supabase/migrations/20261130023333_ngx_robots_policy_reconciled.sql',import.meta.url),'utf8'),env); sql(`insert into public.app_signup_permits(email)values('strip-owner@synthetic.test'),('strip-member@synthetic.test')on conflict do nothing;insert into auth.users(id,email)values('${owner}','strip-owner@synthetic.test'),('${member}','strip-member@synthetic.test')on conflict do nothing;insert into public.app_allowlist(user_id,email,role,status)values('${owner}','strip-owner@synthetic.test','owner','active'),('${member}','strip-member@synthetic.test','member','active')on conflict(user_id)do nothing;update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';`, env); seedPolicy(env); return { env, date: sql("select(clock_timestamp()at time zone'Africa/Lagos')::date", env), close: () => cmd('dropdb', [name]) }; }
const urls = { nfem: 'https://www.cbn.gov.ng/api/GetAllNFEM_Rates', ntb: 'https://www.cbn.gov.ng/api/GetAllSecuritiesNTB', eia: 'https://www.eia.gov/dnav/pet/hist/RBRTEd.htm' };
// Synthetic disposable-only robots evidence; no source policy was fetched.
const policyBody=Buffer.from('User-agent: *\nAllow: /\n'),policySha=createHash('sha256').update(policyBody).digest('hex');
function seedPolicy(env){sql(`insert into public.market_ngx_policy_cache(body_base64,body_sha256,not_published)values(${q(policyBody.toString('base64'))},${q(policySha)},false);insert into public.market_ngx_policy_jobs(policy_date,status,expires_at,body_sha256,not_published)values((clock_timestamp()at time zone'Africa/Lagos')::date,'ready',clock_timestamp()+interval'90 seconds',${q(policySha)},false)`,env);}
function bindPolicy(permit,url,env){return svc(`select public.market_bind_ngx_policy('${permit}',${q(url)},${q(policySha)},true)`,env);}
const body = Buffer.from('synthetic official source fixture'), sha = createHash('sha256').update(body).digest('hex'), pdfSha = createHash('sha256').update(Buffer.from('%PDF-')).digest('hex');
const cache = (url, bytes = body) => ({ url, body: bytes.toString('base64'), sha: createHash('sha256').update(bytes).digest('hex'), etag: null, lastModified: null });
const observation = (source, date, value = '100') => ({ series: source === 'nfem' ? 'cbn_nfem_weighted_ngn_per_usd' : source === 'ntb' ? 'cbn_ntb_364_issue_pct' : 'eia_brent_spot_fob_usd_bbl', value, observedOn: date, sourceUrl: urls[source], ...(source === 'ntb' ? { maturityOn: '2027-12-31' } : {}) });
function activate(source, env) { assert.equal(svc(`select public.strip_set_source('${owner}','${source}',true)`, env), 't'); }
const claim = (source, env) => svc(`select public.strip_claim('${source}','${owner}')`, env);
const admit = (source, token, url, env) => svc(`select public.strip_admit('${source}','${token}',${q(url)})`, env);
const finish = (source, token, records, docs = [cache(urls[source])], digest = sha) => `select public.strip_finish('${source}','${token}',${json(records)},${q(digest)},${json(docs)},'{"status":"allowed"}'::jsonb)`;
const cover = date => `https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20${date.slice(8)}-${date.slice(5, 7)}-${date.slice(0, 4)}.pdf`;
const summary = date => `https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${date.slice(8)}-${date.slice(5, 7)}-${date.slice(0, 4)}.pdf`;
const indexRows = date => [{ series: 'ngx_asi_price', value: '100001.25', observedOn: date, sourceUrl: cover(date) }, { series: 'ngx_30_price', value: '3000.55', observedOn: date, sourceUrl: cover(date) }];
const priceRows = date => [{ symbol: 'STRIPTEST', name: 'STRIP TEST PLC', sector: null, market: 'NGX', currency: 'NGN', tradeDate: date, close: 100, open: null, high: null, low: null, volume: 1000, changePct: null, marketCap: 1000000 }];
function daily(date, env, slot = '16:30') { const token = svc(`select public.market_claim_scheduler_slot('${date}','${slot}')`, env); assert.match(token, /^[a-f0-9-]{36}$/);seedPublicationGrant(sql,env,date,slot); return token; }
function ngxRequest(date, slot, token, url, env) { sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds'", env); const permit = svc(`select public.market_begin_ngx_request('${date}','${slot}','${token}')`, env); bindPolicy(permit,url,env);return { permit, grant: svc(`select public.market_admit_ngx_document('${permit}',${q(url)})`, env) }; }
test('strip tables deny all Data API/AI privileges and worker writes require narrow RPCs; observations append only', { skip: !enabled }, () => { const f = fixture(); try {
    assert.equal(sql("select bool_and(relrowsecurity)from pg_class where oid=any(array['public.strip_sources'::regclass,'public.strip_jobs'::regclass,'public.strip_cache'::regclass,'public.strip_observations'::regclass,'public.market_strip_bundles', 'public.market_daily_documents'::regclass,'public.strip_control_events'::regclass,'public.market_daily_documents'::regclass])", f.env), 't');
    assert.equal(sql("select bool_or(has_table_privilege(r.rolname,t,'select,insert,update,delete'))from pg_roles r cross join unnest(array['public.strip_sources','public.strip_jobs','public.strip_cache','public.strip_observations','public.market_strip_bundles', 'public.market_daily_documents','public.strip_control_events','public.market_daily_documents'])t where r.rolname in('anon','authenticated','ai_proposer','auto_approver')", f.env), 'f');
    assert.equal(sql("select bool_or(has_function_privilege(r.rolname,p.oid,'execute'))from pg_roles r cross join pg_proc p join pg_namespace n on n.oid=p.pronamespace where r.rolname in('anon','authenticated','ai_proposer','auto_approver')and n.nspname='public'and(p.proname like 'strip_%'or p.proname in('market_import_daily_bundle','market_bundle_price_failed','market_admit_ngx_document','market_finish_price_only_bundle'))", f.env), 'f');
    for (const role of ['anon', 'authenticated']) {
        rejects(`set role ${role};select public.strip_latest()`, f.env);
        rejects(`set role ${role};select public.strip_claim('nfem','${owner}')`, f.env);
    }
    rejects(`set role service_role;select public.strip_insert_observations('nfem',${json([observation('nfem', f.date)])},${q(sha)})`, f.env);
    rejects(`set role service_role;insert into public.strip_sources(id)values('fake')`, f.env);
    activate('nfem', f.env);
    const token = claim('nfem', f.env);
    assert.equal(admit('nfem', token, urls.nfem, f.env), 't');
    assert.equal(svc(finish('nfem', token, [observation('nfem', f.date)]), f.env), 't');
    rejects('update public.strip_observations set value=1', f.env, /append only/);
    rejects('delete from public.strip_observations', f.env, /append only/);
    assert.equal(sql("select count(*)from public.strip_control_events where source_id='nfem'", f.env), '1');
    rejects('update public.strip_control_events set enabled=false', f.env, /append only/);
    rejects('delete from public.strip_control_events', f.env, /append only/);
    assert.equal(sql("select count(*)from public.app_operational_alerts where strip_source_id='nfem'", f.env), '0', 'Source controls must not create failure banners');
}
finally {
    f.close();
} });
test('initial owner allowance consumes once, concurrent starts do not duplicate and resume never regenerates spent day', { skip: !enabled }, async () => { const f = fixture(); try {
    activate('nfem', f.env);
    rejects(`set role service_role;select public.strip_claim('nfem','${member}')`, f.env, /Owner required/);
    const tokens = await Promise.all([parallel(`select public.strip_claim('nfem','${owner}')`, f.env), parallel(`select public.strip_claim('nfem','${owner}')`, f.env)]);
    assert.equal(tokens.filter(Boolean).length, 1);
    const token = tokens.find(Boolean);
    assert.equal(sql("select initial_claim_available from public.strip_sources where id='nfem'", f.env), 'f');
    assert.equal(svc(`select public.strip_fail('nfem','${token}','fetch_failed')`, f.env), 't');
    assert.equal(claim('nfem', f.env), '');
    svc(`select public.strip_set_source('${owner}','nfem',false);select public.strip_set_source('${owner}','nfem',true)`, f.env);
    assert.equal(claim('nfem', f.env), '');
    assert.equal(sql("select count(*)from public.strip_jobs where source_id='nfem'", f.env), '1');
}
finally {
    f.close();
} });
test('expired-job reclaim preserves admitted URL budget and stale tokens cannot admit/finish/fail', { skip: !enabled }, () => { const f = fixture(); try {
    activate('nfem', f.env);
    const old = '33000000-0000-4000-8000-000000000003';
    sql(`insert into public.strip_jobs(source_id,job_date,token,status,expires_at,admitted_urls)values('nfem','${f.date}','${old}','running',clock_timestamp()-interval'1 second',array[${q(urls.nfem)}])`, f.env);
    const token = claim('nfem', f.env);
    assert.notEqual(token, old);
    assert.equal(admit('nfem', old, urls.nfem, f.env), 'f');
    assert.equal(admit('nfem', token, urls.nfem, f.env), 'f');
    assert.equal(svc(finish('nfem', old, [observation('nfem', f.date)]), f.env), 'f');
    assert.equal(svc(`select public.strip_fail('nfem','${old}','fetch_failed')`, f.env), 'f');
    assert.equal(admit('nfem', token, 'https://www.cbn.gov.ng/robots.txt', f.env), 't');
    svc(`select public.strip_set_source('${owner}','nfem',false)`, f.env);
    assert.equal(admit('nfem', token, 'https://www.cbn.gov.ng/robots.txt', f.env), 'f');
    assert.equal(svc(finish('nfem', token, [observation('nfem', f.date)]), f.env), 'f');
}
finally {
    f.close();
} });
test('finish validates admitted exact URL and actual body hash with atomic rollback on malformed records', { skip: !enabled }, () => { const f = fixture(); try {
    activate('nfem', f.env);
    const token = claim('nfem', f.env);
    rejects('set role service_role;' + finish('nfem', token, [observation('nfem', f.date)]), f.env, /provenance/);
    assert.equal(admit('nfem', token, urls.nfem, f.env), 't');
    rejects(`set role service_role;select public.strip_finish('nfem','${token}',null,${q(sha)},${json([cache(urls.nfem)])},'{"status":"allowed"}'::jsonb)`, f.env);
    rejects(`set role service_role;select public.strip_finish('nfem','${token}',${json([observation('nfem', f.date)])},${q(sha)},${json([cache(urls.nfem)])},'{}'::jsonb)`, f.env);
    assert.equal(sql('select count(*)from public.strip_cache', f.env), '0');
    const forged = { ...cache(urls.nfem), sha: 'a'.repeat(64) };
    rejects('set role service_role;' + finish('nfem', token, [observation('nfem', f.date)], [forged], 'a'.repeat(64)), f.env);
    assert.equal(sql('select count(*)from public.strip_cache', f.env), '0');
    rejects('set role service_role;' + finish('nfem', token, [{ ...observation('nfem', f.date), series: 'ngx_asi_price' }]), f.env);
    assert.equal(sql('select count(*)from public.strip_cache', f.env), '0');
    assert.equal(sql('select count(*)from public.strip_observations', f.env), '0');
    assert.equal(sql("select status from public.strip_jobs where source_id='nfem'", f.env), 'running');
    assert.equal(svc(finish('nfem', token, [observation('nfem', f.date)]), f.env), 't');
    assert.equal(svc(finish('nfem', token, [observation('nfem', f.date)]), f.env), 'f');
}
finally {
    f.close();
} });
test('verified corrections append superseding provenance; duplicate check stays idempotent and clears only its source alert', { skip: !enabled }, () => { const f = fixture(); try {
    for (const source of ['nfem', 'ntb'])
        activate(source, f.env);
    sql("insert into public.app_operational_alerts(kind,detail,strip_source_id)values('job_failed','synthetic source issue','nfem'),('job_failed','independent source issue','ntb')", f.env);
    let token = claim('nfem', f.env);
    admit('nfem', token, urls.nfem, f.env);
    svc(finish('nfem', token, [observation('nfem', f.date)]), f.env);
    assert.equal(sql("select count(*)from public.app_operational_alerts where strip_source_id='nfem'and resolved_at is null", f.env), '0');
    assert.notEqual(sql("select count(*)from public.app_operational_alerts where strip_source_id='ntb'and resolved_at is null", f.env), '0');
    function nextClaim() { sql(`update public.strip_jobs set job_date=job_date-interval'1 day'where source_id='nfem';update public.strip_sources set initial_claim_available=true where id='nfem'`, f.env); return claim('nfem', f.env); }
    token = nextClaim();
    admit('nfem', token, urls.nfem, f.env);
    svc(finish('nfem', token, [observation('nfem', f.date)]), f.env);
    assert.equal(sql('select count(*)from public.strip_observations', f.env), '1');
    sql("delete from public.strip_jobs where source_id='nfem'and job_date<(clock_timestamp()at time zone'Africa/Lagos')::date", f.env);
    token = nextClaim();
    const changed = cache(urls.nfem, Buffer.from('official corrected publication'));
    admit('nfem', token, urls.nfem, f.env);
    svc(finish('nfem', token, [observation('nfem', f.date, '101')], [changed], changed.sha), f.env);
    assert.equal(sql("select count(*)||'|'||count(supersedes)from public.strip_observations", f.env), '2|1');
    assert.equal(svc("select value from public.strip_latest()where series='cbn_nfem_weighted_ngn_per_usd'", f.env), '101');
    for(const expectedCount of[3,3]){
     sql("delete from public.strip_jobs where source_id='nfem'and job_date<(clock_timestamp()at time zone'Africa/Lagos')::date",f.env);token=nextClaim();admit('nfem',token,urls.nfem,f.env);svc(finish('nfem',token,[observation('nfem',f.date)]),f.env);
     assert.equal(sql('select count(*)from public.strip_observations',f.env),String(expectedCount));
     assert.equal(svc("select value from public.strip_latest()where series='cbn_nfem_weighted_ngn_per_usd'",f.env),'100');
    }
    assert.equal(sql("select count(*)||'|'||count(supersedes)||'|'||count(distinct body_sha256)from public.strip_observations",f.env),'3|2|2');
}
finally {
    f.close();
} });
test('NGX bundle commits healthy prices before indices; coverpage obeys one-flight shared10s and per-slot once', { skip: !enabled }, () => { const f = fixture(); try {
    activate('ngx', f.env);
    const token = daily(f.date, f.env);
    sql(`insert into public.market_document_cache(source_url,body_base64,body_sha256)values(${q(summary(f.date))},'JVBERi0=',${q(pdfSha)});`, f.env);
    svc(`select public.market_checkpoint_daily('${f.date}','16:30','${token}',${q(pdfSha)})`, f.env);
    assert.equal(svc(`select public.market_import_daily_bundle('${f.date}','16:30','${token}',${json(priceRows(f.date))},${q(summary(f.date))})`, f.env), '1');
    assert.equal(sql(`select prices_complete||'|'||indices_complete from public.market_strip_bundles where trade_date='${f.date}'`, f.env), 'true|false');
    assert.equal(sql(`select status from public.market_scheduler_claims where trade_date='${f.date}'`, f.env), 'running');
    const request = ngxRequest(f.date, '16:30', token, cover(f.date), f.env);
    assert.equal(request.grant, request.permit);
    const second = svc(`select public.market_begin_ngx_request('${f.date}','16:30','${token}')`, f.env);
    bindPolicy(second,cover(f.date),f.env);
    assert.equal(svc(`select public.market_admit_ngx_document('${second}',${q(cover(f.date))})`, f.env), '');
    svc(`select public.market_put_ngx_document('${request.permit}',${q(cover(f.date))},'JVBERi0=',${q(pdfSha)},null,null);select public.market_end_ngx_request('${request.permit}');select public.market_mark_daily_document('${f.date}','16:30','${token}','coverpage','validated');select public.market_mark_daily_document('${f.date}','16:30','${token}','coverpage','validated')`, f.env);
    assert.equal(svc(`select public.market_admit_ngx_document('${second}',${q(cover(f.date))})`, f.env), '');
    sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds'", f.env);
    assert.equal(svc(`select public.market_admit_ngx_document('${second}',${q(cover(f.date))})`, f.env), '', 'same admitted slot document cannot repeat after pacing interval');
    assert.equal(svc(`select public.strip_finish_ngx('${f.date}','16:30','${token}',${json(indexRows(f.date))},${q(pdfSha)})`, f.env), 't');
    assert.equal(sql(`select prices_complete||'|'||indices_complete from public.market_strip_bundles where trade_date='${f.date}'`, f.env), 'true|true');
    assert.equal(sql(`select status from public.market_scheduler_claims where trade_date='${f.date}'`, f.env), 'success');
    assert.equal(sql('select count(*)from public.strip_observations', f.env), '2');
}
finally {
    f.close();
} });
test('index failure retains prices and import success, and historical coverpage has no source allowance', { skip: !enabled }, () => { const f = fixture(); try {
    activate('ngx', f.env);
    const token = daily(f.date, f.env);
    sql(`insert into public.market_document_cache(source_url,body_base64,body_sha256)values(${q(summary(f.date))},'JVBERi0=',${q(pdfSha)})`, f.env);
    svc(`select public.market_checkpoint_daily('${f.date}','16:30','${token}',${q(pdfSha)});select public.market_import_daily_bundle('${f.date}','16:30','${token}',${json(priceRows(f.date))},${q(summary(f.date))})`, f.env);
    const before = sql('select count(*)from public.market_import_runs', f.env);
    assert.equal(svc(`select public.strip_finish_ngx('${f.date}','16:30','${token}',null,null,'invalid_document')`, f.env), 't');
    assert.equal(sql('select count(*)from public.market_import_runs', f.env), before);
    assert.equal(sql("select count(*)from public.market_eod_prices where symbol='STRIPTEST'", f.env), '1');
    assert.equal(sql("select status from public.market_import_runs order by observed_at desc limit1".replace('limit1', 'limit 1'), f.env), 'success');
    svc(`select public.market_history_start('${owner}')`, f.env);
    const c = JSON.parse(svc('select row_to_json(x)from public.market_history_claim()x', f.env));
    const permit = svc(`select public.market_history_begin_request('${c.trade_date}','${c.lease_token}')`, f.env);
    assert.equal(svc(`select public.market_admit_ngx_document('${permit}',${q(cover(c.trade_date))})`, f.env), '');
    assert.equal(sql("select count(*)from public.market_ngx_request_history where document='coverpage'", f.env), '0');
}
finally {
    f.close();
} });
test('price failure preserves verified indices and later shared retry admits only missing documents with global pacing', { skip: !enabled }, () => { const f = fixture(); try {
    activate('ngx', f.env);
    const token = daily(f.date, f.env), first = ngxRequest(f.date, '16:30', token, summary(f.date), f.env);
    assert.equal(first.grant, first.permit);
    svc(`select public.market_end_ngx_request('${first.permit}')`, f.env);
    const permit = svc(`select public.market_begin_ngx_request('${f.date}','16:30','${token}')`, f.env);
        bindPolicy(permit,cover(f.date),f.env);
    assert.equal(svc(`select public.market_admit_ngx_document('${permit}',${q(cover(f.date))})`, f.env), '', 'coverpage cannot overtake the summary request-start clock');
    sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds'", f.env);
    assert.equal(svc(`select public.market_admit_ngx_document('${permit}',${q(cover(f.date))})`, f.env), permit);
    svc(`select public.market_put_ngx_document('${permit}',${q(cover(f.date))},'JVBERi0=',${q(pdfSha)},null,null);select public.market_end_ngx_request('${permit}');select public.market_mark_daily_document('${f.date}','16:30','${token}','coverpage','validated');select public.market_bundle_price_failed('${f.date}','16:30','${token}')`, f.env);
    assert.equal(svc(`select public.strip_finish_ngx('${f.date}','16:30','${token}',${json(indexRows(f.date))},${q(pdfSha)})`, f.env), 't');
    assert.equal(sql(`select prices_complete||'|'||indices_complete from public.market_strip_bundles where trade_date='${f.date}'`, f.env), 'false|true');
    assert.equal(sql('select count(*)from public.strip_observations', f.env), '2');
    assert.equal(sql("select count(*)from public.market_eod_prices where symbol='STRIPTEST'", f.env), '0');
    assert.equal(sql(`select status from public.market_scheduler_claims where trade_date='${f.date}'and slot='16:30'`, f.env), 'failed');
    const retry = daily(f.date, f.env, '17:00'), duplicate = ngxRequest(f.date, '17:00', retry, cover(f.date), f.env);
    assert.equal(duplicate.grant, '', 'successful indices cannot spend another shared retry document allowance');
    const missing = ngxRequest(f.date, '17:00', retry, summary(f.date), f.env);
    assert.equal(missing.grant, missing.permit, 'missing prices keep the existing retry allowance');
}
finally {
    f.close();
} });

test('source-specific numeric guards retain zero bills and legitimate headline deflation without admitting negative FX',{skip:!enabled},()=>{const f=fixture();try{const nbsUrl='https://microdata.nigerianstat.gov.ng/index.php/catalog/154/download/9999';for(const source of['nbs','nfem','ntb'])activate(source,f.env);const nbsToken=claim('nbs',f.env);admit('nbs',nbsToken,nbsUrl,f.env);const nbs=value=>({series:'nbs_headline_yoy_base2024',value,observedOn:f.date.slice(0,7)+'-01',referenceMonth:f.date.slice(0,7),releasedOn:f.date,sourceUrl:nbsUrl});rejects('set role service_role;'+finish('nbs',nbsToken,[nbs('-100.01')],[cache(nbsUrl)]),f.env);assert.equal(svc(finish('nbs',nbsToken,[nbs('-0.25')],[cache(nbsUrl)]),f.env),'t');assert.equal(svc("select value from public.strip_latest()where series='nbs_headline_yoy_base2024'",f.env),'-0.25');const fxToken=claim('nfem',f.env);admit('nfem',fxToken,urls.nfem,f.env);for(const value of['0','-0.25'])rejects('set role service_role;'+finish('nfem',fxToken,[observation('nfem',f.date,value)]),f.env);const billToken=claim('ntb',f.env);admit('ntb',billToken,urls.ntb,f.env);assert.equal(svc(finish('ntb',billToken,[observation('ntb',f.date,'0')]),f.env),'t');assert.equal(svc("select value from public.strip_latest()where series='cbn_ntb_364_issue_pct'",f.env),'0');}finally{f.close();}});

function session(env, name) {
    const child = spawn('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], { env: { ...env, PGAPPNAME: name } });
    const state = { child, out: '', err: '', settled: false };
    child.stdout.on('data', bytes => { state.out += bytes; });
    child.stderr.on('data', bytes => { state.err += bytes; });
    child.stdin.on('error', () => {});
    state.done = new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', code => { state.settled = true; if(code===0)resolve(state.out.trim());else reject(Error(state.err)); });
    });
    // A later assertion may fail while the SQL backend is still blocked. Keep
    // rejection observed until the finally block releases all transactions.
    state.done.catch(() => {});
    state.send = text => child.stdin.write(text + '\n');
    return state;
}
async function eventually(check, message) {
    const deadline = Date.now() + 1800;
    while (Date.now() < deadline) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(message);
}
const waitingForLock = (env, name) => sql(`select count(*)from pg_stat_activity where application_name=${q(name)} and wait_event_type='Lock'`, env) === '1';

test('source stop serializes with coverpage admission blocked on shared clock and fences its subsequent cache write', { skip: !enabled }, async () => {
    const f = fixture(), suffix = `${process.pid}_${serial}`;
    let blocker, admission, stop;
    try {
        activate('ngx', f.env);
        const token = daily(f.date, f.env);
        sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds'", f.env);
        const permit = svc(`select public.market_begin_ngx_request('${f.date}','16:30','${token}')`, f.env);
        bindPolicy(permit,cover(f.date),f.env);
        blocker = session(f.env, `strip_clock_${suffix}`);
        blocker.send("begin;select 1 from public.market_ngx_request_clock for update;select 'CLOCK_LOCKED';");
        await eventually(() => blocker.out.includes('CLOCK_LOCKED'), 'Clock fixture must hold its row lock');
        admission = session(f.env, `strip_admit_${suffix}`);
        admission.send(`set role service_role;select public.market_admit_ngx_document('${permit}',${q(cover(f.date))});\\q`);
        await eventually(() => waitingForLock(f.env, `strip_admit_${suffix}`), 'Coverpage admission must reach the blocked shared clock');
        stop = session(f.env, `strip_stop_${suffix}`);
        stop.send(`set role service_role;select public.strip_set_source('${owner}','ngx',false);\\q`);
        await eventually(() => waitingForLock(f.env, `strip_stop_${suffix}`) || stop.settled, 'Stop must reach its source row lock');
        assert.equal(stop.settled, false, 'Source-only stop must wait for the already admitted transaction, rather than commit ahead of a later network grant');
        assert.equal(sql("select enabled from public.strip_sources where id='ngx'", f.env), 't', 'An uncommitted source stop remains invisible');
        blocker.send('commit;\\q');
        await blocker.done;
        assert.equal(await admission.done, permit);
        assert.equal(await stop.done, 't');
        assert.equal(sql("select enabled||'|'||stopped from public.strip_sources where id='ngx'", f.env), 'false|true');
        assert.equal(svc(`select public.market_admit_ngx_document('${permit}',${q(cover(f.date))})`, f.env), '');
        const later = svc(`select public.market_begin_ngx_request('${f.date}','16:30','${token}')`, f.env);
        if (later) {bindPolicy(later,cover(f.date),f.env);assert.equal(svc(`select public.market_admit_ngx_document('${later}',${q(cover(f.date))})`, f.env), '');}
        rejects(`set role service_role;select public.market_put_ngx_document('${permit}',${q(cover(f.date))},'JVBERi0=',${q(pdfSha)},null,null)`, f.env, /Index collection stopped/);
        assert.equal(sql(`select count(*)from public.market_document_cache where source_url=${q(cover(f.date))}`, f.env), '0');
    } finally {
        if (blocker && !blocker.settled) blocker.send('rollback;\\q');
        await Promise.allSettled([blocker?.done, admission?.done, stop?.done].filter(Boolean));
        f.close();
    }
});

test('price-only continuation finalizes verified prices when owner disables indices after price commit', { skip: !enabled }, () => {
    const f = fixture();
    try {
        activate('ngx', f.env);
        const token = daily(f.date, f.env);
        sql(`insert into public.market_document_cache(source_url,body_base64,body_sha256)values(${q(summary(f.date))},'JVBERi0=',${q(pdfSha)})`, f.env);
        svc(`select public.market_checkpoint_daily('${f.date}','16:30','${token}',${q(pdfSha)});select public.market_import_daily_bundle('${f.date}','16:30','${token}',${json(priceRows(f.date))},${q(summary(f.date))})`, f.env);
        const before = sql('select count(*)from public.market_import_runs', f.env);
        assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','16:30','${token}')`, f.env), 'f', 'Enabled unfinished indices must retain their continuation');
        svc(`select public.strip_set_source('${owner}','ngx',false)`, f.env);
        assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','16:30','${token}')`, f.env), 't');
        assert.equal(sql(`select status from public.market_scheduler_claims where trade_date='${f.date}'and slot='16:30'`, f.env), 'success');
        assert.equal(sql('select count(*)from public.market_import_runs', f.env), before);
        assert.equal(sql("select count(*)from public.market_eod_prices where symbol='STRIPTEST'", f.env), '1');
        assert.equal(sql(`select prices_complete||'|'||indices_complete from public.market_strip_bundles where trade_date='${f.date}'`, f.env), 'true|false');
        assert.equal(sql('select count(*)from public.strip_observations', f.env), '0');
        assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','16:30','${token}')`, f.env), 't', 'Successful price-only completion is idempotent');
        rejects(`set role anon;select public.market_finish_price_only_bundle('${f.date}','16:30','${token}')`, f.env);
        activate('ngx',f.env);
        sql(`update public.market_scheduler_claims set status='running'where trade_date='${f.date}'and slot='16:30'`,f.env);
        svc('select public.market_set_ngx_collection(false)',f.env);
        assert.equal(sql("select enabled||'|'||stopped from public.strip_sources where id='ngx'",f.env),'true|false','Only global collection is stopped in this regression');
        assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','16:30','${token}')`,f.env),'t');
        assert.equal(sql(`select status from public.market_scheduler_claims where trade_date='${f.date}'and slot='16:30'`,f.env),'success');
        assert.equal(sql('select count(*)from public.market_import_runs',f.env),before);
        assert.equal(sql(`select status from public.market_import_runs where source_url=${q(summary(f.date))}order by observed_at desc limit 1`,f.env),'success');
        assert.equal(sql('select count(*)from public.strip_observations',f.env),'0');
    } finally { f.close(); }
});

test('successful download checkpoints survive crashes across slots, coverpage step preserves summary SHA and only actual parse failure releases document',{skip:!enabled},()=>{
 const f=fixture();try{
  activate('ngx',f.env);const first=daily(f.date,f.env),request=ngxRequest(f.date,'16:30',first,summary(f.date),f.env);
  assert.equal(request.grant,request.permit);
  svc(`select public.market_put_ngx_document('${request.permit}',${q(summary(f.date))},'JVBERi0=',${q(pdfSha)},null,null);select public.market_end_ngx_request('${request.permit}');select public.market_checkpoint_daily('${f.date}','16:30','${first}',${q(pdfSha)});select public.market_checkpoint_daily('${f.date}','16:30','${first}',null);`,f.env);
  assert.equal(sql(`select status||'|'||body_sha256 from public.market_daily_documents where trade_date='${f.date}'and document='summary'`,f.env),'downloaded|'+pdfSha);
  assert.equal(sql(`select summary_sha256 from public.market_daily_continuations where trade_date='${f.date}'and slot='16:30'`,f.env),pdfSha);
  // A successful download, followed by a crashed or failed bundle, does not
  // authorize fetching that document again in the next existing slot.
  svc(`select public.market_finish_scheduler_slot('${f.date}','16:30','${first}','failed',${q(summary(f.date))})`,f.env);
  const second=daily(f.date,f.env,'17:00'),duplicate=ngxRequest(f.date,'17:00',second,summary(f.date),f.env);
  assert.equal(duplicate.grant,'');svc(`select public.market_end_ngx_request('${duplicate.permit}')`,f.env);
  assert.equal(svc(`select public.market_mark_daily_document('${f.date}','17:00','${second}','summary','validated')`,f.env),'t');
  const coverRequest=ngxRequest(f.date,'17:00',second,cover(f.date),f.env);assert.equal(coverRequest.grant,coverRequest.permit);
  svc(`select public.market_put_ngx_document('${coverRequest.permit}',${q(cover(f.date))},'JVBERi0=',${q(pdfSha)},null,null);select public.market_end_ngx_request('${coverRequest.permit}');select public.market_mark_daily_document('${f.date}','17:00','${second}','coverpage','validated');select public.market_finish_scheduler_slot('${f.date}','17:00','${second}','failed',${q(summary(f.date))})`,f.env);
  const third=daily(f.date,f.env,'18:00'),coverDuplicate=ngxRequest(f.date,'18:00',third,cover(f.date),f.env);
  assert.equal(coverDuplicate.grant,'');svc(`select public.market_end_ngx_request('${coverDuplicate.permit}')`,f.env);
  assert.equal(svc(`select public.strip_finish_ngx('${f.date}','18:00','${third}',${json(indexRows(f.date))},${q(pdfSha)})`,f.env),'t');
  assert.equal(sql("select count(*)from public.market_ngx_request_history where document='coverpage'",f.env),'1');
 }finally{f.close();}
});

test('expired-date index continuation retires under its live fence and releases the oldest queue without changing successful prices',{skip:!enabled},()=>{
 const f=fixture();try{
  activate('ngx',f.env);
  const old=sql("select((clock_timestamp()at time zone'Africa/Lagos')::date-2)",f.env),newer=sql("select((clock_timestamp()at time zone'Africa/Lagos')::date-1)",f.env);
  const seedToken='33000000-0000-4000-8000-000000000099';
  sql("insert into public.market_instruments(market,symbol,currency,name)values('NGX','STRIPTEST','NGN','STRIP TEST PLC')",f.env);
  for(const d of[old,newer])sql(`insert into public.market_scheduler_claims(market,trade_date,slot,status,lease_token,lease_expires_at,started_at)values('NGX','${d}','18:00','running','${seedToken}',clock_timestamp()-interval'1 second',clock_timestamp()-interval'100 seconds');insert into public.market_daily_continuations(trade_date,slot,due_at)values('${d}','18:00',clock_timestamp()-interval'1 second');insert into public.market_strip_bundles(trade_date,prices_complete)values('${d}',true);insert into public.market_import_runs(market,status,source_url)values('NGX','success',${q(summary(d))});insert into public.market_eod_prices(market,symbol,trade_date,currency,close,source_url)values('NGX','STRIPTEST','${d}','NGN',100,${q(summary(d))})`,f.env);
  const before=sql('select jsonb_agg(to_jsonb(r)order by source_url)from public.market_import_runs r',f.env);
  const pricesBefore=sql('select jsonb_agg(to_jsonb(p)order by trade_date)from public.market_eod_prices p',f.env);
  const continuation=svc('select row_to_json(c)from public.market_claim_daily_continuation()c',f.env);
  if(sql("select to_regclass('public.market_publication_imports')is not null",f.env)==='t'){
   // Unbound pre-publication work has no renewable source authority. Both old
   // queue entries retire together; retained successful prices remain intact.
   assert.equal(continuation,'');assert.equal(svc('select count(*)from public.market_claim_daily_continuation()',f.env),'0');
   assert.equal(sql(`select count(*)from public.market_scheduler_claims where trade_date in('${old}','${newer}')and status='expired'`,f.env),'2');
   for(const d of[old,newer]){
    const retiredToken=sql(`select lease_token from public.market_scheduler_claims where trade_date='${d}'and slot='18:00'`,f.env);assert.notEqual(retiredToken,seedToken);
    assert.equal(svc(`select public.strip_finish_ngx('${d}','18:00','${seedToken}','[]',null,'fetch_failed')`,f.env),'f','Stale token cannot retire legacy work');
    assert.equal(svc(`select public.strip_finish_ngx('${d}','18:00','${retiredToken}','[]',null,'fetch_failed')`,f.env),'f','Expired retired claim cannot publish index status');
    assert.equal(sql(`select prices_complete||'|'||indices_complete||'|'||coalesce(index_error,'none')from public.market_strip_bundles where trade_date='${d}'`,f.env),'true|false|none');
   }
   assert.equal(sql('select jsonb_agg(to_jsonb(r)order by source_url)from public.market_import_runs r',f.env),before,'Successful price records remain byte-for-byte unchanged');
   assert.equal(sql('select jsonb_agg(to_jsonb(p)order by trade_date)from public.market_eod_prices p',f.env),pricesBefore,'Committed price values and provenance remain unchanged');
   assert.equal(sql('select count(*)from public.market_ngx_request_history',f.env),'0');assert.equal(sql('select count(*)from public.strip_observations',f.env),'0');
   assert.equal(sql("select count(*)from public.app_operational_alerts where kind='price_import_failed'",f.env),'0');return;
  }
  const first=JSON.parse(continuation);assert.equal(first.trade_date,old);assert.notEqual(first.token,seedToken);
  assert.equal(svc(`select public.strip_finish_ngx('${old}','18:00','${seedToken}','[]',null,'fetch_failed')`,f.env),'f','Stale token cannot retire the live claim');
  sql(`update public.market_scheduler_claims set lease_expires_at=clock_timestamp()-interval'1 second'where trade_date='${old}'`,f.env);
  assert.equal(svc(`select public.strip_finish_ngx('${old}','18:00','${first.token}','[]',null,'fetch_failed')`,f.env),'f','Expired lease cannot retire work');
  sql(`update public.market_scheduler_claims set lease_expires_at=clock_timestamp()+interval'90 seconds'where trade_date='${old}'`,f.env);
  assert.equal(svc(`select public.strip_finish_ngx('${old}','18:00','${first.token}','[]',null,'fetch_failed')`,f.env),'t');
  assert.equal(sql(`select status from public.market_scheduler_claims where trade_date='${old}'and slot='18:00'`,f.env),'failed');
  assert.equal(sql(`select prices_complete||'|'||indices_complete||'|'||index_error from public.market_strip_bundles where trade_date='${old}'`,f.env),'true|false|fetch_failed');
  assert.equal(sql('select jsonb_agg(to_jsonb(r)order by source_url)from public.market_import_runs r',f.env),before,'Successful price records remain byte-for-byte unchanged');
  assert.equal(sql('select jsonb_agg(to_jsonb(p)order by trade_date)from public.market_eod_prices p',f.env),pricesBefore,'Committed price values and provenance remain unchanged');
  const next=JSON.parse(svc('select row_to_json(c)from public.market_claim_daily_continuation()c',f.env));assert.equal(next.trade_date,newer,'Old retired work no longer blocks newer daily continuations');
  assert.equal(sql('select count(*)from public.market_ngx_request_history',f.env),'0');assert.equal(sql('select count(*)from public.strip_observations',f.env),'0');
  assert.equal(sql("select count(*)from public.app_operational_alerts where kind='price_import_failed'",f.env),'0');
 }finally{f.close();}
});

test('cached prior-session recovery permits only the existing later-slot summary reconfirmation, never another same-slot attempt',{skip:!enabled},()=>{
 const f=fixture();try{
  activate('ngx',f.env);const first=daily(f.date,f.env),download=ngxRequest(f.date,'16:30',first,summary(f.date),f.env);
  assert.equal(download.grant,download.permit);
  svc(`select public.market_put_ngx_document('${download.permit}',${q(summary(f.date))},'JVBERi0=',${q(pdfSha)},null,null);select public.market_end_ngx_request('${download.permit}')`,f.env);
  assert.equal(sql(`select status from public.market_daily_documents where trade_date='${f.date}'and document='summary'`,f.env),'downloaded');
  sql(`update public.market_scheduler_claims set lease_expires_at=clock_timestamp()-interval'1 second',started_at=clock_timestamp()-interval'100 seconds'where trade_date='${f.date}'and slot='16:30'`,f.env);
  const next=daily(f.date,f.env,'17:00'),blocked=ngxRequest(f.date,'17:00',next,summary(f.date),f.env);
  assert.equal(blocked.grant,'','Unvalidated downloaded bytes cannot silently acquire another request');svc(`select public.market_end_ngx_request('${blocked.permit}')`,f.env);
  assert.equal(svc(`select public.market_mark_daily_document('${f.date}','17:00','${next}','summary','awaiting_session')`,f.env),'t');
  const reconfirm=ngxRequest(f.date,'17:00',next,summary(f.date),f.env);assert.equal(reconfirm.grant,reconfirm.permit);
  svc(`select public.market_put_ngx_document('${reconfirm.permit}',${q(summary(f.date))},'JVBERi0=',${q(pdfSha)},null,null);select public.market_end_ngx_request('${reconfirm.permit}');select public.market_mark_daily_document('${f.date}','17:00','${next}','summary','awaiting_session')`,f.env);
  const duplicate=ngxRequest(f.date,'17:00',next,summary(f.date),f.env);assert.equal(duplicate.grant,'','Marking prior-session evidence never resets the same-slot budget');svc(`select public.market_end_ngx_request('${duplicate.permit}')`,f.env);
  assert.equal(sql("select count(*)from public.market_ngx_request_history where document='summary'",f.env),'2');
  assert.equal(sql(`select attempt_count from public.market_scheduler_claims where trade_date='${f.date}'and slot='17:00'`,f.env),'1');
 }finally{f.close();}
});
