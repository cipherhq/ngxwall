export type ReadReceipt={id:string;url:string;completedAt:string;ok:boolean;calendar:{date:string;isTradingDay:boolean|null}};
export type RefreshState={status:'pending'|'live'|'offline';refreshing:boolean;updatedAt:number|null;calendarKnown:boolean};
export function refreshUrl(value:string):string|null;
export function validateReadReceipt(value:unknown):ReadReceipt|null;
export function refreshInterval(path:string|undefined,now:number,calendar:ReadReceipt['calendar']|null):number;
export function readAge(completedAt:number|null,now:number):string;
export function createRefreshCoordinator(options:{refresh:()=>void;onChange:(state:RefreshState)=>void;currentUrl:()=>string;isVisible:()=>boolean;isOnline:()=>boolean;isBlocked:()=>boolean;now?:()=>number;elapsedNow?:()=>number;schedule?:(callback:()=>void,ms:number)=>ReturnType<typeof setTimeout>;cancel?:(timer:ReturnType<typeof setTimeout>)=>void}):{start:(receipt?:ReadReceipt|null)=>void;receive:(receipt:unknown)=>boolean;request:(kind?:'manual'|'pull'|'auto'|'focus')=>boolean;focus:()=>void;visibilityChanged:()=>void;onlineChanged:()=>void;guardsChanged:()=>void;transitionSettled:()=>void;readFailed:()=>void;retryAfter:(seconds:number)=>void;snapshot:()=>RefreshState;dispose:()=>void};
