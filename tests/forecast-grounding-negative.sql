-- A publication-boundary regression, using no production data or writes.
do $$
declare snapshot jsonb; content jsonb;
begin
 if current_database() not like '%disposable%' then raise exception 'Disposable database required'; end if;
 snapshot:=jsonb_build_object('reportPolicy','grounded-report-v2','cutoff','2026-12-04T20:00:00Z','sources',jsonb_build_array(jsonb_build_object('id','oil-news','headline','Oil supply remains uncertain','summary','Oil supply remains uncertain.')),'signals','[]'::jsonb,'knownSymbols','[]'::jsonb);
 content:=jsonb_build_object('headline',jsonb_build_object('text','The company reported record profits and has no debt.','evidence',jsonb_build_array('oil-news')),'whatChanged','[]'::jsonb,'buyNow','[]'::jsonb,'trim','[]'::jsonb,'sellWatch','[]'::jsonb,'hold','[]'::jsonb,'bull','[]'::jsonb,'base','[]'::jsonb,'bear','[]'::jsonb,'risks','[]'::jsonb,'calendar','[]'::jsonb,'scorecard','[]'::jsonb);
 if public.forecast_validate(content,snapshot) then raise exception 'Unrelated news accepted as evidence of invented earnings and debt'; end if;
end $$;
