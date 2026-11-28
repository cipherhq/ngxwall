import Link from 'next/link';
import { requireUser } from '@/lib/auth/session';
import { personalNavigation } from './navigation.mjs';

const primary = [ ['Wall', '/', '◫'], ['News', '/news', '▤'], ['Screener', '/screener', '⌕'], ['Forecast', '/forecast', '✦'], ['Paper', '/paper', '▥'] ] as const;

export default async function AppShell({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return <div className="app-frame">
    <aside className="sidebar"><Link href="/" className="brand"><span className="brand-mark">n</span><span>ngx<span className="brand-light">wall</span><small>YOUR MARKET, CLEARER</small></span></Link>
      <div className="side-label">WORKSPACE</div><nav aria-label="Main navigation" className="side-nav">{primary.map(([label, href, icon]) => <Link href={href} key={href}><span aria-hidden="true">{icon}</span>{label}</Link>)}</nav>
      <div className="side-label">PERSONAL</div><nav aria-label="Personal navigation" className="side-nav">{personalNavigation(user.role).map(({label, href}) => <Link href={href} key={href}><span aria-hidden="true">○</span>{label}</Link>)}</nav>
      <div className="side-bottom"><span className="avatar">{user.email.slice(0, 1).toUpperCase()}</span><span className="account-email">{user.email}</span></div><form action="/auth/signout" method="post" className="signout"><button type="submit">Sign out</button></form>
    </aside>
    <div className="app-main"><header className="mobile-header"><Link className="brand" href="/"><span className="brand-mark">n</span><span>ngx<span className="brand-light">wall</span></span></Link><details className="mobile-account"><summary className="avatar" aria-label="Open account menu">{user.email.slice(0,1).toUpperCase()}</summary><div className="mobile-account-menu"><nav aria-label="Personal navigation">{personalNavigation(user.role).map(({label, href}) => <Link href={href} key={href}>{label}</Link>)}</nav><form action="/auth/signout" method="post"><button type="submit">Sign out</button></form></div></details></header>
      <main className="content">{children}</main><footer className="disclaimer">AI powered news aggregator. Not financial advice.</footer>
    </div>
    <nav className="bottom-nav" aria-label="Main navigation">{primary.map(([label, href, icon]) => <Link href={href} key={href}><span aria-hidden="true">{icon}</span>{label}</Link>)}</nav>
  </div>;
}
