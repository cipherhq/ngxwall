import { Card, Empty, PageHeading } from '@/components/market-ui';
export default function Goal() { return <><PageHeading eyebrow="YOUR PROGRESS" title="Your goal" description="Your portfolio against the market."/><Card title="Goal tracker" kicker="₦10M → ₦20M"><Empty what="Your portfolio progress against the NGX ASI and in USD" source="holdings and market data are"/></Card></>; }
