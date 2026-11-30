import {PaperAccountView} from '@/components/paper-account';
import {RaceDashboard,VetoPanel} from '@/components/performance';
import {getPaperState} from '@/lib/paper/queries';
import {getRaceState} from '@/lib/race/queries';
import {getVetoState} from '@/lib/outcomes/queries';
export default async function MyPaper({searchParams}:{searchParams:Promise<{state?:string}>}){
 const [state,race,veto,params]=await Promise.all([getPaperState('mine'),getRaceState('mine'),getVetoState(),searchParams]);
 return <PaperAccountView state={state} status={params.state} race={<RaceDashboard state={race}/>} veto={<VetoPanel state={veto}/>}/>;
}
