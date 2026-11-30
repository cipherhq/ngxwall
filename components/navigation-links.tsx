'use client';
import {RefreshForm} from '@/components/auto-refresh';

import Link from 'next/link';
import {useEffect,useRef} from 'react';
import {usePathname} from 'next/navigation';
import {navigationCurrent} from './navigation.mjs';

type Item={label:string;href:string;icon?:string};
export function NavigationLinks({items,kind='main'}:{items:Item[];kind?:'main'|'personal'|'bottom'}) {
 const pathname=usePathname();
 return <>{items.map(item=><Link key={item.href} href={item.href} aria-current={navigationCurrent(item.href,pathname,kind)?'page':undefined}>{item.icon&&<span aria-hidden="true">{item.icon}</span>}{item.label}</Link>)}</>;
}
/** Native disclosure remains navigable without script; enhancement closes it on Escape/navigation. */
export function MobileAccount({initial,items}:{initial:string;items:Item[]}) {
 const pathname=usePathname(),menu=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{const current=menu.current;if(current){const restore=current.open&&current.contains(document.activeElement);current.open=false;if(restore)current.querySelector('summary')?.focus();}},[pathname]);
 return <details ref={menu} className="mobile-account" onKeyDown={event=>{if(event.key==='Escape'&&menu.current?.open){menu.current.open=false;menu.current.querySelector('summary')?.focus();event.preventDefault();}}}><summary className="avatar" aria-label="Open account menu">{initial}</summary><div className="mobile-account-menu"><nav aria-label="Personal navigation"><NavigationLinks items={items} kind="personal"/></nav><RefreshForm action="/auth/signout" method="post"><button type="submit">Sign out</button></RefreshForm></div></details>;
}
