export function personalNavigation(role) {
  const links = [
    { label: 'Portfolio', href: '/portfolio' },
    { label: 'Rules', href: '/rules' },
  ];
  if (role === 'owner') links.push({ label: 'Users', href: '/users' });
  return links;
}
