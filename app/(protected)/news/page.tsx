import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import Link from 'next/link';
import { Card, PageHeading, SectionLink } from '@/components/market-ui';
import { NewsCards } from '@/components/news-cards';
import { requireUser } from '@/lib/auth/session';
import { getNews } from '@/lib/news/queries';

const filters = [{id:'all',label:'All'},{id:'holdings',label:'My holdings'},{id:'filing',label:'NGX filings'},{id:'macro',label:'CBN & macro'},{id:'world',label:'World'},{id:'social',label:'Social'}];
async function News({searchParams}:{searchParams:Promise<{type?:string;impact?:string;page?:string}>}) {
  const user = await requireUser(), params = await searchParams;
  const type = filters.some(filter=>filter.id===params.type) ? params.type! : 'all';
  const impact = /^[1-5]$/.test(params.impact??'') ? Number(params.impact) : undefined;
  const page = /^\d{1,4}$/.test(params.page??'') ? Math.max(1,Number(params.page)) : 1;
  const news = await getNews({type,minImpact:impact,page:page-1,limit:50});
  const href = (next:number) => `/news?${new URLSearchParams({type,...(impact?{impact:String(impact)}:{}),page:String(next)})}`;
  refreshReadFailed(news.unavailable);
 return <><PageHeading eyebrow="THE NEWSROOM" title="News" description="Stories affecting the market.">{user.role==='owner' && <SectionLink href="/news/setup">News sources and tagging</SectionLink>}</PageHeading>
    <nav className="filter-row" aria-label="News categories">{filters.map(filter=><Link className="filter-chip" aria-current={type===filter.id?'page':undefined} key={filter.id} href={`/news?type=${filter.id}${impact?`&impact=${impact}`:''}`}>{filter.label}</Link>)}</nav>
    <RefreshForm className="news-filter" action="/news" method="get"><input type="hidden" name="type" value={type}/><label>Minimum impact<select name="impact" defaultValue={impact??''}><option value="">Any impact</option>{[1,2,3,4,5].map(value=><option key={value} value={value}>{value}+</option>)}</select></label><button type="submit">Apply</button></RefreshForm>
    <div className="news-layout"><Card className="story-stream" title="Latest stories" kicker="Similar headlines grouped; original publishers linked">{news.unavailable ? <p>News is temporarily unavailable. Please try again later.</p> : news.stories.length ? <NewsCards stories={news.stories}/> : <p>{type==='holdings'?'No validated stories match your current holdings. Record holdings in Portfolio or try another filter.':'No stories match these filters yet.'}</p>}{!news.unavailable && <nav className="news-pagination" aria-label="News pages">{page>1 && <Link href={href(page-1)}>Previous</Link>}{news.hasMore && <Link href={href(page+1)}>Next</Link>}</nav>}</Card>
    <Card title="What to watch" kicker="Sources and analysis"><p>Headlines link to the original publisher. AI analysis appears only after validation; pending stories have no impact or sentiment assigned.</p><p className="source-note">A publisher story mentioning NGX, CBN or NBS is not an official filing. Sources that are not connected do not appear in those filters.</p><p className="source-note">Only validated, independently corroborated evidence can contribute to code-calculated scores.</p></Card></div></>;
}

export default withRefreshReceipt(News,'/news');
