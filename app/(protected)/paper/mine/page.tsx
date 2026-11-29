import { PaperAccountView } from '@/components/paper-account';
import { getPaperState } from '@/lib/paper/queries';
export default async function MyPaper({ searchParams }: {
    searchParams: Promise<{
        state?: string;
    }>;
}) { const [state, params] = await Promise.all([getPaperState('mine'), searchParams]); return <PaperAccountView state={state} status={params.state}/>; }
