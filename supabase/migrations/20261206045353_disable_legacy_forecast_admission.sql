-- Apply only after the grounded-report-v2 deployment is READY. Existing v1
-- reservations settle usage without publishing; no new v1 forecast is admitted.
-- The separate, ordered migration also preserves this fence on a fresh replay.
revoke execute on function public.forecast_reserve(text,text,jsonb,text,text,text) from service_role;
