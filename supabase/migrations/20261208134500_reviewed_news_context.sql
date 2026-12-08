create or replace function public.news_reviewed_issuer_symbols(p_text text) returns text[] language sql immutable set search_path='' as $$
 select array_remove(array[
  case when p_text ~* '\mDangote[[:space:]]+(Petroleum[[:space:]]+)?Refinery\M' or p_text ~ '\mDANGREF\M' then 'DANGREF' end,
  case when p_text ~* '\mHoneywell[[:space:]]+Flour[[:space:]]+Mills?\M' then 'HONYFLOUR' end,
  case when p_text ~* '\mOando\M' then 'OANDO' end,
  case when p_text ~* '\m(cornerstone[[:space:]]+insurance|aiico[[:space:]]*(-|and|,)[[:space:]]*cornerstone|cornerstone[[:space:]]*(-|and|,)[[:space:]]*aiico)\M' then 'CORNERST' end
 ],null)
$$;
revoke all on function public.news_reviewed_issuer_symbols(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
