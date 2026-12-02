'use server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireOwner, requireUser } from '@/lib/auth/session';
import { appOrigin } from '@/lib/auth/supabase';
import { initializePaperAccount, decidePaperProposal, setPaperPaused, saveExecutionPolicy, saveCorporateCash, createPaperProposal, setPaperEngineEnabled } from '@/lib/paper/admin';
async function origin() { if ((await headers()).get('origin') !== appOrigin())
    throw Error('Same origin required'); }
function field(form: FormData, key: string, max = 100) { const values = form.getAll(key); if (values.length !== 1 || typeof values[0] !== 'string' || values[0].length > max)
    throw Error('Invalid input'); return values[0]; }
export async function startPaper(form: FormData) { await requireUser(); let scope = 'mine', state = 'failed'; try {
    await origin();
    scope = field(form, 'scope');
    if (scope !== 'mine' && scope !== 'shared')
        throw Error('Invalid scope');
    if (scope === 'shared')
        await requireOwner();
    await initializePaperAccount(scope);
    state = 'started';
}
catch { } redirect(`/paper${scope === 'shared' ? '' : '/mine'}?state=${state}`); }
export async function decidePaper(form: FormData) { await requireUser(); let state = 'failed'; try {
    await origin();
    const id = field(form, 'proposal'), action = field(form, 'decision'), quantity = form.get('quantity');
    if (!/^[0-9a-f-]{36}$/i.test(id) || action !== 'approve' && action !== 'reject')
        throw Error('Invalid decision');
    if (action === 'approve' && quantity !== null && (typeof quantity !== 'string' || !/^\d{1,12}$/.test(quantity) || BigInt(quantity) < 1n))
        throw Error('Invalid quantity');
    await decidePaperProposal(id, action, action === 'approve' && typeof quantity === 'string' ? quantity : undefined);
    state = 'decided';
}
catch { } redirect(`/paper/mine?state=${state}`); }
export async function pausePaper(form: FormData) { await requireOwner(); let state = 'failed'; try {
    await origin();
    const value = field(form, 'paused');
    if (value !== 'true' && value !== 'false')
        throw Error('Invalid pause');
    await setPaperPaused(value === 'true');
    state = 'saved';
}
catch { } redirect(`/paper?state=${state}`); }
function numeric(form: FormData, key: string) { const value = field(form, key, 30); if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value)))
    throw Error('Invalid number'); return Number(value); }
function fees(form: FormData, side: string) { const names = form.getAll(`${side}Name`), rates = form.getAll(`${side}Bps`); if (names.length < 1 || names.length > 20 || names.length !== rates.length)
    throw Error('Invalid fees'); return { components: names.map((name, i) => { const rate = rates[i]; if (typeof name !== 'string' || !name.trim() || name.length > 80 || typeof rate !== 'string' || !/^\d+(?:\.\d+)?$/.test(rate))
        throw Error('Invalid fee'); return { name: name.trim(), bps: Number(rate) }; }), fixedMinor: numeric(form, `${side}Fixed`), minimumMinor: numeric(form, `${side}Minimum`), rounding: 'ceil' }; }
export async function configurePaper(form: FormData) { await requireOwner(); let state = 'failed'; try {
    await origin();
    const kind = field(form, 'kind');
    if (kind === 'execution')
        await saveExecutionPolicy({ effectiveDate: field(form, 'effectiveDate'), slippageBps: numeric(form, 'slippageBps'), buy: fees(form, 'buy'), sell: fees(form, 'sell'), sourceUrl: field(form, 'sourceUrl', 2048), limitSourceUrl: field(form, 'limitSourceUrl', 2048), limitEffectiveDate: field(form, 'limitEffectiveDate'), lowerLimitPct: numeric(form, 'lowerLimitPct'), upperLimitPct: numeric(form, 'upperLimitPct'), signalThresholds: { minScore: numeric(form, 'minScore'), minCoverage: numeric(form, 'minCoverage') }, exceptions: [] });
    else if (kind === 'dividend') {
        const correction = field(form, 'correctionOf');
        await saveCorporateCash({ symbol: field(form, 'symbol'), cutoffAt: field(form, 'cutoffAt'), paymentDate: field(form, 'paymentDate'), grossMinorPerShare: field(form, 'grossMinorPerShare'), withholdingPct: field(form, 'withholdingPct'), convention: field(form, 'convention'), sourceUrl: field(form, 'sourceUrl', 2048), ...(correction ? { correctionOf: correction } : {}), unsupported: form.get('convention') === 'unsupported' });
    }
    else
        throw Error('Invalid kind');
    state = 'saved';
}
catch { } redirect(`/paper/setup?state=${state}`); }
export async function proposePaper(form: FormData) { await requireUser(); let state = 'failed'; try {
    await origin();
    const symbol = field(form, 'symbol', 20), bucket = field(form, 'bucket');
    if (!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol) || bucket !== 'core' && bucket !== 'satellite')
        throw Error('Invalid opportunity');
    await createPaperProposal(symbol, bucket);
    state = 'proposed';
}
catch { } redirect(`/paper/mine?state=${state}`); }

export async function activatePaper(form: FormData) {
    await requireOwner();
    let state = 'failed';
    try {
        await origin();
        const value = field(form, 'enabled');
        if (value !== 'true' && value !== 'false') throw Error('Invalid activation');
        await setPaperEngineEnabled(value === 'true');
        state = 'saved';
    } catch {}
    redirect(`/paper/setup?state=${state}`);
}
