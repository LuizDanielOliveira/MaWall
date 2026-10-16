import type { AiStructuredOutput } from '../providers/ai-provider.port';
import {
  CHAT_CLAIM_ENTITIES_RULE,
  CHAT_CLAIM_NUMBERS_RULE,
  CHAT_CLAIM_REFS_RULE,
} from './chat-claim-contract';
import { CHAT_CHART_LIMIT, type ChatChartRequest } from './chat-charts';
import { financialSemanticsAreGrounded } from './financial-analysis';
import {
  CHAT_PLACES_SCHEMA,
  parsePlaceRequests,
  type ChatPlaceRequest,
} from './chat-places';

export const CHAT_UNCERTAINTY_REASON_CODES = [
  'WINDOW_LIMITED',
  'DATA_INCOMPLETE',
  'COST_UNKNOWN',
  'FORECAST_UNCERTAIN',
  'PROVIDER_LIMITATION',
  'NO_CURRENT_EVIDENCE',
  'ATTACHMENT_READ',
] as const;

export type ChatUncertaintyReasonCode =
  (typeof CHAT_UNCERTAINTY_REASON_CODES)[number];
export type ChatFigureKind =
  'count' | 'number' | 'currency_minor' | 'percent' | 'duration';

export type ChatClaimFigure = Readonly<{
  ref: string;
  path: string;
  value: number;
  display: string;
  kind: ChatFigureKind;
  unit: string | null;
}>;

export type ChatClaimEntity = Readonly<{
  ref: string;
  path: string;
  label: string;
}>;

/**
 * `fact` afirma o que os dados mostram. `suggestion` e a opiniao de gestor da
 * Sinapse (preco novo, prato novo, combo, escala): pode trazer numeros que
 * NAO estao nos dados, desde que declarados em `proposedFigures`, e o servidor
 * a rotula como "Sugestão:" para nunca parecer fato apurado.
 */
export type ChatClaimKind = 'fact' | 'suggestion';

export const CHAT_SUGGESTION_PREFIX = 'Sugestão: ';

export type StructuredChatClaim = Readonly<{
  kind: ChatClaimKind;
  text: string;
  refs: readonly string[];
  figures: readonly ChatClaimFigure[];
  entities: readonly ChatClaimEntity[];
  proposedFigures: readonly string[];
}>;

type StructuredChatAnswer = Readonly<{
  claims: readonly StructuredChatClaim[];
  uncertaintyReasons: readonly ChatUncertaintyReasonCode[];
  followUps: readonly string[];
  charts: readonly ChatChartRequest[];
  places: readonly ChatPlaceRequest[];
}>;

/** Ate 3 proximas perguntas curtas; viram botoes "Continuar" na tela. */
export const CHAT_FOLLOW_UP_LIMIT = 3;
const FOLLOW_UP_CHARS = 120;

// As descricoes dizem ao modelo as MESMAS regras que `displayMatchesFigure`
// e `validateClaim` aplicam. Sem elas o modelo inventava `unit: "unidades"`
// numa contagem ou `unit: null` num percentual, e claims verdadeiras eram
// recusadas — medido no teste ao vivo de 09/10/2026 (8 de 8 recusadas).
const figureSchema = {
  type: 'object',
  properties: {
    ref: { type: 'string', description: 'Ref do objeto que contem o valor.' },
    path: {
      type: 'string',
      description:
        'JSON Pointer do valor dentro desse objeto, ex.: /quantity. Se o numero so existe dentro de um texto (ex.: /summary "0 em preparo"), aponte para esse texto.',
    },
    value: {
      type: 'number',
      description:
        'O valor exato do dado; currency_minor e em centavos, como no dado.',
    },
    display: {
      type: 'string',
      description:
        'O trecho exato do texto: count/number so o numero ("180"); percent com % ("76%"); currency_minor com simbolo ("R$ 16.020,00").',
    },
    kind: {
      type: 'string',
      enum: ['count', 'number', 'currency_minor', 'percent', 'duration'],
    },
    unit: {
      type: ['string', 'null'],
      description:
        'count e number: null (a unidade, como kg, fica no texto fora do display); percent: "%"; currency_minor: "BRL"; duration: a unidade.',
    },
  },
  required: ['ref', 'path', 'value', 'display', 'kind', 'unit'],
  additionalProperties: false,
} as const;

export const CHAT_STRUCTURED_OUTPUT: AiStructuredOutput = {
  name: 'restaurant_operational_answer',
  description:
    'Claims grounded by exact JSON Pointer paths. Every factual number and entity in text must be declared. Uncertainty uses only server-known reason codes.',
  strict: true,
  schema: {
    type: 'object',
    properties: {
      claims: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['fact', 'suggestion'],
              description:
                'fact: o que os dados mostram. suggestion: sua recomendacao de gestor (preco, prato, combo, acao); o servidor rotula como Sugestao.',
            },
            text: { type: 'string' },
            refs: {
              type: 'array',
              items: { type: 'string' },
              description:
                CHAT_CLAIM_REFS_RULE +
                'Vazio (com figures e entities vazios) so para frase de conversa sem numero e sem nome vindo dos dados.',
            },
            figures: { type: 'array', items: figureSchema },
            entities: {
              type: 'array',
              description: CHAT_CLAIM_ENTITIES_RULE,
              items: {
                type: 'object',
                properties: {
                  ref: { type: 'string' },
                  path: { type: 'string' },
                  label: {
                    type: 'string',
                    description:
                      'O nome exatamente como no dado; pode ser um trecho de um texto (ex.: "Mesa 12" dentro de /summary).',
                  },
                },
                required: ['ref', 'path', 'label'],
                additionalProperties: false,
              },
            },
            proposedFigures: {
              type: 'array',
              items: { type: 'string' },
              description:
                CHAT_CLAIM_NUMBERS_RULE +
                'Declare o display literal do valor proposto (ex.: "R$ 42,90", "15%").',
            },
          },
          required: [
            'kind',
            'text',
            'refs',
            'figures',
            'entities',
            'proposedFigures',
          ],
          additionalProperties: false,
        },
      },
      uncertaintyReasons: {
        type: 'array',
        items: { type: 'string', enum: [...CHAT_UNCERTAINTY_REASON_CODES] },
        description:
          'Quase sempre vazio. So o codigo que se aplica de verdade: WINDOW_LIMITED = a pergunta pede mais tempo do que o periodo que a ferramenta cobriu (ex.: o periodo foi limitado); DATA_INCOMPLETE = uma fonte usada na resposta veio cortada (truncado) ou com erro/dado faltando — nunca pela observacao do guia do sistema; COST_UNKNOWN = a resposta usa custo, CMV ou margem e parte dos itens nao tem custo cadastrado; FORECAST_UNCERTAIN = a resposta se apoia em previsao ou projecao; NO_CURRENT_EVIDENCE = nao ha dado atual para responder; PROVIDER_LIMITATION = nao use (o servidor marca). Resposta so com o guia do sistema ou so conversa: vazio.',
      },
      followUps: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Ate 3 proximas perguntas curtas (ate 12 palavras) que a pessoa provavelmente quer fazer agora, escritas como ela falaria, em primeira pessoa. Vazio numa saudacao.',
      },
      charts: {
        type: 'array',
        description:
          'Ate 2 graficos para mostrar na conversa: a ref de um resultado de get_chart_data DESTA pergunta. O servidor desenha a partir do dado; voce so escolhe qual. Vazio quando nao ha grafico.',
        items: {
          type: 'object',
          properties: {
            ref: {
              type: 'string',
              description: 'A ref do resultado de get_chart_data.',
            },
            // Sem `null` de proposito: cada uniao custa caro no modo estrito
            // (teto de 16 por pedido, somando as ferramentas). "auto" e o
            // texto vazio fazem o papel do null.
            kind: {
              type: 'string',
              enum: ['auto', 'bar', 'line'],
              description:
                'line para evolucao no tempo (mes, semana, dia, hora); bar para comparar categorias; auto deixa o servidor escolher.',
            },
            title: {
              type: 'string',
              description:
                'Titulo curto, sem numeros; vazio ("") usa o titulo do dado.',
            },
          },
          required: ['ref', 'kind', 'title'],
          additionalProperties: false,
        },
      },
      places: CHAT_PLACES_SCHEMA,
    },
    required: ['claims', 'uncertaintyReasons', 'followUps', 'charts', 'places'],
    additionalProperties: false,
  },
};

export type ValidatedChatClaims = Readonly<{
  answer: string;
  claims: readonly StructuredChatClaim[];
  refused: number;
  uncertainty: string;
  followUps: readonly string[];
  /**
   * Os graficos que o modelo pediu (so ref, tipo e titulo). Quem confere a
   * ref contra o dado desta pergunta e monta os pontos e `chat-charts.ts`.
   */
  charts: readonly ChatChartRequest[];
  /** Os lugares que o modelo pediu; quem confere na fonte e `chat-places.ts`. */
  places: readonly ChatPlaceRequest[];
}>;

/**
 * O que a pessoa le embaixo da resposta, em portugues de gente. Antes eram
 * frases de relatorio sem acento ("Ha dados incompletos na fonte
 * consultada.") que apareciam ate em resposta tirada so do guia das telas.
 */
const UNCERTAINTY_TEXT: Readonly<Record<ChatUncertaintyReasonCode, string>> = {
  WINDOW_LIMITED: 'Considerei só o período consultado.',
  DATA_INCOMPLETE: 'Parte dos dados consultados veio incompleta.',
  COST_UNKNOWN:
    'Alguns itens ainda não têm custo cadastrado; custo e margem podem estar incompletos.',
  FORECAST_UNCERTAIN: 'É uma previsão: o resultado real pode variar.',
  PROVIDER_LIMITATION:
    'O provedor de IA não concluiu toda a análise desta vez.',
  NO_CURRENT_EVIDENCE:
    'Não há dado atual suficiente para afirmar mais que isso.',
  ATTACHMENT_READ: 'Valores lidos do anexo; confira antes de confirmar.',
};

/** Codigos que falam de uma FONTE de dados: sem dado citado, nao se aplicam. */
const DATA_UNCERTAINTY_CODES: ReadonlySet<ChatUncertaintyReasonCode> = new Set([
  'WINDOW_LIMITED',
  'DATA_INCOMPLETE',
  'COST_UNKNOWN',
  'FORECAST_UNCERTAIN',
]);

export const CHAT_NO_EVIDENCE_ANSWER =
  'Não há evidência suficiente para sustentar a resposta.';

export const CHAT_CLAIM_LIMIT = 12;

export type ChatValidationOptions = Readonly<{
  /**
   * Alguma fonte desta pergunta avisou que veio cortada, com erro ou com dado
   * faltando. Sem isso, "dados incompletos" e palpite do modelo e sai.
   */
  dataIncomplete?: boolean;
}>;

const INLINE_REF_PATTERN =
  /\b(?:load|deadline|rank|table|salon|forecast|pattern|episode|hypothesis|customer|stock|menu|delivery|profile|ai-performance|sales|inventory|ai-impact|learning|help|finance|movement|action|settings|account|web|live|chart|plan|reservations|source|memory|calc|doc):[A-Za-z0-9][A-Za-z0-9._:-]*/i;

/**
 * Fails closed unless every factual token is bound to an exact scalar at an
 * exact JSON Pointer. The provider never controls citations or uncertainty
 * prose: both are rendered below from validated structures.
 */
export function validateStructuredChatAnswer(
  raw: string,
  evidenceByRef: ReadonlyMap<string, unknown>,
  options: ChatValidationOptions = {},
): ValidatedChatClaims {
  const parsed = parseStructuredAnswer(raw);
  if (!parsed) return invalidStructuredAnswer();

  const supported: StructuredChatClaim[] = [];
  let refused = 0;
  for (const claim of parsed.claims) {
    const validated = validateClaimForStream(claim, evidenceByRef);
    if (!validated) {
      refused += 1;
      continue;
    }
    supported.push(validated);
  }

  const reasons = [...parsed.uncertaintyReasons];
  if (
    supported.some((claim) =>
      claim.refs.some((ref) => {
        const payload = evidenceByRef.get(ref);
        return (
          ref.startsWith('doc:') ||
          (ref.startsWith('calc:') &&
            isRecord(payload) &&
            payload.anexo === true)
        );
      }),
    ) &&
    !reasons.includes('ATTACHMENT_READ')
  )
    reasons.push('ATTACHMENT_READ');
  const uncertainty = renderUncertainty(
    applicableUncertainty(reasons, supported, options),
  );
  const lines = supported.map((claim) => {
    // A sugestao sai sem citacao no texto: o rotulo a separa do fato, e os
    // numeros propostos nao estao na evidencia para o truth guard conferir.
    // As refs dela continuam aparecendo como fontes.
    if (claim.kind === 'suggestion') {
      return `${CHAT_SUGGESTION_PREFIX}${claim.text.trim()}`;
    }
    const citations = claim.refs.map((ref) => `(${ref})`).join(' ');
    return `${claim.text.trim()} ${citations}`.trim();
  });
  // Nada sobreviveu: a resposta diz isso, em vez de virar so a linha de
  // incerteza solta.
  if (lines.length === 0) lines.push(CHAT_NO_EVIDENCE_ANSWER);
  if (uncertainty) lines.push(`Incerteza: ${uncertainty}`);

  return {
    answer: lines.join('\n\n'),
    claims: supported,
    refused,
    uncertainty,
    // Pergunta sugerida nao e fato, mas tambem nao carrega ref nem promessa:
    // a que cita uma ref crua fica de fora.
    followUps: parsed.followUps,
    charts: parsed.charts,
    places: parsed.places,
  };
}

export function validateClaimForStream(
  value: unknown,
  evidenceByRef: ReadonlyMap<string, unknown>,
): StructuredChatClaim | null {
  const claim = parseClaim(value);
  if (!claim || !validateClaim(claim, evidenceByRef)) return null;
  return claim.kind === 'suggestion'
    ? { ...claim, text: withoutSuggestionLabel(claim.text) }
    : claim;
}

/**
 * As claims que a validacao recusaria, com o motivo de cada uma. Resposta que
 * nem e o JSON do contrato volta como uma recusa so.
 */
export function explainRefusedClaims(
  raw: string,
  evidenceByRef: ReadonlyMap<string, unknown>,
): Array<{ text: string; reason: string }> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [{ text: '', reason: 'a resposta não é o JSON do contrato' }];
  }
  if (!parseStructuredAnswer(raw) || !isRecord(value))
    return [
      {
        text: '',
        reason:
          'o JSON não segue o contrato (claims, uncertaintyReasons, followUps, charts, places)',
      },
    ];
  const refused: Array<{ text: string; reason: string }> = [];
  for (const item of value.claims as unknown[]) {
    const claim = parseClaim(item);
    if (!claim) continue;
    const reason = claimRefusalReason(claim, evidenceByRef);
    if (reason) refused.push({ text: claim.text.slice(0, 240), reason });
  }
  return refused;
}

function validateClaim(
  claim: StructuredChatClaim,
  evidenceByRef: ReadonlyMap<string, unknown>,
): boolean {
  return claimRefusalReason(claim, evidenceByRef) === null;
}

/**
 * POR QUE A CLAIM CAIU, em palavras que o modelo entende. Volta para ele na
 * rodada de autocorrecao: antes a resposta inteira virava "Nao ha evidencia
 * suficiente" sem que ninguem soubesse o que faltou declarar.
 */
export function claimRefusalReason(
  claim: StructuredChatClaim,
  evidenceByRef: ReadonlyMap<string, unknown>,
): string | null {
  if (INLINE_REF_PATTERN.test(claim.text))
    return 'há uma ref escrita no texto; tire a ref do texto (ela vai só em refs)';
  // Calculated scenarios never become observed facts, including chained calculations.
  if (
    claim.kind === 'fact' &&
    claim.refs.some((ref) => {
      const evidence = evidenceByRef.get(ref);
      return (
        ref.startsWith('calc:') &&
        isRecord(evidence) &&
        evidence.simulacao === true
      );
    })
  )
    return 'cálculo de simulação só pode aparecer em kind suggestion';
  if (claim.kind !== 'suggestion' && claim.proposedFigures.length > 0) {
    return 'fact não pode ter proposedFigures; mova a proposta para uma suggestion';
  }
  const proposed = unique(claim.proposedFigures.map(normalizeDisplay));
  const textTokens = unique(extractClaimFigureTokens(claim.text));
  if (
    proposed.length !== claim.proposedFigures.length ||
    proposed.some((display) => !textTokens.includes(display))
  ) {
    return 'cada item de proposedFigures precisa aparecer literalmente no texto, sem repetição';
  }
  if (
    claim.refs.length === 0 &&
    claim.figures.length === 0 &&
    claim.entities.length === 0
  ) {
    return isGroundingFreeProse(claim.text, evidenceByRef, proposed)
      ? null
      : 'o texto tem número ou nome vindo dos dados sem figure ou entity; declare-os ou reescreva sem eles';
  }
  const refs = unique(claim.refs);
  if (
    refs.length !== claim.refs.length ||
    refs.length === 0 ||
    refs.some((ref) => !evidenceByRef.has(ref))
  ) {
    return `refs repetidas ou inexistentes (${
      claim.refs.filter((ref) => !evidenceByRef.has(ref)).join(', ') ||
      'repetidas'
    }); use só refs devolvidas pelas ferramentas`;
  }
  if (claim.figures.length === 0 && claim.entities.length === 0)
    return 'a claim tem refs mas nenhuma figure ou entity; declare o nome (entity) ou o número (figure) que vem da fonte';

  const boundRefs = unique([
    ...claim.figures.map((figure) => figure.ref),
    ...claim.entities.map((entity) => entity.ref),
  ]).sort();
  if (!sameStrings([...refs].sort(), boundRefs))
    return 'refs precisa ser exatamente a união das refs das figures e entities';

  // Todo numero do texto e um dado declarado OU uma proposta declarada; os
  // dois conjuntos nao se misturam.
  const textFigures = textTokens
    .filter((display) => !proposed.includes(display))
    .sort();
  const declaredDisplays = unique(
    claim.figures.map((figure) => normalizeDisplay(figure.display)),
  ).sort();
  if (
    declaredDisplays.length !== claim.figures.length ||
    declaredDisplays.some((display) => proposed.includes(display)) ||
    !sameStrings(textFigures, declaredDisplays)
  ) {
    const missing = textFigures.filter(
      (display) => !declaredDisplays.includes(display),
    );
    return missing.length > 0
      ? `os números ${missing.map((display) => `"${display}"`).join(', ')} estão no texto sem figure; declare com a fonte ou tire do texto (em suggestion, use proposedFigures)`
      : 'há figure declarada cujo display não aparece no texto, ou display repetido';
  }

  for (const figure of claim.figures) {
    if (!refs.includes(figure.ref))
      return `a figure "${figure.display}" aponta para uma ref fora de refs`;
    const payload = evidenceByRef.get(figure.ref);
    if (!documentPathIsAvailable(figure.ref, payload, figure.path))
      return `o trecho ${figure.path} do anexo ${figure.ref} não foi lido`;
    const resolved = resolveJsonPointer(payload, figure.path);
    if (
      figure.ref.startsWith('calc:') &&
      figure.path === '/resultado' &&
      typeof resolved !== 'number'
    )
      return `o cálculo ${figure.ref} não tem resultado numérico`;
    if (!figureIsGrounded(resolved, figure))
      return `o número "${figure.display}" não está em ${figure.ref} no caminho ${figure.path}; aponte para o campo que o contém (em fonte web, o trecho em /trechos/N) ou tire o número`;
    if (!displayMatchesFigure(figure))
      return `a figure "${figure.display}" tem kind/unit/value incoerentes com o display`;
  }

  const declaredEntities = new Set<string>();
  for (const entity of claim.entities) {
    if (
      !refs.includes(entity.ref) ||
      isCalculationSyntax(entity.ref, entity.path) ||
      !containsExactText(claim.text, entity.label)
    ) {
      return `a entity "${entity.label}" precisa aparecer literalmente no texto e apontar para uma ref de refs`;
    }
    const payload = evidenceByRef.get(entity.ref);
    if (!documentPathIsAvailable(entity.ref, payload, entity.path))
      return `o trecho ${entity.path} do anexo ${entity.ref} não foi lido`;
    const resolved = resolveJsonPointer(payload, entity.path);
    if (!entityIsGrounded(resolved, entity))
      return `o nome "${entity.label}" não está em ${entity.ref} no caminho ${entity.path}; aponte para o campo que contém esse texto exato (em fonte web: /titulo, /perfil ou /trechos/N)`;
    const identity = `${entity.ref}\u0000${entity.path}\u0000${entity.label}`;
    if (declaredEntities.has(identity))
      return `a entity "${entity.label}" foi declarada duas vezes`;
    declaredEntities.add(identity);
  }

  // If provider prose repeats a string scalar from the cited payload, that
  // name also needs a declared entity. This catches undeclared product or
  // customer names while ignoring ids, refs and tiny glue strings. One
  // declaration grounds the name: "Caixa" is a screen, a report tab and a
  // settings panel at once, and asking for every path refused true sentences.
  // Vocabulario da tela (o mapa do sistema, nomes de menu, palavras comuns)
  // nao e nome que precise de lastro: ver `isDataName`.
  for (const ref of refs) {
    const mentioned = new Set<string>();
    for (const scalar of stringScalars(evidenceByRef.get(ref))) {
      if (!isDataName(ref, scalar.path, scalar.value)) continue;
      if (containsExactText(claim.text, scalar.value)) {
        // A summary is a sentence, not a second identity. The entity was
        // already checked against this exact source field above.
        if (
          scalar.path.endsWith('/summary') &&
          claim.entities.some(
            (entity) => entity.ref === ref && entity.path === scalar.path,
          )
        )
          continue;
        mentioned.add(scalar.value);
      }
    }
    for (const value of mentioned) {
      if (
        !claim.entities.some(
          (entity) =>
            entity.ref === ref &&
            entity.label.toLocaleLowerCase('pt-BR') ===
              value.toLocaleLowerCase('pt-BR'),
        )
      ) {
        return `o nome "${value}" de ${ref} aparece no texto sem entity; declare a entity desse nome`;
      }
    }
  }
  return financialSemanticsAreGrounded(claim, evidenceByRef)
    ? null
    : 'afirmação financeira (lucro, margem, comparação) sem base conferida; use analyze_financial e copie a claim dele';
}

function documentPathIsAvailable(
  ref: string,
  payload: unknown,
  path: string,
): boolean {
  if (!ref.startsWith('doc:')) return true;
  return (
    isRecord(payload) &&
    payload.legivel === true &&
    (!Array.isArray(payload.naoLidos) ||
      !payload.naoLidos.some(
        (unread: unknown) =>
          typeof unread === 'string' &&
          (unread === '/' || path === unread || path.startsWith(`${unread}/`)),
      ))
  );
}

/**
 * Boa parte da evidencia operacional chega em texto corrido ("Risco NORMAL:
 * 0 em preparo, 2 atrasados"), sem campo numerico proprio. Exigir sempre um
 * numero isolado tornava impossivel citar a situacao do salao: toda claim
 * sobre ela era recusada. O numero pode apontar para o texto, desde que
 * apareca LA como figura, exatamente com o display declarado.
 */
function figureIsGrounded(resolved: unknown, figure: ChatClaimFigure): boolean {
  if (typeof resolved === 'number') {
    return Number.isFinite(resolved) && Object.is(resolved, figure.value);
  }
  return (
    typeof resolved === 'string' &&
    extractFigureTokens(resolved).includes(normalizeDisplay(figure.display))
  );
}

/** O nome e o valor inteiro do campo, ou um trecho dele com cara de nome. */
function entityIsGrounded(resolved: unknown, entity: ChatClaimEntity): boolean {
  if (typeof resolved !== 'string') return false;
  if (resolved === entity.label) return true;
  return (
    isEntityCandidate(entity.path, entity.label) &&
    containsExactText(resolved, entity.label)
  );
}

/**
 * Frase de conversa (saudacao, oferta de ajuda, sugestao geral) nao tem o que
 * citar. Ela passa sem refs so se nao carregar NADA que pareca fato dos
 * dados: nenhum numero e nenhum nome dos dados (prato, insumo, categoria,
 * mesa...) que exista na evidencia consultada. Palavra da tela ou do dia a
 * dia ("agora", "caixa", "conta") nao conta como nome dos dados: antes,
 * "Posso montar a lasanha agora mesmo." caia porque "Agora" e o nome de uma
 * area da tela da Sinapse. Fato sem lastro continua exigindo ref, figure ou
 * entity.
 */
function isGroundingFreeProse(
  text: string,
  evidenceByRef: ReadonlyMap<string, unknown>,
  proposed: readonly string[],
): boolean {
  if (
    !text.trim() ||
    extractClaimFigureTokens(text).some(
      (display) => !proposed.includes(display),
    )
  ) {
    return false;
  }
  for (const [ref, payload] of evidenceByRef) {
    for (const scalar of stringScalars(payload)) {
      if (
        isDataName(ref, scalar.path, scalar.value) &&
        containsExactText(text, scalar.value)
      ) {
        return false;
      }
    }
  }
  return true;
}

function displayMatchesFigure(figure: ChatClaimFigure): boolean {
  const display = normalizeDisplay(figure.display);
  if (figure.kind === 'currency_minor') {
    if (!Number.isSafeInteger(figure.value)) return false;
    const currency = parseCurrency(display);
    return (
      currency !== null &&
      currency.unit === figure.unit &&
      currency.minor === figure.value
    );
  }
  if (figure.kind === 'percent') {
    if (figure.unit !== '%') return false;
    const parsed = parseLocalizedNumber(display.replace(/%$/, ''));
    return parsed !== null && parsed === figure.value && display.endsWith('%');
  }
  if (figure.kind === 'count' && !Number.isInteger(figure.value)) return false;
  if (figure.kind === 'duration' && !figure.unit) return false;
  if ((figure.kind === 'number' || figure.kind === 'count') && figure.unit) {
    return false;
  }
  const parsed = parseLocalizedNumber(display);
  return parsed !== null && parsed === figure.value;
}

function extractFigureTokens(text: string): string[] {
  const expression =
    /[+-]*(?:R\$|US\$|\$|€)\s*[+-]*\d(?:[\d.,]*\d)?|-?\d+(?:[.,]\d+)?%|-?\d+(?:[.,]\d+)?/gu;
  return [...text.matchAll(expression)].map((match) =>
    normalizeDisplay(match[0]),
  );
}

/**
 * Only sequential Markdown list markers are presentation, not restaurant data.
 * Source fields and figure displays still use the literal extractor above.
 * Keep isolated numbers, nonsequential lists, indented code and fenced code
 * subject to the normal numeric evidence checks.
 */
function extractClaimFigureTokens(text: string): string[] {
  if (/```|~~~/u.test(text)) return extractFigureTokens(text);
  const lines = text.split(/\r?\n/u);
  const marker = /^( {0,3})([1-9]\d{0,8})\.[\t ]+(\S.*)$/u;
  for (let start = 0; start < lines.length; start += 1) {
    const first = marker.exec(lines[start]);
    if (!first || first[2] !== '1') continue;
    let end = start + 1;
    while (end < lines.length) {
      const item = marker.exec(lines[end]);
      if (!item || item[1] !== first[1] || Number(item[2]) !== end - start + 1)
        break;
      end += 1;
    }
    if (end - start < 2) continue;
    for (let index = start; index < end; index += 1) {
      lines[index] = lines[index].replace(marker, '$1$3');
    }
    start = end - 1;
  }
  return extractFigureTokens(lines.join('\n'));
}

function parseCurrency(
  display: string,
): { minor: number; unit: 'BRL' | 'USD' | 'EUR' } | null {
  const match = display.match(/^(-?)(R\$|US\$|\$|€)\s*(-?)([\d.,]+)$/u);
  if (!match || (match[1] && match[3])) return null;
  const symbol = match[2];
  const raw = `${match[1] || match[3]}${match[4]}`;
  const commaDecimal = symbol === 'R$' || symbol === '€';
  const valid = commaDecimal
    ? /^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/u
    : /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/u;
  if (!valid.test(raw)) return null;
  const canonical = commaDecimal
    ? raw.replace(/\./g, '').replace(',', '.')
    : raw.replace(/,/g, '');
  const [whole, fraction = ''] = canonical.replace(/^-/, '').split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  const minor = Number(canonical.startsWith('-') ? -cents : cents);
  if (!Number.isSafeInteger(minor)) return null;
  return {
    minor,
    unit: symbol === 'R$' ? 'BRL' : symbol === '€' ? 'EUR' : 'USD',
  };
}

function parseLocalizedNumber(value: string): number | null {
  const compact = value.trim().replace(/\s+/g, '');
  if (!/^-?[\d.,]+$/.test(compact)) return null;
  const comma = compact.lastIndexOf(',');
  const dot = compact.lastIndexOf('.');
  let canonical = compact;
  if (comma >= 0 && dot >= 0) {
    const decimal = comma > dot ? ',' : '.';
    const grouping = decimal === ',' ? /\./g : /,/g;
    canonical = compact.replace(grouping, '').replace(decimal, '.');
  } else if (comma >= 0) {
    canonical = compact.replace(',', '.');
  }
  const parsed = Number(canonical);
  return Number.isFinite(parsed) ? parsed : null;
}

function resolveJsonPointer(root: unknown, pointer: string): unknown {
  if (pointer === '') return root;
  if (!pointer.startsWith('/')) return undefined;
  let current = root;
  for (const encoded of pointer.slice(1).split('/')) {
    const segment = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
    if (
      segment === '__proto__' ||
      segment === 'prototype' ||
      segment === 'constructor'
    ) {
      return undefined;
    }
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return undefined;
      current = current[Number(segment)];
    } else if (isRecord(current) && Object.hasOwn(current, segment)) {
      current = current[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

function stringScalars(
  value: unknown,
  path = '',
): Array<{ path: string; value: string }> {
  if (typeof value === 'string') return [{ path, value }];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      stringScalars(item, `${path}/${index}`),
    );
  }
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    stringScalars(item, `${path}/${escapeJsonPointer(key)}`),
  );
}

/**
 * Campos que o servidor escreve para explicar o dado ("subiu", "hoje até
 * agora"), e nao nomes vindos do restaurante. Exigir entity para "subiu"
 * recusava "o faturamento subiu 12%".
 */
const SERVER_WORDING_PATH = /(?:^|\/)(?:direcao|descricao|metodo|observacao)$/;

/**
 * Mais campos que o servidor escreve (situacao, motivo, titulo, nota,
 * codigos de estado). Valem so para a pergunta "este texto repete um nome dos
 * dados sem declarar?": "Faturamento por mes" (titulo de grafico) ou "no
 * estoque" (nota da ficha) nao sao nomes. Uma entity declarada como trecho de
 * um desses campos continua valendo (ver `entityIsGrounded`).
 */
const DATA_WORDING_PATH =
  /(?:^|\/)(?:situacao|motivo|nota|instrucao|mensagem|titulo|unidade|moeda|tipo|kind|status|riskLevel|rotuloCompleto)$/;

/** Nome de cargo (ex.: "Caixa", "Gerente") e rotulo da conta, nao fato. */
const ROLE_PATH = /(?:^|\/)(?:cargos(?:\/\d+)?|cargo)$/;

/**
 * VOCABULARIO DA TELA E DO DIA A DIA NAO E NOME QUE PRECISA DE LASTRO.
 *
 * O validador exige entity para todo nome dos dados que aparece no texto, e
 * isso pega prato ou insumo inventado. Mas os dados tambem trazem palavras
 * comuns: o nome das telas ("Caixa", "Conta", "Pedidos"), as areas da tela da
 * Sinapse ("Agora", "Previsao"), canais ("Salao", "Delivery") e cargos.
 * Exigir lastro para elas derrubava frases verdadeiras e naturais ("confira o
 * caixa", "posso montar agora") — medido em producao em 11/10/2026. Numero
 * continua exigindo figure, e nome de prato, insumo, categoria ou mesa
 * continua exigindo entity.
 */
const COMMON_VOCABULARY = [
  // Telas, menus e areas (os nomes do mapa do sistema).
  'agora',
  'vender',
  'mapa do salão',
  'mesa',
  'mesas',
  'cozinha',
  'bar',
  'pedido',
  'pedidos',
  'conta',
  'contas',
  'caixa',
  'cardápio',
  'estoque',
  'clientes',
  'reservas',
  'central operacional',
  'relatórios',
  'integrações',
  'implantação',
  'rotas & entregas',
  'rotas e entregas',
  'entregas',
  'sinapse',
  'comando do turno',
  'configurações',
  'central de ajuda',
  'kds',
  'comanda',
  'fechamento',
  'prioridades',
  'turno',
  'turnos',
  'previsão',
  'memória',
  'conversa',
  'saúde',
  'auditoria',
  'autonomia',
  'produção',
  'geral',
  'financeiro',
  'mapa',
  'impressão',
  'segurança',
  'personalização',
  'assinatura',
  'usuários',
  'cargos',
  'plano',
  'equipe',
  // Canais, formas e palavras do dia a dia.
  'salão',
  'balcão',
  'retirada',
  'delivery',
  'dinheiro',
  'cortesia',
  'hoje',
  'ontem',
  'amanhã',
  'sem categoria',
  // Cargos de fabrica.
  'gerente',
  'garçom',
  'visualizador',
  'proprietário',
  'dono',
  'administrador',
];

function vocabularyKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim();
}

const UI_VOCABULARY: ReadonlySet<string> = new Set(
  COMMON_VOCABULARY.map(vocabularyKey),
);

export function isUiVocabulary(value: string): boolean {
  return UI_VOCABULARY.has(vocabularyKey(value));
}

/**
 * Nome dos dados que, se aparecer no texto, precisa estar declarado. O mapa
 * do sistema (`help:`) inteiro e vocabulario da tela: tela, area e botao que
 * existem nao sao fato a provar, e botao inventado nao estaria nos dados de
 * qualquer jeito (quem barra botao inventado e o guia completo + o prompt).
 */
function isDataName(ref: string, path: string, value: string): boolean {
  return (
    !ref.startsWith('help:') &&
    !isCalculationSyntax(ref, path) &&
    !ROLE_PATH.test(path) &&
    !DATA_WORDING_PATH.test(path) &&
    !isUiVocabulary(value) &&
    isEntityCandidate(path, value)
  );
}

/** Formula and variable aliases are model-chosen syntax, not restaurant names. */
function isCalculationSyntax(ref: string, path: string): boolean {
  return (
    ref.startsWith('calc:') &&
    /^(?:\/formula|\/claim(?:\/.*)?|\/(?:relacao|operacao|tipo)|\/medida\/(?:kind|unit)|\/operandos\/\d+\/(?:papel|kind|unit)|\/(?:operandos|literais)\/\d+\/nome)$/.test(
      path,
    )
  );
}

function isEntityCandidate(path: string, value: string): boolean {
  const normalized = value.trim();
  return (
    normalized.length >= 3 &&
    /\p{L}/u.test(normalized) &&
    !/(?:^|\/)ref$/i.test(path) &&
    !SERVER_WORDING_PATH.test(path) &&
    !/(?:^|\/)(?:id|tenantId|branchId|productId|orderId)$/i.test(path) &&
    !INLINE_REF_PATTERN.test(normalized)
  );
}

function containsExactText(text: string, candidate: string): boolean {
  if (!candidate.trim()) return false;
  const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`,
    'iu',
  ).test(text);
}

function parseStructuredAnswer(raw: string): StructuredChatAnswer | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  // Respostas gravadas antes de existir `followUps` ou `charts` (e o teste ao
  // vivo antigo) trazem menos chaves: valem, sem perguntas nem graficos.
  const keys = [
    'claims',
    'uncertaintyReasons',
    ...(Object.hasOwn(value, 'followUps') ? ['followUps'] : []),
    ...(Object.hasOwn(value, 'charts') ? ['charts'] : []),
    ...(Object.hasOwn(value, 'places') ? ['places'] : []),
  ];
  if (
    !hasExactKeys(value, keys) ||
    !Array.isArray(value.claims) ||
    value.claims.length > CHAT_CLAIM_LIMIT ||
    !Array.isArray(value.uncertaintyReasons) ||
    value.uncertaintyReasons.length > CHAT_UNCERTAINTY_REASON_CODES.length
  ) {
    return null;
  }
  const uncertaintyReasons = unique(value.uncertaintyReasons);
  if (
    uncertaintyReasons.length !== value.uncertaintyReasons.length ||
    uncertaintyReasons.some(
      (reason) =>
        typeof reason !== 'string' ||
        !CHAT_UNCERTAINTY_REASON_CODES.includes(
          reason as ChatUncertaintyReasonCode,
        ),
    )
  ) {
    return null;
  }

  const claims: StructuredChatClaim[] = [];
  for (const item of value.claims) {
    const claim = parseClaim(item);
    if (!claim) return null;
    claims.push(claim);
  }
  const charts = parseChartRequests(value.charts);
  if (!charts) return null;
  const places = parsePlaceRequests(value.places);
  if (!places) return null;
  return {
    claims,
    uncertaintyReasons: uncertaintyReasons as ChatUncertaintyReasonCode[],
    followUps: parseFollowUps(value.followUps),
    charts,
    places,
  };
}

/**
 * Pedido de grafico: so ref, tipo e titulo. Formato errado invalida a
 * resposta como qualquer outro campo do contrato; pedido alem do limite e
 * ignorado. "auto" (ou null, do formato antigo) deixa o tipo com o servidor;
 * titulo vazio (ou null) usa o titulo do dado.
 */
function parseChartRequests(value: unknown): ChatChartRequest[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const requests: ChatChartRequest[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !hasExactKeys(item, ['ref', 'kind', 'title']) ||
      typeof item.ref !== 'string' ||
      !item.ref.trim() ||
      (item.kind !== null &&
        item.kind !== 'auto' &&
        item.kind !== 'bar' &&
        item.kind !== 'line') ||
      (item.title !== null && typeof item.title !== 'string')
    ) {
      return null;
    }
    if (requests.length < CHAT_CHART_LIMIT) {
      requests.push({
        ref: item.ref.trim(),
        kind: item.kind === 'bar' || item.kind === 'line' ? item.kind : null,
        title:
          typeof item.title === 'string' && item.title.trim()
            ? item.title
            : null,
      });
    }
  }
  return requests;
}

function parseFollowUps(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const followUps: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.replace(/\s+/g, ' ').trim();
    if (
      !text ||
      text.length > FOLLOW_UP_CHARS ||
      INLINE_REF_PATTERN.test(text) ||
      followUps.includes(text)
    ) {
      continue;
    }
    followUps.push(text);
    if (followUps.length >= CHAT_FOLLOW_UP_LIMIT) break;
  }
  return followUps;
}

function parseClaim(value: unknown): StructuredChatClaim | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'kind',
      'text',
      'refs',
      'figures',
      'entities',
      'proposedFigures',
    ]) ||
    (value.kind !== 'fact' && value.kind !== 'suggestion') ||
    typeof value.text !== 'string' ||
    !value.text.trim() ||
    value.text.length > 4_000 ||
    !arrayOfStrings(value.refs) ||
    value.refs.length > 12 ||
    !Array.isArray(value.figures) ||
    value.figures.length > 20 ||
    !Array.isArray(value.entities) ||
    value.entities.length > 20 ||
    !arrayOfStrings(value.proposedFigures) ||
    value.proposedFigures.length > 10 ||
    value.proposedFigures.some((display) => !display.trim())
  ) {
    return null;
  }
  const figures = value.figures.map(parseFigure);
  const entities = value.entities.map(parseEntity);
  if (figures.some((item) => !item) || entities.some((item) => !item)) {
    return null;
  }
  return {
    kind: value.kind,
    text: value.text,
    refs: value.refs,
    figures: figures as ChatClaimFigure[],
    entities: entities as ChatClaimEntity[],
    proposedFigures: value.proposedFigures,
  };
}

function parseFigure(value: unknown): ChatClaimFigure | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['ref', 'path', 'value', 'display', 'kind', 'unit']) ||
    typeof value.ref !== 'string' ||
    typeof value.path !== 'string' ||
    typeof value.value !== 'number' ||
    !Number.isFinite(value.value) ||
    typeof value.display !== 'string' ||
    !value.display ||
    !['count', 'number', 'currency_minor', 'percent', 'duration'].includes(
      String(value.kind),
    ) ||
    (value.unit !== null && typeof value.unit !== 'string')
  ) {
    return null;
  }
  return value as unknown as ChatClaimFigure;
}

function parseEntity(value: unknown): ChatClaimEntity | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['ref', 'path', 'label']) ||
    typeof value.ref !== 'string' ||
    typeof value.path !== 'string' ||
    typeof value.label !== 'string' ||
    !value.ref ||
    !value.label
  ) {
    return null;
  }
  return value as unknown as ChatClaimEntity;
}

function withoutSuggestionLabel(text: string): string {
  return text.replace(/^\s*sugest[aã]o\s*[:\-–—]\s*/iu, '').trim() || text;
}

function renderUncertainty(reasons: readonly ChatUncertaintyReasonCode[]) {
  return reasons.map((reason) => UNCERTAINTY_TEXT[reason]).join(' ');
}

/**
 * A incerteza que o modelo marcou so sai quando se aplica ao que a resposta
 * usou:
 * - resposta tirada so do guia das telas (refs `help:`) nao tem linha de
 *   incerteza: o guia e o mapa da interface, nao uma fonte com lacuna;
 * - codigo que fala de fonte de dados (periodo, dado incompleto, custo,
 *   previsao) exige ao menos uma claim apoiada em dado;
 * - "dados incompletos" exige que uma fonte desta pergunta tenha avisado
 *   (corte, erro ou falta), e nao a impressao do modelo.
 */
function applicableUncertainty(
  reasons: readonly ChatUncertaintyReasonCode[],
  supported: readonly StructuredChatClaim[],
  options: ChatValidationOptions,
): ChatUncertaintyReasonCode[] {
  const refs = supported.flatMap((claim) => claim.refs);
  const dataRefs = refs.filter((ref) => !ref.startsWith('help:'));
  if (refs.length > 0 && dataRefs.length === 0)
    return reasons.filter((reason) => reason === 'PROVIDER_LIMITATION');
  return reasons.filter((reason) => {
    if (DATA_UNCERTAINTY_CODES.has(reason) && dataRefs.length === 0) {
      return false;
    }
    if (reason === 'DATA_INCOMPLETE' && !options.dataIncomplete) return false;
    return true;
  });
}

function invalidStructuredAnswer(): ValidatedChatClaims {
  return {
    answer: CHAT_NO_EVIDENCE_ANSWER,
    claims: [],
    refused: 1,
    uncertainty: UNCERTAINTY_TEXT.PROVIDER_LIMITATION,
    followUps: [],
    charts: [],
    places: [],
  };
}

function escapeJsonPointer(value: string) {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

function normalizeDisplay(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function sameStrings(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
) {
  return sameStrings(Object.keys(value).sort(), [...expected].sort());
}

function arrayOfStrings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
