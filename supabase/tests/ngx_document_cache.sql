do $$
begin
  if not (select relrowsecurity from pg_class where oid='public.market_document_cache'::regclass) then
    raise exception 'document cache RLS disabled';
  end if;
  if has_table_privilege('anon','public.market_document_cache','select,insert,update,delete') or
     has_table_privilege('authenticated','public.market_document_cache','select,insert,update,delete') or
     not has_table_privilege('service_role','public.market_document_cache','select,insert,update,delete') then
    raise exception 'incorrect document cache grants';
  end if;
  begin
    insert into public.market_document_cache(source_url,body_base64,body_sha256) values('https://example.com/bad','JVBERi0=',repeat('a',64));
    raise exception 'non-NGX cache URL accepted';
  exception when check_violation then null;
  end;
end $$;
