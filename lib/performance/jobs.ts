import 'server-only';
import {runOutcomeJobs} from '@/lib/outcomes/jobs';
import {runRaceJobs} from '@/lib/race/jobs';
/** Stored-data projections only. Each engine owns its fenced transaction. */
export async function runPerformanceJobs(){
 const [outcomes,race]=await Promise.allSettled([runOutcomeJobs(),runRaceJobs()]);
 if(outcomes.status!=='fulfilled'||race.status!=='fulfilled')throw Error('Performance processing unavailable');
 return {outcomes:outcomes.value,race:race.value};
}
