import Link from 'next/link';

const primary = [['Wall', '/', '◫'], ['News', '/news', '▤'], ['Screener', '/screener', '⌕'], ['Forecast', '/forecast', '✦'], ['Paper', '/paper', '▥']] as const;

/** Public markup is identical for all visitors and contains no user context. */
export default function PublicShell({ children }: { children: React.ReactNode }) {
  return <div className="app-frame">
    <aside className="sidebar"><Link href="/" className="brand"><span className="brand-mark">n</span><span>ngx<span className="brand-light">wall</span><small>YOUR MARKET, CLEARER</small></span></Link>
      <div className="side-label">MARKET</div><nav aria-label="Main navigation" className="side-nav">{primary.map(([label, href, icon]) => <Link href={href} key={href}><span aria-hidden="true">{icon}</span>{label}</Link>)}</nav>
      <div className="side-label">MORE</div><nav aria-label="More navigation" className="side-nav"><Link href="/about"><span aria-hidden="true">○</span>About &amp; disclaimer</Link><Link href="/portfolio"><span aria-hidden="true">○</span>My portfolio</Link><Link href="/goal"><span aria-hidden="true">○</span>My goal</Link><Link href="/paper/mine"><span aria-hidden="true">○</span>My paper account</Link><Link href="/rules"><span aria-hidden="true">○</span>My rules</Link></nav>
      <div className="side-bottom"><Link href="/login">Sign in</Link></div>
    </aside>
    <div className="app-main"><header className="mobile-header"><Link className="brand" href="/"><span className="brand-mark">n</span><span>ngx<span className="brand-light">wall</span></span></Link><details className="mobile-account"><summary className="avatar" aria-label="Open account menu">☰</summary><div className="mobile-account-menu"><nav aria-label="Account and information"><Link href="/about">About &amp; disclaimer</Link><Link href="/portfolio">My portfolio</Link><Link href="/goal">My goal</Link><Link href="/paper/mine">My paper account</Link><Link href="/rules">My rules</Link><Link href="/login">Sign in</Link></nav></div></details></header>
      <main className="content">{children}</main><footer className="disclaimer">AI powered news aggregator. Not financial advice.</footer>
    </div>
    <nav className="bottom-nav" aria-label="Main navigation">{primary.map(([label, href, icon]) => <Link href={href} key={href}><span aria-hidden="true">{icon}</span>{label}</Link>)}</nav>
  </div>;
}
