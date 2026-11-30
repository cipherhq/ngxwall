"""Explicit local-only integration probe; never connects to a remote database.

Run after the reviewed schema/migration and the synthetic two-row fixture have
been installed in a disposable clone. No production URL or secret is accepted.
"""
import json
import os
import subprocess
import time


def main():
    database = os.environ.get('HEATMAP_TEST_DATABASE', '')
    if not database.startswith('ngx_heatmap_') or not database.endswith('_disposable'):
        raise SystemExit('Set HEATMAP_TEST_DATABASE to a dedicated ngx_heatmap_*_disposable clone.')
    args = ['/usr/local/bin/psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', '/private/tmp', '-p', '6541', '-U', 'bajideace', '-d', database]
    def query(sql, check=True):
        return subprocess.run(args + ['-c', sql], text=True, capture_output=True, check=check)
    def snapshot():
        return json.loads(query("set role service_role;select public.market_wall_heatmap()").stdout)
    def fingerprint():
        tables = query("select tablename from pg_tables where schemaname='public' order by tablename").stdout.splitlines()
        # Only trusted catalog identifiers, quoted as identifiers; emit hashes only.
        return [query('select md5(coalesce(string_agg(row::text,\'\'order by row::text),\'\'))from(select to_jsonb(t)row from public."'+table.replace('"','""')+'"t)s').stdout for table in tables]
    before = fingerprint()
    original = snapshot()
    assert original['verified'] is True
    for _ in range(3):
        assert snapshot() == original
    query('begin read only;set local role service_role;select public.market_wall_heatmap();rollback;')
    assert fingerprint() == before, 'Stored reads mutated business/source/budget/history data'
    for role in ('anon', 'authenticated', 'ai_proposer', 'auto_approver'):
        result = query('set role '+role+';select public.market_wall_heatmap()', check=False)
        assert result.returncode != 0 and 'permission denied' in result.stderr
    assert original['current'][0]['symbol'] == 'HMAPA', 'Use the isolated synthetic two-row fixture'
    # STABLE functions and nested STABLE callees must see the outer query snapshot.
    # Wait until that query has taken its snapshot, then commit a new session
    # plus its exact new canonical identity set together.
    child = subprocess.Popen(args + ['-c', "set role service_role;with barrier as materialized(select pg_sleep(2))select public.market_wall_heatmap()from barrier"], text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        deadline = time.monotonic() + 1.5
        while time.monotonic() < deadline:
            waiting = query("select count(*)from pg_stat_activity where datname=current_database()and pid<>pg_backend_pid()and wait_event='PgSleep'").stdout.strip()
            if waiting == '1':
                break
            time.sleep(.02)
        else:
            raise AssertionError('Snapshot barrier was not reached')
        query("begin;update public.market_instruments set name='Heatmap Alpha revised'where symbol='HMAPA';insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values('2026-11-30','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2030-11-2026.pdf',repeat('b',64),2,'[{\"symbol\":\"HMAPA\",\"name\":\"Heatmap Alpha revised\"},{\"symbol\":\"HMAPB\",\"name\":\"Heatmap Beta\"}]');commit;")
        output, error = child.communicate(timeout=5)
        assert child.returncode == 0, error
        concurrent = json.loads(output)
        assert concurrent == original, 'Snapshot mixed old manifest/quote/identity/sector data'
        after = snapshot()
        assert after['verified'] is True
        assert original['session']['as_of'] == '2026-11-26'
        assert after['session']['as_of'] == '2026-11-30'
        assert after['current'][0]['close'] == '22.0000'
        assert after['current'][0]['name'] == 'Heatmap Alpha revised'
        assert after['current'][0]['sector'] is None, 'Old identity sector evidence must not carry forward'
    finally:
        if child.poll() is None:
            child.kill()
            child.communicate()
        query("begin;delete from public.market_verified_sessions where trade_date='2026-11-30';update public.market_instruments set name='Heatmap Alpha'where symbol='HMAPA';commit;")
    assert fingerprint() == before, 'Fixture was not fully restored after the deliberate concurrent writer'
    print('PASS: coherent concurrent snapshot, role denial, read-only transaction and all-public-table fingerprints')


if __name__ == '__main__':
    main()
