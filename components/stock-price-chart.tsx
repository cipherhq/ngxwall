import type { StockSignal } from '@/lib/signals/queries';
type Point={tradeDate:string;price:number};
type Evidence=StockSignal['evidence'][number];
function watDay(value:string){return new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));}
export function StockPriceChart({points,evidence,levels}:{points:Point[];evidence:Evidence[];levels:StockSignal['levels']}) {
 const stories=points.length?evidence.filter(e=>watDay(e.publishedAt)>=points[0].tradeDate&&watDay(e.publishedAt)<=points.at(-1)!.tradeDate):[];
 if(points.length<2)return <p className="filter-hint">Price history and news pins appear once at least two verified closing prices are connected.</p>;
 const lines=levels?[{name:'Entry',value:levels.entry},{name:'Stop',value:levels.stop},{name:'Target 1',value:levels.target1},{name:'Target 2',value:levels.target2}]:[];
 const values=[...points.map(p=>p.price),...lines.map(p=>p.value)],min=Math.min(...values),max=Math.max(...values),span=max-min||1;
 const x=(i:number)=>8+i/(points.length-1)*284,y=(v:number)=>168-(v-min)/span*144;
 const path=points.map((p,i)=>`${i?'L':'M'} ${x(i).toFixed(2)} ${y(p.price).toFixed(2)}`).join(' ');
 return <><div className="chart-wrap"><svg viewBox="0 0 300 200" role="img" aria-label={`Verified closing prices from ${points[0].tradeDate} to ${points.at(-1)!.tradeDate}, with dated news markers and available AI paper account reference levels`}>
 {lines.map((line,i)=><g key={line.name}><line x1="8" x2="292" y1={y(line.value)} y2={y(line.value)} stroke={i%2?'#a371f7':'#79b8ff'} strokeDasharray="3 3"/><text x="10" y={Math.max(12,y(line.value)-4)} fill="currentColor" fontSize="7">{line.name} ₦{line.value.toFixed(4)}</text></g>)}
 <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5"/>{stories.map((e,i)=>{const index=points.findIndex(p=>p.tradeDate===watDay(e.publishedAt));return index<0?null:<a key={e.articleId} href={`#chart-news-${i}`} aria-label={`News marker ${i+1}: ${e.headline}`}><circle cx={x(index)} cy={y(points[index].price)} r="5" fill="#151b23" stroke="#79b8ff"/><title>{e.headline}</title><text x={x(index)} y={y(points[index].price)+2} textAnchor="middle" fill="#e6edf3" fontSize="5">{i+1}</text></a>;})}</svg><div><span>{points[0].tradeDate}</span><span>{points.at(-1)!.tradeDate}</span></div></div>
 {stories.length>0&&<ol className="chart-news">{stories.map((e,i)=><li id={`chart-news-${i}`} key={e.articleId}>{e.url?<a href={e.url} target="_blank" rel="noopener noreferrer">{e.headline}</a>:<span>{e.headline}</span>}<p>{e.publisher} · {new Date(e.publishedAt).toLocaleString('en-US',{timeZone:'Africa/Lagos'})} WAT{!points.some(p=>p.tradeDate===watDay(e.publishedAt))?' · No closing-price observation for this date':''}</p></li>)}</ol>}</>;
}
