import { Card, Empty, PageHeading, SectionLink } from '@/components/market-ui';
const indicators = ['NGX ASI', 'NGX 30', 'USD / NGN', 'T-bill', 'Inflation', 'Brent'];
export default function Wall() { return <>
  <PageHeading eyebrow="YOUR MARKET, CLEARER" title="The Wall" description="Your market at a glance." />
  <div className="market-strip" aria-label="Market indicators">{indicators.map(name => <div className="market-cell" key={name}><span>{name}</span><strong>—</strong></div>)}</div>
  <div className="wall-grid"><div className="stack"><Card title="Your goal" kicker="Your portfolio against the market"><div className="goal-heading"><div><span className="muted-label">PORTFOLIO VALUE</span><div className="large-value">—</div></div><span className="tag">₦10M → ₦20M</span></div><div className="progress-track" aria-hidden="true"/><Empty what="Portfolio progress against the NGX ASI and in USD" source="holdings and market data are" /></Card>
    <Card title="The brief" kicker="What matters to your market today"><Empty what="A brief of market developments" source="news and market sources are"/><SectionLink href="/forecast">View forecast</SectionLink></Card>
    <Card title="Sector heatmap" kicker="The market by sector"><Empty what="Live sector moves" source="NGX prices are" /></Card></div>
    <div className="stack"><Card title="Top ideas" kicker="Research informed by your rules"><Empty what="Stock ideas and their supporting evidence" source="market and news sources are"/><SectionLink href="/screener">Explore screener</SectionLink></Card>
    <Card title="Latest news" kicker="Developments worth following"><Empty what="Recent market stories" source="news sources are"/><SectionLink href="/news">View all news</SectionLink></Card>
    <Card title="Paper accounts" kicker="Your practice portfolios"><Empty what="Paper account activity" source="the paper trading engine is"/><SectionLink href="/paper">View accounts</SectionLink></Card></div></div>
</>; }
