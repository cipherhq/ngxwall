import Link from 'next/link';
export default function NotFound() { return <main className="auth-screen"><div className="auth-card"><Link href="/" className="brand">ngxwall</Link><h1>Page not found</h1><p>We couldn’t find that page.</p><Link className="text-link" href="/">Return to the Wall</Link><p>AI powered news aggregator. Not financial advice.</p></div></main>; }
