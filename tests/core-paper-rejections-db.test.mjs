import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('paper rejections persist a safe reason and input on existing alerts', {skip: process.env.PAPER_DISPOSABLE !== '1'}, () => {
  if (!process.env.PGDATABASE?.includes('disposable')) throw Error('Disposable database required');
  const sql = "begin;\nset local session_replication_role=replica;\ninsert into auth.users(id) values('87000000-0000-4000-8000-000000000001');\ninsert into public.app_allowlist(user_id,email,role,status) values('87000000-0000-4000-8000-000000000001','papercheck@synthetic.test','owner','active');\nset local session_replication_role=origin;\nselect public.paper_set_enabled('87000000-0000-4000-8000-000000000001',true);\ndo $$ declare token uuid; r jsonb; begin\n token:=public.paper_claim_job('core-diagnostics-fixture');\n r:=public.paper_run_job('core-diagnostics-fixture',token,'[{\"fingerprint\":\"fixture\",\"signal\":{\"symbol\":\"TEST\"}}]'::jsonb);\n if not exists(select 1 from public.app_operational_alerts where detail like 'Paper signal rejected; stage=paper_issue; input=TEST; reason=%') then raise exception 'Expected rejection diagnostic was not persisted';end if;\nend $$;\nselect count(*) from public.app_operational_alerts where detail like 'Paper signal rejected; stage=paper_issue; input=TEST; reason=%';\nrollback;\n";
  const result = spawnSync('psql', ['-X','-At','-v','ON_ERROR_STOP=1','-c',sql], {encoding:'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\n1\n/);
});
