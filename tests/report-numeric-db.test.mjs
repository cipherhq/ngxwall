import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
const enabled=process.env.REPORT_BUDGET_DISPOSABLE==='1';
test('SQL independently checks frozen labeled prices, changes and cited numeric headlines',{skip:!enabled},()=>{
 if(!process.env.PGDATABASE?.includes('disposable'))throw Error('Disposable database required');
 const source={id:'news',headline:'ALPHA results',summary:'Research context'},signal={symbol:'ALPHA',eligible:true,evidence:['news'],price:100.124,changePct:2.51,levels:{entry:100.124,stop:90.11,target1:115,target2:130},allowedActions:['buyNow']};
 const snapshot={sources:[source],signals:[signal],knownSymbols:['ALPHA']},sections=['whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'];
 const mk=text=>({headline:{text,evidence:['news']},...Object.fromEntries(sections.map(s=>[s,[]]))});
 const q=v=>"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb";
 const mover={symbol:'BETA',tradeDate:'2026-12-01',price:9.25,changePct:-2.4},withMoverOnly={...snapshot,knownSymbols:['ALPHA','BETA'],movers:[mover]},withMover={...withMoverOnly,signals:[signal,{...mover,eligible:false,evidence:['news'],levels:null,allowedActions:[]}]};
 const statements=['ALPHA rose 2.5%.','ALPHA fell 2.5%.','ALPHA price is 100.12.','ALPHA price is 777.','ALPHA change is NGN 2.5%.','ALPHA price is 100m.','ALPHA price is 100.12409.','ALPHA purchaseprice is 100.'].map(t=>`select public.forecast_validate(${q(mk(t))},${q(snapshot)});`).join('')+['BETA price is 9.25 and fell 2.4%.','BETA price is 9.50.','ALPHA and BETA price is 9.25.'].map(t=>`select public.forecast_validate(${q(mk(t))},${q(withMover)});`).join('');
 const r=spawnSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',statements],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'t\nf\nt\nf\nf\nf\nf\nf\nt\nf\nf');
 const parity=['Supply, demand, and prices remain uncertain.','Price rises, then settles.'].map(t=>`select public.forecast_validate(${q(mk(t))},${q(snapshot)});`).join('')+[100.125,100.12500000001,100.115,100.11499999999].map(price=>`select public.forecast_validate(${q(mk('ALPHA price is 100.12.'))},${q({...snapshot,signals:[{...signal,price}]})});`).join('');
 const p=spawnSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',parity],{encoding:'utf8'});assert.equal(p.status,0,p.stderr);assert.equal(p.stdout.trim(),'t\nt\nt\nf\nt\nf');
 const punctuation=['ALPHA. Price is 100.12.','ALPHA, price is 100.12.','ALPHA: price is 100.12.','BETA. Price is 9.25.','ALPHA price is 100.12, with demand steady.','ALPHA price is 100.12,5.'].map(t=>`select public.forecast_validate(${q(mk(t))},${q(withMover)});`).join('');
 const w=spawnSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',punctuation],{encoding:'utf8'});assert.equal(w.status,0,w.stderr);assert.equal(w.stdout.trim(),'t\nt\nt\nt\nt\nf');
 const provenance=`select public.forecast_validate(${q(mk('BETA price is 9.25.'))},${q(withMoverOnly)});select public.forecast_validate(${q(mk('BETA price is 9.25.'))},${q(withMover)});`;
 const v=spawnSync('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',provenance],{encoding:'utf8'});assert.equal(v.status,0,v.stderr);assert.equal(v.stdout.trim(),'f\nt');
});
