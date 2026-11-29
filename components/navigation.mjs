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
