export function matchArticleTickers(article:{headline:string;excerpt?:string|null},instruments:Array<{symbol:string;name:string}>):string[];
export function reconcileArticleTickers(article:{headline:string;excerpt?:string|null},instruments:Array<{symbol:string;name:string}>,tickers:Array<{symbol:string;direction:'up'|'down'|'neutral'}>):Array<{symbol:string;direction:'up'|'down'|'neutral'}>;
