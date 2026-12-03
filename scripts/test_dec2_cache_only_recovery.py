"""Exercise the disabled, one-use Dec 2 transaction only in a disposable DB.

Set DEC2_CACHE_ONLY_TEST=1 and PGDATABASE to a new empty database whose name
contains 'disposable'. Never run this against production.
"""
import base64
import hashlib
import os
from pathlib import Path
import subprocess
import unittest
import dec2_cache_protocol as protocol

ROOT=Path(__file__).resolve().parent

def query(sql, success=True):
    result=subprocess.run(['psql','-X','-qAt','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True,check=False)
    if (result.returncode==0)!=success:
        raise AssertionError((result.returncode,result.stdout,result.stderr))
    return result.stdout.strip(),result.stderr.strip()

@unittest.skipUnless(os.getenv('DEC2_CACHE_ONLY_TEST')=='1','requires an explicitly enabled disposable database')
class CacheOnlyRecoveryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if 'disposable' not in os.environ.get('PGDATABASE','').lower():
            raise RuntimeError('Disposable database name required')
        if query("select to_regclass('public.market_eod_prices') is null")[0]!='t':
            raise RuntimeError('Empty disposable database required')
        summary=base64.b64encode(b'%PDF-synthetic summary').decode()
        shares=base64.b64encode(b'%PDF-synthetic shares').decode()
        summary_sha=hashlib.sha256(b'%PDF-synthetic summary').hexdigest()
        shares_sha=hashlib.sha256(b'%PDF-synthetic shares').hexdigest()
        fixture='''create table public.app_allowlist(user_id uuid primary key,email text,role text,status text);
create table public.market_feature_flags(name text primary key, enabled boolean,revision bigint);
create table public.market_calendar(market text,calendar_date date,is_trading_day boolean,primary key(market,calendar_date));
create table public.market_ngx_request_history(id uuid primary key,trade_date date,document text,kind text);
create table public.market_daily_documents(trade_date date,document text,request_id uuid,source_url text,body_sha256 text,status text,primary key(trade_date,document));
create table public.market_document_cache(source_url text primary key,body_base64 text,body_sha256 text);
create table public.market_instruments(market text,symbol text,currency text,name text,sector text,primary key(market,symbol));
create table public.market_eod_prices(market text,symbol text,trade_date date,currency text,close numeric,open numeric,high numeric,low numeric,volume bigint,change_pct numeric,market_cap numeric,source_url text,primary key(market,symbol,trade_date));
create table public.market_verified_sessions(trade_date date primary key,source_url text,body_sha256 text,row_count int,identities jsonb);
create table public.market_import_runs(id uuid primary key default gen_random_uuid(),market text,status text,source_url text,failure_stage text,failure_reason text,input_id text);
create function public.market_serialize_price_date() returns trigger language plpgsql security definer set search_path='' as $$ begin perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||new.trade_date::text,0)); if TG_OP='UPDATE' and exists(select 1 from public.market_verified_sessions where trade_date=old.trade_date) then raise exception 'Verified history is immutable'; end if; if TG_OP='INSERT' and exists(select 1 from public.market_verified_sessions where trade_date=new.trade_date) and not exists(select 1 from public.market_eod_prices where market=new.market and symbol=new.symbol and trade_date=new.trade_date) then raise exception 'Verified session is immutable'; end if; return new; end $$;
create trigger market_price_date_serialization before insert or update on public.market_eod_prices for each row execute function public.market_serialize_price_date();
insert into public.app_allowlist values('00000000-0000-0000-0000-000000000001','bajideace@gmail.com','owner','active');
insert into public.market_feature_flags values('ngx_collection_enabled',true,1);
insert into public.market_calendar values('NGX','2026-12-02',true);
insert into public.market_ngx_request_history values('00000000-0000-0000-0000-000000000101','2026-12-02','summary','daily'),('00000000-0000-0000-0000-000000000102','2026-12-02','shares','daily');
insert into public.market_daily_documents values
('2026-12-02','summary','00000000-0000-0000-0000-000000000101','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2002-12-2026.pdf','SUMMARY_SHA','downloaded'),
('2026-12-02','shares','00000000-0000-0000-0000-000000000102','https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%2002-12-2026.pdf','SHARES_SHA','validated');
insert into public.market_document_cache values
('https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2002-12-2026.pdf','SUMMARY_BODY','SUMMARY_SHA'),
('https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%2002-12-2026.pdf','SHARES_BODY','SHARES_SHA');'''
        for old,new in [('SUMMARY_BODY',summary),('SHARES_BODY',shares),('SUMMARY_SHA',summary_sha),('SHARES_SHA',shares_sha)]:
            fixture=fixture.replace(old,new)
        query(fixture)
        cls.draft=(ROOT/'dec2-cache-only-recovery.sql').read_text().replace('41c46a7389f42b2dfeaa1b160e852bdca739a09ca91fc27721dc4d39b4d567a3',summary_sha).replace('a6729a70de34b0fda4f8b805ed415185a133dd50bc2364c0a26ba61fc6f5a2e6',shares_sha)
        cls.ready=cls.draft.replace("decision text:='PENDING_OWNER_APPROVAL'","decision text:='call_disposable_test'").replace("expires timestamptz:='2000-01-01 00:00:00+00'","expires timestamptz:=clock_timestamp()+interval '10 minutes'")
        cls.shares=shares
        cls.shares_sha=shares_sha
        protocol.SUMMARY_SHA=summary_sha
        protocol.SHARES_SHA=shares_sha

    def test_fences_and_atomic_publication(self):
        _,error=query(self.draft,False);self.assertIn('Owner decision',error)
        _,error=query(self.ready.replace('"close":566.1','"close":566.2',1),False);self.assertIn('Reviewed rows changed',error)
        _,error=query(self.ready.replace("clock_timestamp()+interval '10 minutes'","clock_timestamp()-interval '1 second'",1),False);self.assertIn('deadline',error)
        query("update public.market_feature_flags set enabled=false")
        _,error=query(self.ready,False);self.assertIn('collection disabled',error)
        attempt='12ad26b6-1c34-4b2c-9bc0-39fd694e1c6d'
        reconciliation_query=protocol.reconciliation_sql('00000000-0000-0000-0000-000000000001','call_disposable_test')
        self.assertEqual(query(reconciliation_query)[0],'0|f|f|f|f|f')
        result=protocol.reconcile_execution('server_rollback',{'price_count':0,'session_exists':False,'matching_session':False,'matching_rows':False,'any_success':False,'matching_success':False})
        self.assertEqual(result,'rollback_confirmed')
        failure_sql=protocol.failure_record_sql(attempt,error.splitlines()[0],result)
        inserted_id=query(failure_sql)[0]
        self.assertEqual(protocol.failure_record_outcome(inserted_id,False),'failure_recorded')
        self.assertEqual(query("select status,failure_stage,failure_reason,input_id from public.market_import_runs")[0],
                         'failed|cache_recovery|collection_disabled|2026-12-02:cache-only:'+attempt)
        self.assertEqual(query('select count(*) from public.market_eod_prices')[0],'0')
        query("update public.market_feature_flags set enabled=true;update public.market_calendar set is_trading_day=false")
        _,error=query(self.ready,False);self.assertIn('calendar conflict',error)
        query("update public.market_calendar set is_trading_day=true;update public.app_allowlist set status='disabled'")
        query(self.ready,False)
        query("update public.app_allowlist set status='active'; update public.market_document_cache set body_base64='eA==' where source_url like '%SHARES%'")
        _,error=query(self.ready,False);self.assertIn('evidence changed',error)
        query("delete from public.market_document_cache where source_url like '%SHARES%'")
        _,error=query(self.ready,False);self.assertIn('documents unavailable',error)
        query("insert into public.market_document_cache values('https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%2002-12-2026.pdf','"+self.shares+"','"+self.shares_sha+"')")
        query("update public.market_ngx_request_history set kind='history' where document='shares'")
        _,error=query(self.ready,False);self.assertIn('evidence changed',error)
        query("update public.market_ngx_request_history set kind='daily' where document='shares'; insert into public.market_instruments values('NGX','DANGREF','NGN','CONFLICT',null)")
        _,error=query(self.ready,False);self.assertIn('identity conflict',error)
        query('delete from public.market_instruments')
        self.assertEqual(query('select count(*) from public.market_eod_prices')[0],'0')
        query(self.ready)
        self.assertEqual(query(reconciliation_query)[0],'147|t|t|t|t|t')
        query("alter table public.market_eod_prices disable trigger market_price_date_serialization; update public.market_eod_prices set close=close+1 where symbol='DANGREF'; alter table public.market_eod_prices enable trigger market_price_date_serialization")
        self.assertEqual(query(reconciliation_query)[0],'147|t|t|f|t|t')
        query("alter table public.market_eod_prices disable trigger market_price_date_serialization; update public.market_eod_prices set close=close-1 where symbol='DANGREF'; alter table public.market_eod_prices enable trigger market_price_date_serialization")
        query("update public.market_verified_sessions set identities=identities||'[{\"symbol\":\"TAMPER\",\"name\":\"TAMPER\"}]'::jsonb")
        self.assertEqual(query(reconciliation_query)[0],'147|t|f|t|t|t')
        query("update public.market_verified_sessions set identities=identities-(jsonb_array_length(identities)-1)")
        query("update public.market_instruments set name='TAMPER' where symbol='DANGREF'")
        self.assertEqual(query(reconciliation_query)[0],'147|t|t|f|t|t')
        query("update public.market_instruments set name='DANGOTE PETROLEUM REFINERY AND PETROCHEMICALS FZE' where symbol='DANGREF'")
        self.assertEqual(query("select count(*),count(*) filter(where symbol='DANGREF' and close=566.1 and volume=30338533) from public.market_eod_prices")[0],'147|1')
        self.assertEqual(query('select row_count,jsonb_array_length(identities) from public.market_verified_sessions')[0],'147|147')
        self.assertEqual(query("select count(*) from public.market_import_runs where status='success' and input_id like '%decision=call_disposable_test%'")[0],'1')
        _,error=query(self.ready,False);self.assertIn('Session already exists',error)
        self.assertEqual(query('select count(*) from public.market_ngx_request_history')[0],'2')

if __name__=='__main__': unittest.main()
