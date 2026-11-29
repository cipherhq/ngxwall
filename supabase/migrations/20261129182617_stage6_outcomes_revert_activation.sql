-- Stop outcome admission without deleting immutable research or financial history.
insert into public.outcome_job_state(id)values(true)on conflict do nothing;
update public.outcome_job_state set token=gen_random_uuid(),lease_until='9999-12-31T00:00:00Z' where id;
