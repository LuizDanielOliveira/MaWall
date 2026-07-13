import { createHash } from 'crypto';
import type { Evidence } from '../guard/truth-guard';

/**
 * Economia de decisão (Passo 1 / Fase E) — núcleo PURO. O briefing é recomputado
 * a cada chamada (display sempre fresco, Claude já cacheado), mas uma DECISÃO
 * nova (AiDecisionLog + materialização de ações) só nasce quando a SITUAÇÃO muda
 * de verdade. Sem isso, o poll registra o mesmo caso dezenas de vezes e envenena
 * o aprendizado com peso amostral falso.
 *
 * A "mesma situação" = mesmo NÍVEL DE RISCO + mesmo CONJUNTO de sinais (kind:ref).
 * Ignora de propósito o texto volátil (minutos que mudam a cada tick): dois
 * polls onde só o relógio andou são a mesma decisão.
 */

export const DECISION_REUSE_TTL_MS = 15 * 60_000;

/** Assinatura estrutural e estável da situação (determinística). */
export function evidenceSignatureHash(
  riskLevel: string,
  evidence: Evidence[],
): string {
  const parts = evidence.map((e) => `${e.kind}:${e.ref}`).sort();
  const canonical = `${riskLevel}|${parts.join(',')}`;
  return createHash('sha1').update(canonical).digest('hex').slice(0, 16);
}

export interface PriorDecision {
  id: string;
  evidenceHash?: string | null;
  createdAt: Date;
}

/**
 * Uma decisão anterior pode ser REUSADA (mesma situação, dentro da janela)?
 * Se sim, o briefing atual reaproveita o `decisionId` em vez de criar um novo
 * caso — o feedback do humano continua amarrado a UMA decisão por situação.
 */
export function canReuseDecision(
  prev: PriorDecision | null | undefined,
  hash: string,
  now: Date,
  ttlMs: number = DECISION_REUSE_TTL_MS,
): boolean {
  if (!prev || !prev.evidenceHash) return false;
  if (prev.evidenceHash !== hash) return false;
  return now.getTime() - prev.createdAt.getTime() <= ttlMs;
}
