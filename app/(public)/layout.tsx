import PublicShell from '@/components/public-shell';

// HTML must observe the public_prices kill switch on every request. Shared
// market data has its own bounded cache and tag-based invalidation.
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

// This shell is intentionally session-independent so shared pages never include
// personal data in their HTML or shared cache.
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return <PublicShell>{children}</PublicShell>;
}
