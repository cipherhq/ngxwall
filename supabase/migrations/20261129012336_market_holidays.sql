-- Trading days are WAT weekdays except holidays from NGX / government sources.
-- Seed dates are provisional: the owner can override a date without deleting
-- its original provenance. Years outside the seeded interval remain unknown.
create table public.market_holidays (
  holiday_date date primary key check (holiday_date between date '2026-01-01' and date '2027-12-31'),
  name text not null check (char_length(name) between 1 and 160),
  source_urls text[] not null default '{}',
  source_status text not null check (source_status in ('announced', 'provisional', 'owner')),
  baseline_closed boolean not null default true,
  owner_override boolean,
  owner_note text check (char_length(owner_note) <= 500),
  updated_at timestamptz not null default now()
);
alter table public.market_holidays enable row level security;
revoke all on public.market_holidays from public, anon, authenticated;
grant select, insert, update on public.market_holidays to service_role;

-- NGX notes that dates depend on subsequent federal announcements. The two
-- conflicting Eid sources are retained on separate dates. All are treated as
-- provisional closures until the owner changes them.
insert into public.market_holidays (holiday_date, name, source_urls, source_status) values
('2026-01-01','New Year',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-03-19','Eid al-Fitr',array['https://fmino.gov.ng/federal-government-declares-thursday-19th-and-friday-20th-march-2026-as-public-holidays-to-mark-eid-ul-fitr/'],'announced'),
('2026-03-20','Eid al-Fitr',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/','https://fmino.gov.ng/federal-government-declares-thursday-19th-and-friday-20th-march-2026-as-public-holidays-to-mark-eid-ul-fitr/'],'announced'),
('2026-03-23','Eid al-Fitr (NGX provisional)',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-04-03','Good Friday',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-04-06','Easter Monday',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-05-01','Workers Day',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-05-27','Eid al-Kabir',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-05-28','Eid al-Kabir',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-06-12','Democracy Day',array['https://fmino.gov.ng/federal-government-declares-june-12-2026-public-holiday-in-commemoration-of-democracy-day/'],'announced'),
('2026-08-25','Eid al-Mawlid',array['https://fmino.gov.ng/fg-declares-tuesday-public-holiday-as-nation-marks-eid-ul-mawlid/','https://doclib.ngxgroup.com/market_data-site/other-market-information-site/Week%20Market%20Report/Weekly%20Market%20Report%20for%20the%20Week%20Ended%2028-08-2026.pdf'],'announced'),
('2026-10-01','Independence Day',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-12-25','Christmas Day',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2026-12-26','Boxing Day',array['https://nigeriahcottawa.ca/public-holidays/'],'provisional'),
('2026-12-28','Boxing Day observed',array['https://ngxgroup.com/exchange/trade/becoming-an-investor/trading-holidays/'],'provisional'),
('2027-01-01','New Year',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
('2027-03-10','Eid al-Fitr (anticipated)',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
('2027-03-11','Eid al-Fitr (anticipated)',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
('2027-03-26','Good Friday (anticipated)',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
('2027-03-29','Easter Monday (anticipated)',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
('2027-05-01','Workers Day (anticipated)',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
('2027-05-17','Eid al-Kabir (anticipated)',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
('2027-06-12','Democracy Day (anticipated)',array['https://mobse.abiastate.gov.ng/GetFile.ashx?d=TlgPbjI_q2SiTwEMpTmLHBkf-CdF6tr-0tlU1yugzg56VCR02Y4heYqRu8zbKI-Q-mHEbbBkok-A9WtSDMAgNQ&inline=1'],'provisional'),
-- Recurring annual dates, not a 2027-specific federal announcement; no
-- substitute weekdays are inferred.
('2027-10-01','Independence Day (annual date)',array['https://nigerianembassy.cotonou.gov.ng/index.php/the-embassy/list-of-holidays'],'provisional'),
('2027-12-25','Christmas Day (annual date)',array['https://nigerianembassy.cotonou.gov.ng/index.php/the-embassy/list-of-holidays','https://www.ndc.gov.ng/Lectures/joininst-25.pdf'],'provisional'),
('2027-12-26','Boxing Day (annual date)',array['https://nigerianembassy.cotonou.gov.ng/index.php/the-embassy/list-of-holidays','https://www.ndc.gov.ng/Lectures/joininst-25.pdf'],'provisional');

-- Keep the existing per-day read contract for all freshness and scheduler
-- consumers, but derive its two supported years from a single holiday table.
insert into public.market_calendar(market, calendar_date, is_trading_day)
select 'NGX', d::date, extract(isodow from d) between 1 and 5 and not coalesce(h.owner_override,h.baseline_closed,false)
from generate_series(timestamp '2026-01-01', timestamp '2027-12-31', interval '1 day') as d
left join public.market_holidays h on h.holiday_date=d::date
on conflict (market,calendar_date) do update set is_trading_day=excluded.is_trading_day;
revoke insert, update, delete on public.market_calendar from service_role;

create function public.market_sync_holiday_calendar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.market_calendar(market,calendar_date,is_trading_day)
  values ('NGX',new.holiday_date,extract(isodow from new.holiday_date) between 1 and 5 and not coalesce(new.owner_override,new.baseline_closed))
  on conflict (market,calendar_date) do update set is_trading_day=excluded.is_trading_day;
  return new;
end $$;
revoke all on function public.market_sync_holiday_calendar() from public, anon, authenticated;
create trigger market_holidays_sync after insert or update on public.market_holidays
for each row execute function public.market_sync_holiday_calendar();

create function public.market_set_holiday(p_date date,p_is_closed boolean,p_note text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
 if p_date is null or p_date not between date '2026-01-01' and date '2027-12-31' or p_is_closed is null or length(coalesce(p_note,'')) not between 1 and 500 then
   raise exception 'Invalid holiday edit';
 end if;
 insert into public.market_holidays(holiday_date,name,source_status,baseline_closed,owner_override,owner_note)
 values(p_date,'Owner calendar entry','owner',false,p_is_closed,p_note)
 on conflict (holiday_date) do update set owner_override=excluded.owner_override,owner_note=excluded.owner_note,updated_at=now();
end $$;
revoke all on function public.market_set_holiday(date,boolean,text) from public, anon, authenticated;
grant execute on function public.market_set_holiday(date,boolean,text) to service_role;
