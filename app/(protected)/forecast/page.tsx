import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import {SuggestionScorecard} from '@/components/performance';
import {getOutcomeScorecard} from '@/lib/outcomes/queries';
import { Card, PageHeading } from '@/components/market-ui';
import { ForecastReportView, watTime } from '@/components/forecast-report';
import { getForecastState } from '@/lib/reports/queries';
async function Forecast({ searchParams }: {
    searchParams: Promise<{
        state?: string;
    }>;
}) {
    const [state, outcomes, params] = await Promise.all([getForecastState(), getOutcomeScorecard(), searchParams]);
    refreshReadFailed(state.unavailable || outcomes.unavailable);
 return <><PageHeading eyebrow="YOUR MARKET OUTLOOK" title="Forecast" description="Stored research, linked to its evidence.">{state.owner && <RefreshForm action="/api/internal/forecast/manual" method="post"><button>Generate forecast</button></RefreshForm>}</PageHeading>{params.state && <p role="status" className="status-banner">{params.state === 'reported' ? 'A new cited forecast was stored.' : params.state === 'skipped' ? 'No new material snapshot qualified for a report.' : 'A new report was not published. Input, configuration or budget safeguards may block generation.'}</p>}<details className="forecast-status"><summary>Schedule and generation status</summary><p className="source-note">Premarket 9 a.m. · Post-close 5:15 p.m. · Material updates 6 a.m.–9 p.m. · Sunday weekly · All times WAT</p><p className="source-note" role="status">{state.owner ? state.reason : state.latest ? 'A stored report is available. A later scheduled update may be skipped or blocked when evidence, configuration or budget safeguards do not qualify.' : 'No report has been published. Research needs qualified material evidence and available configuration.'}</p></details>{state.unavailable && <p role="status" className="status-banner">Forecast reports are temporarily unavailable. Please try again later.</p>}{state.latest ? <ForecastReportView report={state.latest}/> : <><Card title="Latest forecast" className="report-lead" kicker="Research for your next decision"><p className="filter-hint">No stored forecast yet. Material cited news can support research; stock actions stay unavailable until complete fresh signal and execution inputs are verified.</p></Card><div className="report-grid section-gap">{['Buy now','Take profit / trim','Sell watch','Hold','Market scenarios','Calendar'].map(title=><Card key={title} title={title}><p className="filter-hint">No supported update in a stored report yet.</p></Card>)}</div></>}<div className="section-gap"><SuggestionScorecard state={outcomes}/></div><div className="section-gap"><Card title="Report history">{state.history.filter(report => report.id !== state.latest?.id).length ? <div className="report-history">{state.history.filter(report => report.id !== state.latest?.id).map(report => <details key={report.id}><summary>{watTime(report.createdAt)} · {report.content.headline.text}</summary><ForecastReportView report={report}/></details>)}</div> : <p className="filter-hint">No earlier stored reports.</p>}</Card></div></>;
}

export default withRefreshReceipt(Forecast,'/forecast');
