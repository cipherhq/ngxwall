'use client';
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) { return <main className="auth-screen"><div className="auth-card"><span className="brand">ngxwall</span><h1>Something went wrong</h1><p>Please try again.</p><button onClick={reset}>Try again</button><p>AI powered news aggregator. Not financial advice.</p></div></main>; }
