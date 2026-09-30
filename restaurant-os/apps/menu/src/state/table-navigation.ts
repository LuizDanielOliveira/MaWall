import type { Step } from './steps.ts';
/** History stores a presentation boolean only. An unresolved TABLE outranks an older route. */
export function restoredTableSelection(input:{activeTable:boolean;step:Step;historic:unknown;available:boolean;proofLive:boolean;sessionOpen:boolean}):boolean {
  if(input.activeTable)return true;
  if(input.step==='address')return false;
  return input.historic===true&&input.available&&input.proofLive&&input.sessionOpen;
}
