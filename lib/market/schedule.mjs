/** A trusted scheduler should call only these WAT slots on verified trading
 * days. No schedule or outbound request is provisioned by this module. */
export function eodSlot(now, isTradingDay) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || isTradingDay !== true) return null;
  const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const v=k=>p.find(x=>x.type===k)?.value; const hhmm=`${v('hour')}:${v('minute')}`;
  if (!['15:00','15:30','17:00'].includes(hhmm)) return null;
  return {date:`${v('year')}-${v('month')}-${v('day')}`,slot:hhmm};
}
