import { captureTableToken,readTableToken,tableStorageKey } from './table-context.ts';
type TabStorage=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
type LocationLike=Pick<Location,'hash'|'pathname'|'search'>;
type HistoryLike=Pick<History,'replaceState'|'state'>;
export const TABLE_PROOF_TTL_MS=4*60*60*1000;
export type TableTabProof={token:string|null;candidateToken:string|null;expiresAt:number|null;candidateExpiresAt?:number|null};

function expiry(slug:string,storage:TabStorage,now:number):number|null {
  try{const raw=JSON.parse(storage.getItem(tableStorageKey(slug))??'null');return typeof raw?.expiresAt==='number'&&raw.expiresAt>now&&raw.expiresAt<=now+TABLE_PROOF_TTL_MS?raw.expiresAt:null;}catch{return null;}
}
/** Consume/clean fragment once. An unresolved TABLE keeps its original capsule unchanged. */
export function captureTableTabProof(slug:string,location:LocationLike,history:HistoryLike,storage:TabStorage,protectedTable:boolean,now=Date.now()):TableTabProof {
  if(!protectedTable){const token=captureTableToken(slug,location,history,storage,now);return{token,candidateToken:null,candidateExpiresAt:null,expiresAt:token?(expiry(slug,storage,now)??now+TABLE_PROOF_TTL_MS):null};}
  const token=readTableToken(slug,storage,now);const expiresAt=token?expiry(slug,storage,now):null;
  const candidate=location.hash.startsWith('#mesa=')?captureTableToken(slug,location,history,{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},now):null;
  return{token,candidateToken:candidate&&candidate!==token?candidate:null,candidateExpiresAt:candidate&&candidate!==token?now+TABLE_PROOF_TTL_MS:null,expiresAt};
}
/** Called only AFTER the server resolved an exact matching original session (or a fresh selection). */
export function adoptTableTabCandidate(slug:string,token:string,location:Pick<Location,'pathname'|'search'>,history:HistoryLike,storage:TabStorage,now=Date.now()):TableTabProof {
  return captureTableTabProof(slug,{...location,hash:`#mesa=${token}`},history,storage,false,now);
}
export function liveTableTabToken(proof:Pick<TableTabProof,'token'|'expiresAt'>,now=Date.now()):string|null {
  return proof.token&&proof.expiresAt!==null&&proof.expiresAt>now?proof.token:null;
}
/** A newly scanned candidate may authorize only a receipt for the original UUID/ref.
 * The server verifies its original hash or same open session; it never grants execution here. */
export function liveTableReceiptToken(proof:TableTabProof,now=Date.now()):string|null {
  return liveTableTabToken(proof,now)??(proof.candidateToken&&proof.candidateExpiresAt!==null&&proof.candidateExpiresAt!==undefined&&proof.candidateExpiresAt>now?proof.candidateToken:null);
}
/*
 * "NA MESA" NO SELETOR SO COM O QR LIDO (R3, m28; 09-plan-v1 linha 23). A
 * capacidade da filial sozinha mostrava a terceira opcao a quem pedia de casa,
 * e o toque levava a um fechamento que so pedia para ler um QR. A mesa ja
 * escolhida (volta pelo historico) continua oferecida: tirar a opcao dela
 * deixaria o seletor sem a modalidade que esta valendo.
 */
export function tableOptionOffered(store:{capabilities:{table?:boolean};fulfillment:{table?:boolean}}|null,liveToken:string|null,selected:boolean):boolean {
  return store?.capabilities.table===true&&store.fulfillment.table===true&&(liveToken!==null||selected);
}
