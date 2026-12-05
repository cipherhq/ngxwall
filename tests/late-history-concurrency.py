"""Run against a dedicated ngx_late*_disposable local PostgreSQL fixture."""
import os
import subprocess
import time

if not (os.environ.get('PGDATABASE','').startswith('ngx_late') and os.environ.get('PGDATABASE','').endswith('_disposable')):
    raise SystemExit('Requires the dedicated disposable test database')

def query(sql):
    return subprocess.check_output(['psql','-X','-qAt','-v','ON_ERROR_STOP=1','-c',sql],text=True).strip()

def concurrent(transaction):
    worker=subprocess.Popen(['psql','-X','-qAt','-v','ON_ERROR_STOP=1','-c',transaction],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
    limit=time.monotonic()+5
    while time.monotonic()<limit:
        ready=query("select count(*) from pg_stat_activity where pid<>pg_backend_pid() and wait_event='PgSleep' and query like '%late-test-lock%'")
        if ready=='1': break
        time.sleep(.05)
    else:
        worker.kill()
        raise AssertionError('Concurrent transaction did not acquire its lock')
    start=time.monotonic()
    result=query('select count(*) from public.market_history_claim_late()')
    elapsed=time.monotonic()-start
    out,err=worker.communicate(timeout=10)
    assert worker.returncode==0,(out,err)
    assert elapsed>1.0,elapsed
    assert result=='0',result

query("insert into public.market_history_targets(trade_date,run_id,status) select min(trade_date)-1,'10000000-0000-4000-8000-000000000001','loaded' from public.market_history_targets on conflict(trade_date) do nothing")
query("update public.market_history_targets set status='loaded' where run_id is not null")
concurrent("begin; select pg_advisory_xact_lock(hashtextextended('ngx-history-order',0)); update public.market_history_targets set status='pending' where run_id is not null; select pg_sleep(3); /* late-test-lock */ commit")
query("update public.market_history_targets set status='loaded' where run_id is not null")
concurrent("begin; update public.market_feature_flags set enabled=false where name='ngx_collection_enabled'; select pg_sleep(3); /* late-test-lock */ commit")
print('PASS: requeue and stop serialize with late-only claims')
