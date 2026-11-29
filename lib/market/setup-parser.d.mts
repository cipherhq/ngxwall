export function parseInstrumentSetup(csv:string): Array<{symbol:string;name:string;sector:string|null}>;
export function parseCalendarSetup(csv:string): Array<{date:string;isTradingDay:boolean}>;
