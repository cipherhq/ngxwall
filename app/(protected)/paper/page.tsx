import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {PaperAccountView} from '@/components/paper-account';
import {RaceDashboard} from '@/components/performance';
import {getPaperState} from '@/lib/paper/queries';
import {getRaceState} from '@/lib/race/queries';
async function Paper({searchParams}:{searchParams:Promise<{state?:string}>}){
 const [state,race,params]=await Promise.all([getPaperState('shared'),getRaceState('shared'),searchParams]);
 refreshReadFailed(state.unavailable || race.unavailable);
 return <PaperAccountView state={state} status={params.state} race={<RaceDashboard state={race}/>}/>;
}

export default withRefreshReceipt(Paper,'/paper');
