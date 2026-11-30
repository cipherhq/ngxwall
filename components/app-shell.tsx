import {RefreshForm,AutoRefreshProvider,RefreshToolbar} from '@/components/auto-refresh';
import Link from 'next/link';
import { requireUser } from '@/lib/auth/session';
import { personalNavigation } from './navigation.mjs';
import {NavigationLinks,MobileAccount} from './navigation-links';

const primary = [{label:'Wall',href:'/',icon:'◫'},{label:'News',href:'/news',icon:'▤'},{label:'Screener',href:'/screener',icon:'⌕'},{label:'Forecast',href:'/forecast',icon:'✦'},{label:'Paper',href:'/paper',icon:'▥'}];
export default async function AppShell({children}:{children:React.ReactNode}) {
 const user=await requireUser(),personal=personalNavigation(user.role),initial=user.email.slice(0,1).toUpperCase();
 return <AutoRefreshProvider><div className="app-frame">
  <a className="skip-link" href="#main-content">Skip to main content</a>
  <aside className="sidebar" tabIndex={0} aria-label="Workspace navigation"><Link href="/" className="brand"><span>ngx<span className="brand-light">wall</span></span></Link>
   <div className="side-label">WORKSPACE</div><nav aria-label="Main navigation" className="side-nav"><NavigationLinks items={primary}/></nav>
   <div className="side-label">PERSONAL</div><nav aria-label="Personal navigation" className="side-nav"><NavigationLinks items={personal} kind="personal"/></nav>
   <div className="side-bottom"><span className="avatar">{initial}</span><span className="account-email" title={user.email}>{user.email}</span></div><RefreshForm action="/auth/signout" method="post" className="signout"><button type="submit">Sign out</button></RefreshForm>
  </aside>
  <div className="app-main"><header className="mobile-header"><Link className="brand" href="/"><span>ngx<span className="brand-light">wall</span></span></Link><MobileAccount initial={initial} items={personal}/><RefreshToolbar variant="mobile"/></header>
   <main id="main-content" className="content" tabIndex={-1}><RefreshToolbar variant="page"/>{children}</main><footer className="disclaimer"><p>AI powered news aggregator. Not financial advice.</p><Link href="/about">About and disclaimer</Link></footer>
  </div>
  <nav className="bottom-nav" aria-label="Main navigation"><NavigationLinks items={primary} kind="bottom"/></nav>
 </div></AutoRefreshProvider>;
}
