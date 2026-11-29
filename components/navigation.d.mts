export function personalNavigation(role: 'owner' | 'member'): { label: string; href: string }[];
export function navigationCurrent(href:string,pathname:string|null,kind?:'main'|'personal'|'bottom'):boolean;
