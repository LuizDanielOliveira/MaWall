export type KernelJournalStatus = 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';

export type KernelJournalSnapshot = {
  status: KernelJournalStatus;
  requestHash: string | null;
  fingerprintVersion: number | null;
  leaseExpiresAt: Date | null;
};

export type KernelJournalDecision =
  | { action: 'EXECUTE_NEW' }
  | { action: 'EXECUTE_RECLAIM' }
  | { action: 'REPLAY' }
  | { action: 'WAIT' }
  | { action: 'CONFLICT_FINGERPRINT' }
  | { action: 'OUTCOME_UNKNOWN' };

/**
 * Maquina de estados pura do kernel. SQL continua responsavel pelo lock; esta
 * funcao torna a politica revisavel sem mocks de banco e sem relogio implicito.
 */
export function decideKernelJournal(
  snapshot: KernelJournalSnapshot | null,
  expected: { requestHash: string; fingerprintVersion: number },
  now: Date,
): KernelJournalDecision {
  if (!snapshot) return { action: 'EXECUTE_NEW' };
  // FAILED sem versao pertence ao journal legado: seu efeito pode ter
  // confirmado antes da falha de resposta e nao existe fencing suficiente.
  // O kernel novo reutiliza o mesmo valor do enum para manter compatibilidade
  // N-1, mas sempre grava fingerprintVersion e pode entao retomar com fencing.
  if (snapshot.status === 'FAILED' && snapshot.fingerprintVersion === null) {
    return { action: 'OUTCOME_UNKNOWN' };
  }
  if (
    snapshot.requestHash !== expected.requestHash ||
    snapshot.fingerprintVersion !== expected.fingerprintVersion
  ) {
    return { action: 'CONFLICT_FINGERPRINT' };
  }
  if (snapshot.status === 'COMPLETED') return { action: 'REPLAY' };
  if (snapshot.status === 'FAILED') {
    return { action: 'EXECUTE_RECLAIM' };
  }

  const leaseExpiresAt = snapshot.leaseExpiresAt?.getTime() ?? 0;
  if (leaseExpiresAt > now.getTime()) return { action: 'WAIT' };
  return { action: 'EXECUTE_RECLAIM' };
}
