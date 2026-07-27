import { createHash } from 'node:crypto';

const PII_PATTERNS: Array<[RegExp, string]> = [
  [
    /\b(Cliente|cliente|Nome|nome|Contato|contato|Entregador|entregador)\s*[:=-]?\s+\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+){0,3}/gu,
    '$1 [pessoa removida]',
  ],
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email removido]'],
  [
    /(?:\+?55[\s.-]?)?(?:\(?\d{2}\)?[\s.-]?)?(?:9[\s.-]?)?\d{4}[\s.-]?\d{4}\b/g,
    '[telefone removido]',
  ],
  [/\b\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}\b/g, '[documento removido]'],
  [/\b\d{2}[.\s]?\d{3}[.\s]?\d{3}\/?\d{4}-?\d{2}\b/g, '[documento removido]'],
  [
    /\b(?:rua|avenida|av\.?|alameda|travessa|estrada|rodovia)\s+[^,;\n]{2,70}(?:,\s*\d{1,6}[A-Za-z]?)?/gi,
    '[endereco removido]',
  ],
  [/\b-?\d{1,2}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}\b/g, '[coordenadas removidas]'],
];

const SENSITIVE_KEYS =
  /^(?:customerName|customer_name|guestName|guest_name|cliente|phone|telefone|email|cpf|cnpj|document|documento|address|addressLine|addressLabel|neighborhood|bairro|latitude|longitude|lat|lng)$/i;

/**
 * Pseudonimo estavel para distinguir entidades no fluxo operacional sem expor
 * o identificador original. Nao e anonimização: o vinculo real continua apenas
 * no banco e nas telas que ja possuem a permissao de dominio.
 */
export function aiPseudonym(kind: string, stableId: string): string {
  const token = createHash('sha256')
    .update(`${kind}:${stableId}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  return `${kind} #${token}`;
}

/**
 * Redacao de defesa em profundidade para texto livre que cruza a fronteira do
 * provedor ou da observabilidade. Dados estruturados devem ser minimizados na
 * origem; este filtro cobre PII acidental em perguntas, notas e summaries.
 */
export function redactAiText(value: string): string {
  let redacted = value;
  for (const [pattern, replacement] of PII_PATTERNS) {
    redacted = redacted.replace(pattern, replacement);
  }
  return redacted;
}

/**
 * Sanitiza recursivamente resultados de ferramentas antes de serializa-los para
 * um provedor externo. Datas e valores operacionais permanecem utilizaveis.
 */
export function sanitizeAiPayload(value: unknown): unknown {
  if (typeof value === 'string') return redactAiText(value);
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => sanitizeAiPayload(item));
  if (typeof value !== 'object') return null;

  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    output[key] = SENSITIVE_KEYS.test(key)
      ? '[dado pessoal removido]'
      : sanitizeAiPayload(item);
  }
  return output;
}
