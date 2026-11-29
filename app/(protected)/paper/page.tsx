import { PaperAccountView } from '@/components/paper-account';
import { getPaperState } from '@/lib/paper/queries';
export default async function Paper({ searchParams }: {
    searchParams: Promise<{
        state?: string;
    }>;
}) { const [state, params] = await Promise.all([getPaperState('shared'), searchParams]); return <PaperAccountView state={state} status={params.state}/>; }
