// Local disposable regression setup only: legacy writer/Stop tests need an
// independently sealed positive listing under the new daily-source contract.
// No source/HTTP call and no production database is used by this fixture.
import {createHash} from 'node:crypto';
export function seedPublicationGrant(sql,env,date,slot){
 if(sql("select to_regclass('public.market_publication_checks')is not null",env)!=='t')return;
 const day=date.slice(8)+'-'+date.slice(5,7)+'-'+date.slice(0,4),bytes=Buffer.from(JSON.stringify({d:{results:[{Title:'DAILY SUMMARY FOR '+day,EncodedAbsUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'+day+'.pdf',Expiry_Date:null}]}})),body=bytes.toString('base64'),sha=createHash('sha256').update(bytes).digest('hex');
 sql(`do $$declare request uuid:=gen_random_uuid();begin
 if not exists(select 1 from public.market_publication_checks where trade_date='${date}'and slot='${slot}')then
 insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot)values(request,clock_timestamp()-interval'1 minute','${date}','publication_index','publication','${slot}');
 insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision,requests_used,request_id,body_base64,body_sha256,observed_at,summary_slot,http_status)values('${date}','${slot}','published',gen_random_uuid(),clock_timestamp()-interval'1 minute',clock_timestamp()+interval'90 seconds',clock_timestamp()+interval'1 minute',clock_timestamp()+interval'15 minutes',(select revision from public.market_feature_flags where name='ngx_collection_enabled'),1,request,'${body}','${sha}',clock_timestamp(),'${slot}',200);
 insert into public.market_publication_imports(trade_date,slot,check_slot,collection_revision,summary_deadline,shares_deadline,completion_deadline,recovery)values('${date}','${slot}','${slot}',(select revision from public.market_feature_flags where name='ngx_collection_enabled'),clock_timestamp()+interval'15 minutes',clock_timestamp()+interval'30 minutes',clock_timestamp()+interval'35 minutes',false);
 end if;end$$;`,env);
}
