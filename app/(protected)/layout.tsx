import AppShell from '@/components/app-shell';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export default function ProtectedLayout({ children }: { children: React.ReactNode }) { return <AppShell>{children}</AppShell>; }
