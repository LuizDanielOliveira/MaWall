import type { ReplayOrderTransaction } from './public-order-transaction.ts';
import type { CustomerSession } from '../api-customer.ts';
import { isTableToken, tableSnapshotOf, type ResolvedTableContext, type TableContextRef, type TableReceiptPresence } from './table-order.ts';

export type TableProof = Readonly<{token:string;contextRef:TableContextRef}>;
export type TableResolution = {table:ResolvedTableContext;proof:TableProof|null};

/** An opaque reference selects the original scope; only the server authorizes this QR. */
export function tableReceiptProof(transaction:ReplayOrderTransaction,token:string|null):TableProof|null {
  const snapshot=tableSnapshotOf(transaction.snapshot,transaction.id);
  return snapshot&&isTableToken(token)?{token,contextRef:snapshot.tableContextRef}:null;
}

/** A candidate QR can replace the tab proof only for the original open session. */
export function tableCandidateMatches(transaction:ReplayOrderTransaction,candidate:ResolvedTableContext):boolean {
  const snapshot=tableSnapshotOf(transaction.snapshot,transaction.id);
  return snapshot!==null&&candidate.sessionOpen&&candidate.tableContextRef===snapshot.tableContextRef;
}

/** No journal transition, storage write or command: an abortable preflight read only. */
export async function resolveTableContext(slug:string,token:string,expectedRef?:TableContextRef,signal?:AbortSignal):Promise<TableResolution> {
  const {apiOrderContext}=await import('../api-order-context.ts');
  const table=await apiOrderContext.resolveTable(slug,token,signal);
  const matches=table.sessionOpen&&table.tableContextRef!==null&&(expectedRef===undefined||table.tableContextRef===expectedRef);
  return {table,proof:matches?{token,contextRef:table.tableContextRef!}:null};
}

/** Old original QR may still authorize only its original UUID even after closure/rotation.
 * Do not require GET resolve to succeed before asking the read-only receipt endpoint. */
export async function inspectTableReceipt(slug:string,transaction:ReplayOrderTransaction,token:string|null,signal?:AbortSignal,account?:CustomerSession|null):Promise<TableReceiptPresence> {
  const proof=tableReceiptProof(transaction,token);
  if(!proof)throw new TypeError('table:receipt-proof-unavailable');
  const {apiOrderContext}=await import('../api-order-context.ts');
  return apiOrderContext.receipt(slug,transaction,proof,signal,account);
}

/** A view may offer an explicit SAME-UUID retry after absence/unknown; never during an active execution.
 * This is a UI gate, not authorization. Parent still locks/rereads/verifies/persists markAttempt.
 * A fresh preflight and server transaction revalidation remain necessary at dispatch. */
export function canRetryTableOrder(transaction:ReplayOrderTransaction,table:ResolvedTableContext,token:string|null,presence:TableReceiptPresence|null):boolean {
  return isTableToken(token)&&tableCandidateMatches(transaction,table)&&(presence===null||presence.state==='ABSENT');
}
