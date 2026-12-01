// Exact-year guard: the fixed-calendar cron is inert in every future year.
export function dec1EveningWindow(now=Date.now()){
 return Number.isFinite(now)&&now>=Date.parse('2026-12-01T22:25:00Z')&&now<Date.parse('2026-12-01T22:59:30Z');
}
export function dec1EveningSource(date,slot,now=Date.now()){
 return date==='2026-12-01'&&slot==='dec1-recovery'&&dec1EveningWindow(now);
}
export function dec1EveningInertTick(now=Date.now()){
 const d=new Date(now);return d.getUTCFullYear()!==2026&&d.getUTCMonth()===11&&d.getUTCDate()===1&&d.getUTCHours()===22&&[30,35,40,45,50,55].includes(d.getUTCMinutes());
}
