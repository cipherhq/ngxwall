import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseOfficialSummary } from '../lib/market/official-parser.mjs';

// Explicitly disposable only: libpq PG* variables identify the local database.
test('decimal-million report caps round-trip through service-role SQL without false conflicts', {skip:process.env.MARKET_PRICE_DISPOSABLE_DATABASE!=='1'},()=>{
 const symbol='CAP'+randomBytes(5).toString('hex').toUpperCase();
 const text='Prices for Securities Traded as of 27/11/2026\nPrinted 27/11/2026 16:08:53.053\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 SYNTHETIC COMPANY 131,072.01 38.50 - 1 10\nPRICES FOR MUTUAL FUND SECURITIES\nS/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\nEQUITIES TOTALS 1 10';
 const records=parseOfficialSummary(text,'2026-11-27',new Map([['SYNTHETIC COMPANY',[{symbol,sector:null}]]]),new Set([symbol]));
 assert.equal(records[0].marketCap,131_072_010_000);
 const payload=JSON.stringify(records).replaceAll("'","''");
 const changed=JSON.stringify([{...records[0],marketCap:records[0].marketCap+1}]).replaceAll("'","''");
 const sql=`begin; set local role service_role;
 do $$
 declare rejected boolean:=false;
 begin
  if public.import_market_csv('${payload}'::jsonb,'https://doclib.ngxgroup.com/test.pdf')<>1 then raise exception 'First insert failed'; end if;
  if public.import_market_csv('${payload}'::jsonb,'https://doclib.ngxgroup.com/test.pdf')<>1 then raise exception 'Idempotent insert failed'; end if;
  if (select market_cap from public.market_eod_prices where symbol='${symbol}')<>131072010000 then raise exception 'Stored cap changed'; end if;
  begin perform public.import_market_csv('${changed}'::jsonb,'https://doclib.ngxgroup.com/test.pdf');
  exception when others then
   if sqlerrm='Conflicting historical price' then rejected:=true; else raise; end if;
  end;
  if not rejected then raise exception 'Genuine conflict accepted'; end if;
 end $$; rollback;`;
 const result=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',env:process.env});
 assert.equal(result.status,0,result.stderr);
});
