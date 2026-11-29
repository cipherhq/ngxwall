/** Map delayed trusted cron delivery to the most recent configured WAT slot. */
export function eodSlot(now, isTradingDay) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || isTradingDay !== true) return null;
  const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const v=k=>p.find(x=>x.type===k)?.value;
  const minutes=Number(v('hour'))*60+Number(v('minute'));
  const slot=minutes>=18*60 && minutes<19*60 ? '18:00' : minutes>=17*60 && minutes<18*60 ? '17:00' : minutes>=16*60+30 && minutes<17*60 ? '16:30' : null;
  return slot ? {date:`${v('year')}-${v('month')}-${v('day')}`,slot} : null;
}
