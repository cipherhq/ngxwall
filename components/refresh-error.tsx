'use client';
import {useRefreshReadError} from './auto-refresh';
export default function RefreshError({error,reset}:{error:Error&{digest?:string};reset:()=>void}) {
 useRefreshReadError(error,reset);
 return <section className="card"><h1>Something went wrong</h1><p>Please try again.</p><button type="button" onClick={reset}>Try again</button></section>;
}
