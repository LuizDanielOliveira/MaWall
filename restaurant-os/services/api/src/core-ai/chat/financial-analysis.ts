import type { AiToolDefinition } from '../providers/ai-provider.port';
import { isDeepStrictEqual } from 'node:util';
import { calculateChat } from './chat-calculate';
import type { ChatClaimFigure, StructuredChatClaim } from './chat-claims';

type Pointer = Readonly<{ ref: string; path: string }>;
type Measure = Readonly<{ kind: 'currency_minor' | 'percent'; unit: string }>;
type FinancialOperand = Pointer &
  Measure &
  Readonly<{ papel: string; valor: number }>;
export type FinancialAnalysis = Readonly<{
  ref: string;
  tipo: 'financial_analysis_v1';
  operacao: 'comparar' | 'contribuicao';
  operandos: readonly FinancialOperand[];
  resultado: number;
  medida: Measure;
  relacao: 'maior' | 'menor' | 'igual' | 'nao_aplicavel';
  simulacao: boolean;
  anexo?: true;
  claim: StructuredChatClaim;
}>;

export const FINANCIAL_ANALYSIS_TOOL: AiToolDefinition = {
  name: 'analyze_financial',
  strict: true,
  description:
    'Compara valores financeiros e calcula contribuição parcial com aritmética exata. Use comparar com esquerda/direita; contribuicao com receita e um ou mais custo_variavel. Cada operando referencia ref/path desta pergunta. Unidade deriva dos dados (Cents/Pct), não de uma escolha do modelo. A contribuição usa somente os custos informados e nunca comprova lucro. Copie a claim retornada para a resposta: sua relação e interpretação são geradas pelo servidor.',
  parameters: {
    type: 'object',
    properties: {
      operacao: { type: 'string', enum: ['comparar', 'contribuicao'] },
      operandos: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            papel: {
              type: 'string',
              enum: ['esquerda', 'direita', 'receita', 'custo_variavel'],
            },
            ref: { type: 'string' },
            path: { type: 'string' },
          },
          required: ['papel', 'ref', 'path'],
          additionalProperties: false,
        },
      },
    },
    required: ['operacao', 'operandos'],
    additionalProperties: false,
  },
};

/** Only plain request-local evidence is reachable; pointer reads never invoke getters. */
function read(root: unknown, path: string): unknown {
  if (path.length > 512 || !path.startsWith('/')) return undefined;
  const parts = path.slice(1).split('/');
  if (parts.length > 16) return undefined;
  let current = root;
  for (const part of parts) {
    if (/~(?![01])/u.test(part)) return undefined;
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (
      ['__proto__', 'prototype', 'constructor'].includes(key) ||
      !current ||
      typeof current !== 'object'
    )
      return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(current, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return undefined;
    current = descriptor.value as unknown;
  }
  return current;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** No model-provided kind/unit can turn kilograms, percentages or dollars into BRL. */
export function financialMeasure(
  pointer: Pointer,
  evidence: ReadonlyMap<string, unknown>,
  depth = 0,
): Measure | null {
  if (depth > 4) return null;
  const source = evidence.get(pointer.ref);
  const field = pointer.path.split('/').at(-1) ?? '';
  if (/Cents$/i.test(field)) {
    const parent = pointer.path.slice(0, pointer.path.lastIndexOf('/'));
    const currency =
      (parent
        ? (read(source, `${parent}/currency`) ??
          read(source, `${parent}/moeda`))
        : undefined) ??
      read(source, '/currency') ??
      read(source, '/moeda') ??
      'BRL';
    return typeof currency === 'string' &&
      ['BRL', 'USD', 'EUR'].includes(currency)
      ? { kind: 'currency_minor', unit: currency }
      : null;
  }
  if (/(?:Pct|Percent)$/i.test(field)) return { kind: 'percent', unit: '%' };
  if (
    !pointer.ref.startsWith('calc:') ||
    !record(source) ||
    pointer.path !== '/resultado'
  )
    return null;
  if (source.tipo === 'financial_analysis_v1' && record(source.medida)) {
    // Difference of percentages is measured in percentage points, not percent.
    if (source.operacao === 'comparar' && source.medida.kind === 'percent')
      return null;
    const { kind, unit } = source.medida;
    if (
      kind === 'currency_minor' &&
      ['BRL', 'USD', 'EUR'].includes(String(unit))
    )
      return { kind, unit: String(unit) };
    if (kind === 'percent' && unit === '%') return { kind, unit };
    return null;
  }
  // A sum/difference of like measures preserves units. Products/divisions or
  // untyped literals are not inferred: the caller must use original measures.
  if (
    typeof source.formula !== 'string' ||
    !/^[A-Za-z_\d\s()+-]+$/.test(source.formula) ||
    !Array.isArray(source.operandos) ||
    !source.operandos.length ||
    !Array.isArray(source.literais) ||
    source.literais.length
  )
    return null;
  const measures = source.operandos.map((item: unknown) =>
    record(item) &&
    typeof item.ref === 'string' &&
    typeof item.path === 'string'
      ? financialMeasure(
          { ref: item.ref, path: item.path },
          evidence,
          depth + 1,
        )
      : null,
  );
  const first = measures[0];
  return first &&
    measures.every(
      (item) => item?.kind === first.kind && item.unit === first.unit,
    )
    ? first
    : null;
}

function display(value: number, measure: Measure) {
  if (measure.kind === 'percent') return `${String(value).replace('.', ',')}%`;
  const cents = BigInt(value);
  const absolute = cents < 0n ? -cents : cents;
  const symbol =
    measure.unit === 'BRL' ? 'R$' : measure.unit === 'USD' ? 'US$' : '€';
  const major = (absolute / 100n).toLocaleString(
    measure.unit === 'USD' ? 'en-US' : 'pt-BR',
  );
  return `${cents < 0n ? '-' : ''}${symbol} ${major}${measure.unit === 'USD' ? '.' : ','}${String(absolute % 100n).padStart(2, '0')}`;
}

function basis(
  pointer: Pointer,
  evidence: ReadonlyMap<string, unknown>,
): string | null {
  const source = evidence.get(pointer.ref);
  const parent = pointer.path.slice(0, pointer.path.lastIndexOf('/'));
  const declared =
    (parent
      ? (read(source, `${parent}/priceBasis`) ??
        read(source, `${parent}/basis`))
      : undefined) ??
    read(source, '/priceBasis') ??
    read(source, '/basis');
  if (typeof declared === 'string') return declared;
  const field = pointer.path.split('/').at(-1) ?? '';
  if (/^(?:unitPrice|unitCost|precoUnitario|custoUnitario)Cents$/i.test(field))
    return 'per-unit';
  if (
    /^(?:total|revenue|faturamentoLiquido|faturamentoBruto|netSales|grossSales)Cents$/i.test(
      field,
    )
  )
    return 'aggregate';
  return null;
}

export function analyzeFinancial(
  input: unknown,
  evidence: ReadonlyMap<string, unknown>,
  counter: { next: number },
): FinancialAnalysis | { erro: string; mensagem: string } {
  try {
    if (
      !record(input) ||
      Object.keys(input).length !== 2 ||
      !['comparar', 'contribuicao'].includes(String(input.operacao)) ||
      !Array.isArray(input.operandos) ||
      input.operandos.length < 2 ||
      input.operandos.length > 16
    )
      throw new Error('INVALID_FINANCIAL_INPUT');
    const rawOperands = input.operandos as unknown[];
    const operandos: FinancialOperand[] = [];
    const identities = new Set<string>();
    let simulacao = false;
    let anexo = false;
    for (const raw of rawOperands) {
      if (
        !record(raw) ||
        Object.keys(raw).length !== 3 ||
        typeof raw.ref !== 'string' ||
        typeof raw.path !== 'string' ||
        !['esquerda', 'direita', 'receita', 'custo_variavel'].includes(
          String(raw.papel),
        )
      )
        throw new Error('INVALID_FINANCIAL_OPERAND');
      const identity = `${raw.ref}\u0000${raw.path}`;
      if (input.operacao === 'contribuicao' && identities.has(identity))
        throw new Error('DUPLICATE_FINANCIAL_OPERAND');
      identities.add(identity);
      const value = calculateChat(
        {
          expressao: 'valor',
          operandos: [{ nome: 'valor', ref: raw.ref, path: raw.path }],
          literais: [],
        },
        evidence,
        { next: 0 },
      );
      if ('erro' in value) throw new Error(value.erro);
      const medida = financialMeasure(
        { ref: raw.ref, path: raw.path },
        evidence,
      );
      if (!medida) throw new Error('FINANCIAL_UNIT_UNKNOWN');
      if (
        typeof value.resultado !== 'number' ||
        (medida.kind === 'currency_minor' &&
          !Number.isSafeInteger(value.resultado))
      )
        throw new Error('INVALID_FINANCIAL_VALUE');
      operandos.push({
        papel: String(raw.papel),
        ref: raw.ref,
        path: raw.path,
        valor: value.resultado,
        ...medida,
      });
      simulacao ||= value.simulacao || /^(forecast|plan):/.test(raw.ref);
      anexo ||= value.anexo === true;
    }
    const medida: Measure = {
      kind: operandos[0].kind,
      unit: operandos[0].unit,
    };
    if (
      operandos.some(
        (item) => item.kind !== medida.kind || item.unit !== medida.unit,
      )
    )
      throw new Error('INCOMPARABLE_FINANCIAL_UNITS');
    const bases = operandos.map((item) => basis(item, evidence));
    if (
      bases.some((value) => value !== bases[0]) &&
      bases.some((value) => value !== null)
    )
      throw new Error('INCOMPARABLE_FINANCIAL_BASIS');
    const operacao = input.operacao as 'comparar' | 'contribuicao';
    const expectedRoles =
      operacao === 'comparar'
        ? ['esquerda', 'direita']
        : ['receita', 'custo_variavel'];
    if (
      operandos[0].papel !== expectedRoles[0] ||
      operandos.slice(1).some((item) => item.papel !== expectedRoles[1]) ||
      (operacao === 'comparar' && operandos.length !== 2)
    )
      throw new Error('INVALID_FINANCIAL_ROLES');
    if (operacao === 'contribuicao' && medida.kind !== 'currency_minor')
      throw new Error('CONTRIBUTION_REQUIRES_MONEY');
    if (
      operacao === 'contribuicao' &&
      operandos
        .slice(1)
        .some((item) => /(?:fix|lucro|profit|receita|revenue)/i.test(item.path))
    )
      throw new Error('NOT_A_VARIABLE_COST');
    const computed = calculateChat(
      {
        expressao: operandos.map((_, index) => `v${index}`).join(' - '),
        operandos: operandos.map((item, index) => ({
          nome: `v${index}`,
          ref: item.ref,
          path: item.path,
        })),
        literais: [],
      },
      evidence,
      { next: 0 },
    );
    if ('erro' in computed) throw new Error(computed.erro);
    if (typeof computed.resultado !== 'number')
      throw new Error('FINANCIAL_RESULT_NOT_REPRESENTABLE');
    const resultado = computed.resultado;
    const ref = `calc:${counter.next + 1}`;
    const relacao =
      operacao === 'contribuicao'
        ? 'nao_aplicavel'
        : operandos[0].valor > operandos[1].valor
          ? 'maior'
          : operandos[0].valor < operandos[1].valor
            ? 'menor'
            : 'igual';
    const differenceDisplay =
      medida.kind === 'percent'
        ? String(resultado).replace('.', ',')
        : display(resultado, medida);
    const differenceText =
      medida.kind === 'percent'
        ? `${differenceDisplay} pontos percentuais`
        : differenceDisplay;
    const text =
      operacao === 'comparar'
        ? `O primeiro valor, ${display(operandos[0].valor, medida)}, é ${relacao} ${relacao === 'igual' ? 'ao' : 'que o'} segundo, ${display(operandos[1].valor, medida)}. A diferença do primeiro para o segundo é ${differenceText}.`
        : `A contribuição parcial, considerando somente os custos variáveis informados, é ${display(resultado, medida)}. Esse valor não é lucro; faltam os demais custos e despesas.`;
    const figures: ChatClaimFigure[] = [];
    const add = (value: number, path: string) => {
      const rendered = display(value, medida);
      if (!figures.some((figure) => figure.display === rendered))
        figures.push({ ref, path, value, display: rendered, ...medida });
    };
    if (operacao === 'comparar') {
      add(operandos[0].valor, '/operandos/0/valor');
      add(operandos[1].valor, '/operandos/1/valor');
    }
    if (medida.kind === 'percent') {
      figures.push({
        ref,
        path: '/resultado',
        value: resultado,
        display: differenceDisplay,
        kind: 'number',
        unit: null,
      });
    } else add(resultado, '/resultado');
    const claim: StructuredChatClaim = {
      kind: simulacao ? 'suggestion' : 'fact',
      text,
      refs: [ref],
      figures,
      entities: [],
      proposedFigures: [],
    };
    counter.next++;
    return {
      ref,
      tipo: 'financial_analysis_v1',
      operacao,
      operandos,
      resultado,
      medida,
      relacao,
      simulacao,
      ...(anexo ? { anexo: true as const } : {}),
      claim,
    };
  } catch (error) {
    return {
      erro: error instanceof Error ? error.message : 'INVALID_FINANCIAL_INPUT',
      mensagem:
        'Não concluí a comparação financeira: confira fontes, unidades e custos disponíveis. Contribuição parcial não comprova lucro.',
    };
  }
}

export function isCanonicalFinancialClaim(
  claim: StructuredChatClaim,
  evidence: ReadonlyMap<string, unknown>,
): boolean {
  if (claim.refs.length !== 1 || !claim.refs[0].startsWith('calc:'))
    return false;
  const source = evidence.get(claim.refs[0]);
  if (
    !record(source) ||
    source.tipo !== 'financial_analysis_v1' ||
    !record(source.claim)
  )
    return false;
  // All visible semantics and bindings are server-rendered, including units,
  // operands, equality, direction and the distinction from profit.
  return isDeepStrictEqual(claim, source.claim);
}

function normalized(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function relation(
  text: string,
): ((left: number, right: number) => boolean) | null {
  const value = normalized(text);
  if (/\b(?:quase|dobro|metade|triplo|consome|consumir|absorve)\b/.test(value))
    return null;
  if (
    /\bnao (?:e )?(?:maior|superior|supera|ultrapassa|excede)|\b(?:menor ou igual|no maximo)\b/.test(
      value,
    )
  )
    return (a, b) => a <= b;
  if (
    /\bnao (?:e )?(?:menor|inferior)|\b(?:maior ou igual|pelo menos)\b/.test(
      value,
    )
  )
    return (a, b) => a >= b;
  if (/\b(?:nao (?:e )?igual|diferente)\b/.test(value))
    return (a, b) => a !== b;
  if (/\b(?:igual|equivale|equivalente)\b/.test(value))
    return (a, b) => a === b;
  if (/\b(?:maior|superior|supera|ultrapassa|excede|acima)\b/.test(value))
    return (a, b) => a > b;
  if (/\b(?:menor|inferior|abaixo)\b/.test(value)) return (a, b) => a < b;
  return null;
}

/** Bounded grammar, not a claim of general natural-language verification. */
export function financialSemanticsAreGrounded(
  claim: StructuredChatClaim,
  evidence: ReadonlyMap<string, unknown>,
): boolean {
  if (isCanonicalFinancialClaim(claim, evidence)) return true;
  const financial = claim.figures.some(
    (figure) =>
      figure.kind === 'currency_minor' ||
      figure.kind === 'percent' ||
      financialMeasure(figure, evidence),
  );
  if (!financial) return true;
  const wording = normalized(claim.text);
  // A literal grounded contribution/margin or arbitrary calculated difference
  // is not evidence of net profit. Negative disclosure remains useful.
  const profitProse = wording.replace(
    /\bnao (?:e|representa|comprova) lucro\b/g,
    '',
  );
  if (
    /\b(?:lucro|lucratividade|rentabilidade)\b/.test(profitProse) &&
    !claim.figures.some((figure) =>
      /(?:lucro|profit)(?:liquido|net)?Cents$/i.test(figure.path),
    )
  )
    return false;
  if (
    !/\b(?:maior|menor|superior|inferior|supera|ultrapassa|excede|acima|abaixo|igual|equivale|equivalente|diferente|dobro|metade|triplo|quase|consome|consumir|absorve|pelo menos|no maximo)\b/.test(
      wording,
    )
  )
    return true;
  const occurrences: { start: number; end: number; figure: ChatClaimFigure }[] =
    [];
  const text = claim.text.replace(/\s+/g, ' ');
  for (const figure of claim.figures) {
    const token = figure.display.replace(/\s+/g, ' ');
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const match of text.matchAll(
      new RegExp(`(?<![\\d.,])${escaped}(?!\\d|[.,]\\d)`, 'gu'),
    )) {
      occurrences.push({
        start: match.index,
        end: match.index + match[0].length,
        figure,
      });
    }
  }
  occurrences.sort((a, b) => a.start - b.start);
  // The finance read model already supplies a current/prior pair and absolute
  // percentage change. Bind the directional prose to that pair, not to the
  // unrelated currency and percentage tokens adjacent in the sentence.
  const relative = occurrences.find(
    (item) =>
      item.figure.kind === 'percent' &&
      /\/comparacao\/[^/]+\/variacaoAbsPct$/.test(item.figure.path),
  );
  if (relative && claim.figures.length <= 2) {
    const parent = relative.figure.path.slice(
      0,
      relative.figure.path.lastIndexOf('/'),
    );
    const pair = read(evidence.get(relative.figure.ref), parent);
    const compare = relation(text.slice(relative.end));
    if (
      record(pair) &&
      compare &&
      typeof pair.atualCents === 'number' &&
      typeof pair.anteriorCents === 'number' &&
      pair.anteriorCents > 0
    ) {
      const expected =
        Math.round(
          ((pair.atualCents - pair.anteriorCents) / pair.anteriorCents) * 1000,
        ) / 10;
      const otherFiguresMatch = claim.figures.every(
        (item) =>
          item === relative.figure ||
          (item.ref === relative.figure.ref &&
            item.kind === 'currency_minor' &&
            item.value === pair.atualCents),
      );
      if (otherFiguresMatch && Math.abs(expected) === relative.figure.value)
        return compare(pair.atualCents, pair.anteriorCents);
    }
    return false;
  }
  if (occurrences.length === 2) {
    const [left, right] = occurrences;
    const compare = relation(text.slice(left.end, right.start));
    if (!compare) return false;
    const a = financialMeasure(left.figure, evidence);
    const b = financialMeasure(right.figure, evidence);
    // A kind chosen by the model is not proof of a source's dimension.
    if (!a || !b || a.kind !== b.kind || a.unit !== b.unit) return false;
    if (
      (a && (a.kind !== left.figure.kind || a.unit !== left.figure.unit)) ||
      (b && (b.kind !== right.figure.kind || b.unit !== right.figure.unit))
    )
      return false;
    const leftBasis = basis(left.figure, evidence);
    const rightBasis = basis(right.figure, evidence);
    if (leftBasis !== rightBasis && (leftBasis !== null || rightBasis !== null))
      return false;
    return compare(left.figure.value, right.figure.value);
  }
  // Preserve a verified difference with grounded identities: e.g. product A's
  // margin exceeds B's by20 percentage points. Identity order binds operands.
  if (claim.figures.length === 1 && occurrences.length === 1) {
    const figure = claim.figures[0];
    const calculation = evidence.get(figure.ref);
    if (
      !figure.ref.startsWith('calc:') ||
      figure.path !== '/resultado' ||
      !record(calculation) ||
      typeof calculation.formula !== 'string' ||
      !/^\s*[A-Za-z]\w*\s*-\s*[A-Za-z]\w*\s*$/.test(calculation.formula) ||
      !Array.isArray(calculation.operandos) ||
      calculation.operandos.length !== 2
    )
      return false;
    const operands = calculation.operandos as unknown[];
    const positions: number[] = [];
    const values: number[] = [];
    for (const item of operands) {
      if (
        !record(item) ||
        typeof item.ref !== 'string' ||
        typeof item.path !== 'string' ||
        typeof item.valor !== 'number'
      )
        return false;
      const parent = item.path.slice(0, item.path.lastIndexOf('/'));
      const entity = claim.entities.find(
        (entry) =>
          entry.ref === item.ref &&
          entry.path.slice(0, entry.path.lastIndexOf('/')) === parent,
      );
      if (!entity) return false;
      positions.push(claim.text.indexOf(entity.label));
      values.push(item.valor);
    }
    if (
      positions[0] < 0 ||
      positions[1] <= positions[0] ||
      !financialMeasure(figure, evidence)
    )
      return false;
    const compare = relation(claim.text);
    return compare !== null && compare(values[0], values[1]);
  }
  // Ask analyze_financial for a server-rendered relation rather than guessing
  // the meaning of a multi-operand, approximate or unbound financial sentence.
  return false;
}
