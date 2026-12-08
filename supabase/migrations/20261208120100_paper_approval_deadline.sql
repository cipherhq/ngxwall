-- Freeze the activation instant once, under the decision writer lock.
-- Existing approvals (including expired ones) keep the original grace period.
do $migration$
declare
  activation timestamptz;
  fn regprocedure;
  body text;
  old_window constant text := $s$+interval'2 hours 2 minutes'$s$;
  new_window text;
begin
  lock table public.paper_decisions in share row exclusive mode;
  activation := clock_timestamp();
  new_window := format($s$+(case when d.created_at >= %L::timestamptz then interval '5 hours 45 minutes' else interval '2 hours 2 minutes' end)$s$,activation);
  foreach fn in array array[
    'public.paper_remaining(uuid)'::regprocedure,
    'public.paper_execute()'::regprocedure,
    'public.paper_read_state(uuid,text)'::regprocedure,
    'public.outcome_actual_lot(uuid,timestamptz)'::regprocedure
  ] loop
    body := pg_get_functiondef(fn);
    if regexp_count(body, 'expires_at[+]interval''2 hours 2 minutes''') <>
       (case when fn='public.paper_execute()'::regprocedure then 3 else 1 end) then
      raise exception 'Unexpected deadline definition in %',fn;
    end if;
    -- The executor candidate query aliases its approval as x, the loop uses d.
    body := replace(body,'y.expires_at'||old_window,'y.expires_at'||replace(new_window,'d.created_at','x.created_at'));
    body := replace(body,'p.expires_at'||old_window,'p.expires_at'||new_window);
    if strpos(body,old_window)>0 then raise exception 'Unpatched deadline in %',fn; end if;
    execute body;
  end loop;
end
$migration$;
