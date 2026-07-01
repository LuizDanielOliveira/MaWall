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

const STOPWORDS = new Set([
  'agora',
  'ainda',
  'para',
  'pela',
  'pelo',
  'como',
  'com',
  'sem',
  'uma',
  'uns',
  'das',
  'dos',
  'que',
  'deve',
  'de',
  'da',
  'do',
  'em',
  'no',
  'na',
  'os',
  'as',
  'um',
  'ao',
  'ou',
  'a',
  'e',
  'o',
  'the',
  'and',
  'for',
  'with',
]);

export function guardStatements(
  statements: Statement[],
  evidence: Evidence[],
): GuardResult {
  const evidenceByRef = new Map(evidence.map((e) => [e.ref, e]));
  const validRefs = new Set(evidenceByRef.keys());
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

    const referencedEvidence = statement.evidenceRefs
      .map((ref) => evidenceByRef.get(ref))
      .filter((item): item is Evidence => Boolean(item));

    if (!isTextAlignedWithEvidence(statement.text, referencedEvidence)) {
      refused.push({
        statement,
        reason: 'afirmacao sem alinhamento textual com a evidencia citada',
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

function isTextAlignedWithEvidence(text: string, evidence: Evidence[]) {
  const statementTokens = tokenize(text);
  const evidenceTokens = new Set(
    evidence.flatMap((item) => [...tokenize(`${item.kind} ${item.summary}`)]),
  );

  if (statementTokens.size === 0 || evidenceTokens.size === 0) {
    return false;
  }

  const overlap = [...statementTokens].filter((token) =>
    evidenceTokens.has(token),
  );

  return overlap.length > 0;
}

function tokenize(value: string) {
  const normalized = value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
  const tokens = normalized.match(/[\p{L}\p{N}_-]+/gu) ?? [];

  return new Set(
    tokens.filter(
      (token) =>
        (token.length >= 2 || /^[a-z0-9]$/.test(token)) &&
        !STOPWORDS.has(token),
    ),
  );
}
