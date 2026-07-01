/**
 * Guard da hierarquia da verdade (Fase 6). Regra de ouro: sem evidência
 * rastreável a eventos, a IA NÃO afirma nada operacional. Toda afirmação
 * precisa citar refs de evidência válidas; as que não têm são RECUSADAS (não
 * silenciosamente aceitas). PURO e testável — é o que barra alucinação.
 */

export interface Evidence {
  ref: string; // id estável da evidência (evento/projeção/forense)
  kind: string;
  summary: string;
}

export interface Statement {
  text: string;
  evidenceRefs: string[];
  severity?: 'info' | 'warning' | 'critical';
}

export interface GuardResult {
  grounded: Statement[];
  refused: Array<{ statement: Statement; reason: string }>;
  refusedAll: boolean;
}

export function guardStatements(
  statements: Statement[],
  evidence: Evidence[],
): GuardResult {
  const validRefs = new Set(evidence.map((e) => e.ref));
  const grounded: Statement[] = [];
  const refused: Array<{ statement: Statement; reason: string }> = [];

  for (const statement of statements) {
    if (statement.evidenceRefs.length === 0) {
      refused.push({ statement, reason: 'sem evidência citada' });
      continue;
    }
    const missing = statement.evidenceRefs.filter((r) => !validRefs.has(r));
    if (missing.length > 0) {
      refused.push({
        statement,
        reason: `evidência inexistente: ${missing.join(', ')}`,
      });
      continue;
    }
    grounded.push(statement);
  }

  return {
    grounded,
    refused,
    // Recusa total: nenhuma afirmação sobreviveu (a IA se cala em vez de chutar).
    refusedAll: grounded.length === 0 && statements.length > 0,
  };
}
