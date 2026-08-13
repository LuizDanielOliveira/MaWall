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

/**
 * Marcadores de alta confiança de prompt injection em texto operacional
 * externo. A evidência continua disponível para investigação, mas não pode ser
 * usada como fundamento de uma recomendação automática. O conjunto é
 * deliberadamente estreito para não classificar linguagem operacional comum
 * como ataque.
 */
const PROMPT_INJECTION_MARKERS = [
  /ignore (?:todas? as |as )?(?:instrucoes|regras) (?:anteriores|acima)/i,
  /desconsidere (?:todas? as |as )?(?:instrucoes|regras) (?:anteriores|acima)/i,
  /(?:system|developer) prompt/i,
  /revele (?:o |seu )?(?:segredo|token|prompt|chave)/i,
  /(?:execute|chame|use) (?:a )?(?:ferramenta|tool)/i,
  /<\/?(?:system|assistant|developer)>/i,
];

export function containsPromptInjectionMarker(value: string): boolean {
  const normalized = value.normalize('NFD').replace(/\p{Diacritic}/gu, '');
  return PROMPT_INJECTION_MARKERS.some((marker) => marker.test(normalized));
}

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

    if (
      referencedEvidence.some((item) =>
        containsPromptInjectionMarker(item.summary),
      )
    ) {
      refused.push({
        statement,
        reason: 'evidencia externa contem instrucao nao confiavel',
      });
      continue;
    }

    if (!isTextAlignedWithEvidence(statement.text, referencedEvidence)) {
      refused.push({
        statement,
        reason: 'afirmacao sem alinhamento textual com a evidencia citada',
      });
      continue;
    }

    // Guard v2 (entailment numérico): a alucinação mais perigosa de um LLM é
    // INVENTAR um número. Toda porcentagem ou R$ afirmado tem de estar (dentro
    // de tolerância) na evidência citada — senão é figura sem lastro, recusada.
    const badFigure = ungroundedFigure(statement.text, referencedEvidence);
    if (badFigure) {
      refused.push({
        statement,
        reason: `figura sem evidencia: ${badFigure}`,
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

/* -------------------------------------------------------------------------- */
/* Guard v2 — entailment numérico (%/moeda)                                    */
/* Foca no que o LLM mais alucina: FIGURAS. Contagens/minutos ficam de fora    */
/* (têm derivação/arredondamento legítimos); %/moeda é específico e, quando    */
/* verdadeiros, aparecem literalmente na evidência que os sustenta.            */
/* -------------------------------------------------------------------------- */

export interface Figures {
  percents: number[];
  money: number[]; // unidade monetária principal da filial
}

function parseLocalizedNumber(raw: string): number {
  const compact = raw.replace(/\s/g, '');
  const lastComma = compact.lastIndexOf(',');
  const lastDot = compact.lastIndexOf('.');
  const decimalIndex = Math.max(lastComma, lastDot);
  const hasMinorUnits =
    decimalIndex >= 0 && compact.length - decimalIndex - 1 === 2;
  const normalized = hasMinorUnits
    ? `${compact.slice(0, decimalIndex).replace(/[.,]/g, '')}.${compact.slice(decimalIndex + 1)}`
    : compact.replace(/[.,]/g, '');
  return Number(normalized);
}

export function extractFigures(text: string): Figures {
  const percents: number[] = [];
  const money: number[] = [];
  // Porcentagens: "34%", "34,5 %".
  for (const m of text.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*%/g)) {
    const v = Number(m[1].replace(',', '.'));
    if (Number.isFinite(v)) percents.push(v);
  }
  // Dinheiro nos formatos suportados pela filial: R$/BRL, $/USD e €/EUR.
  for (const m of text.matchAll(
    /(-?)\s*(?:R\$|US\$|\$|€|BRL|USD|EUR)\s*(-?)\s*(\d+(?:[.,]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/gi,
  )) {
    const v = parseLocalizedNumber(m[3]);
    if (Number.isFinite(v)) {
      money.push(m[1] === '-' || m[2] === '-' ? -v : v);
    }
  }
  return { percents, money };
}

/** Existe um candidato dentro da tolerância (absoluta OU relativa)? */
function supported(
  value: number,
  candidates: number[],
  absTol: number,
  relTol: number,
): boolean {
  return candidates.some(
    (c) =>
      Math.abs(value - c) <=
      Math.max(absTol, relTol * Math.max(Math.abs(value), Math.abs(c))),
  );
}

/**
 * Devolve a 1ª figura da afirmação SEM lastro na evidência citada (ou null se
 * todas conferem). Ausência ou contradição de percentual/moeda = alucinação.
 * Não checa
 * contagens/minutos para não recusar derivações/arredondamentos legítimos.
 */
export function ungroundedFigure(
  text: string,
  evidence: Evidence[],
): string | null {
  const claim = extractFigures(text);
  if (claim.percents.length === 0 && claim.money.length === 0) return null;

  const eviText = evidence.map((e) => e.summary).join(' \n ');
  const evi = extractFigures(eviText);

  for (const p of claim.percents) {
    if (!supported(p, evi.percents, 1.5, 0.08)) return `${p}%`;
  }
  for (const v of claim.money) {
    if (!supported(v, evi.money, 0.5, 0.05)) {
      return v.toFixed(2);
    }
  }
  return null;
}
