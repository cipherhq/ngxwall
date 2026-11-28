import type { ReactNode } from 'react';
import Link from 'next/link';
import { emptyCopy } from './empty-copy.mjs';

export function PageHeading({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description?: string; children?: ReactNode }) {
  return <header className="page-heading"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{description && <p>{description}</p>}</div>{children}</header>;
}
export function Card({ title, kicker, children, className = '' }: { title: string; kicker?: string; children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}><div className="card-heading"><div><h2>{title}</h2>{kicker && <p>{kicker}</p>}</div></div>{children}</section>;
}
export function Empty({ what, source }: { what: string; source: string }) { return <div className="empty"><span aria-hidden="true" className="empty-symbol">◇</span><p>{emptyCopy(what, source)}</p></div>; }
export function SectionLink({ href, children }: { href: string; children: ReactNode }) { return <Link href={href} className="text-link">{children} <span aria-hidden="true">→</span></Link>; }
export function PlaceholderFilters({ labels }: { labels: string[] }) { return <div className="filter-row" aria-label="Available filters">{labels.map(label => <span key={label} className="filter-chip">{label}</span>)}</div>; }
