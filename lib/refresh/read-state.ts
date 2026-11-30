import 'server-only';
import {AsyncLocalStorage} from 'node:async_hooks';
export const refreshReadState=new AsyncLocalStorage<{failed:boolean}>();
/** Existing empty/missing observations are valid reads. Call only for an
 * explicit backend/read failure, never for absent research prerequisites. */
export function refreshReadFailed(failed:boolean) {if(failed){const state=refreshReadState.getStore();if(state)state.failed=true;}}
