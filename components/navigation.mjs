export function personalNavigation(role) {
  const links = [
    { label: 'Portfolio', href: '/portfolio' },
    { label: 'My goal', href: '/goal' },
    { label: 'My paper account', href: '/paper/mine' },
    { label: 'Saved screens', href: '/screens' },
    { label: 'Rules', href: '/rules' },
  ];
  if (role === 'owner') links.push({ label: 'Import prices', href: '/market-import' }, { label: 'Alerts', href: '/alerts' }, { label: 'Users', href: '/users' });
  return links;
}

/** Segment-aware parent matching: never widen private navigation into a shared selection. */
export function navigationCurrent(href,pathname,kind='main') {
 if(typeof pathname!=='string')return false;
 const path=pathname.replace(/\/+$/,'')||'/';
 const under=base=>path===base||path.startsWith(base+'/');
 if(href==='/')return path==='/';
 if(href==='/screener')return under('/screener')||under('/stock')||under('/why');
 if(href==='/paper')return under('/paper')&&(kind==='bottom'||!under('/paper/mine'));
 if(href==='/market-import')return under('/market-import')||under('/market-setup');
 return under(href);
}
