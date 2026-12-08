import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import Link from 'next/link';
import { Card, PageHeading } from '@/components/market-ui';
import { listSavedScreens, saveScreen } from '@/lib/market/saved-screens';

export const dynamic = 'force-dynamic';
const fields = ['horizon','q','sector','cap_min','cap_max','price_min','price_max','change_min','change_max','volume_min','pe_min','pe_max','yield_min','position','within_pct','score_min','sentiment','liquid','preset'] as const;
type Params = Record<string,string|string[]|undefined>;
async function SavedScreens({searchParams}:{searchParams:Promise<Params>}) {
  const [params,screens] = await Promise.all([searchParams,listSavedScreens()]);
  const selected = fields.flatMap(key => typeof params[key] === 'string' && params[key] ? [[key,params[key] as string]] : []);
  return <><PageHeading eyebrow="YOUR RESEARCH" title="Saved screens" description="Your saved filters are private to your account."/>
    <div className="two-column"><Card title="Save this screen" kicker="Give your current Screener filters a name."><RefreshForm action={saveScreen} className="saved-form"><label htmlFor="screen-name">Screen name</label><input id="screen-name" name="name" required maxLength={80}/>{selected.map(([key,val])=><input key={key} type="hidden" name={key} value={val}/>)}<button type="submit">Save screen</button></RefreshForm></Card>
    <Card title="Your saved screens">{screens.length ? <ul className="saved-list">{screens.map(screen=><li key={screen.id}><Link href={`/screener?${new URLSearchParams(screen.filters).toString()}`}>{screen.name}</Link></li>)}</ul>:<p className="filter-hint">Saved screens appear once you save a set of filters.</p>}</Card></div></>;
}

export default withRefreshReceipt(SavedScreens,'/screens');
