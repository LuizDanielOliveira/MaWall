import { assertCents } from '@restaurant-os/money-core';
import type { AiToolDefinition } from '../providers/ai-provider.port';

const MAX_TERMS = 32;
const MAX_EXPRESSION_CHARS = 512;
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

type Fraction = Readonly<{ n: bigint; d: bigint }>;
type Operand = Readonly<{
  nome: string;
  ref: string;
  path: string;
  valor: number;
}>;
export type ChatCalculation = Readonly<{
  ref: string;
  resultado: number | string;
  formula: string;
  operandos: readonly Operand[];
  literais: readonly Readonly<{ nome: string; valor: number }>[];
  simulacao: boolean;
  anexo?: true;
}>;
export type ChatCalculationError = Readonly<{ erro: string; mensagem: string }>;

export const CALCULATE_TOOL: AiToolDefinition = {
  name: 'calculate',
  description:
    'Calcula localmente com aritmética exata. Use nomes na expressão, sem números soltos: cada valor vem de uma ref/path desta pergunta ou de literais declarados. Preserve centavos como centavos. Literais tornam o resultado uma simulação, citável apenas em sugestão. Frações não decimais ficam exatas como texto, sem arredondamento escondido.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      expressao: { type: 'string' },
      operandos: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            nome: { type: 'string' },
            ref: { type: 'string' },
            path: { type: 'string' },
          },
          required: ['nome', 'ref', 'path'],
          additionalProperties: false,
        },
      },
      literais: {
        type: 'array',
        items: {
          type: 'object',
          properties: { nome: { type: 'string' }, valor: { type: 'number' } },
          required: ['nome', 'valor'],
          additionalProperties: false,
        },
      },
    },
    required: ['expressao', 'operandos', 'literais'],
    additionalProperties: false,
  },
};

/** Pure and request-local: only evidence supplied by this question is reachable. */
export function calculateChat(
  input: unknown,
  evidence: ReadonlyMap<string, unknown>,
  counter: { next: number },
): ChatCalculation | ChatCalculationError {
  try {
    if (
      !record(input) ||
      !exactKeys(input, ['expressao', 'operandos', 'literais']) ||
      typeof input.expressao !== 'string' ||
      input.expressao.length > MAX_EXPRESSION_CHARS ||
      !Array.isArray(input.operandos) ||
      !Array.isArray(input.literais) ||
      input.operandos.length + input.literais.length > MAX_TERMS
    )
      throw new Error('INVALID_INPUT');
    const variables = new Map<string, Fraction>();
    const operandos: Operand[] = [];
    const literais: { nome: string; valor: number }[] = [];
    let simulacao = input.literais.length > 0;
    let anexo = false;
    for (const raw of input.operandos as unknown[]) {
      if (
        !record(raw) ||
        !exactKeys(raw, ['nome', 'ref', 'path']) ||
        typeof raw.ref !== 'string' ||
        typeof raw.path !== 'string' ||
        !evidence.has(raw.ref)
      )
        throw new Error('UNKNOWN_EVIDENCE');
      const source = evidence.get(raw.ref);
      if (raw.ref.startsWith('doc:')) {
        anexo = true;
        if (
          !record(source) ||
          source.legivel !== true ||
          (Array.isArray(source.naoLidos) &&
            source.naoLidos.some(
              (path: unknown) =>
                typeof path === 'string' &&
                (path === '/' ||
                  raw.path === path ||
                  (raw.path as string).startsWith(`${path}/`)),
            ))
        ) {
          throw new Error('UNREAD_ATTACHMENT_FIELD');
        }
      }
      if (
        raw.ref.startsWith('calc:') &&
        record(source) &&
        source.anexo === true
      )
        anexo = true;
      const value = readNumericPointer(source, raw.path);
      addVariable(variables, raw.nome, value);
      operandos.push({
        nome: raw.nome as string,
        ref: raw.ref,
        path: raw.path,
        valor: value,
      });
      if (
        raw.ref.startsWith('calc:') &&
        record(source) &&
        source.simulacao === true
      )
        simulacao = true;
    }
    for (const raw of input.literais as unknown[]) {
      if (
        !record(raw) ||
        !exactKeys(raw, ['nome', 'valor']) ||
        typeof raw.valor !== 'number'
      ) {
        throw new Error('INVALID_LITERAL');
      }
      addVariable(variables, raw.nome, raw.valor);
      literais.push({ nome: raw.nome as string, valor: raw.valor });
    }
    const formula = input.expressao
      .trim()
      .replace(/−/g, '-')
      .replace(/×/g, '*')
      .replace(/÷/g, '/');
    const result = evaluate(formula, variables);
    const resultado = renderExact(result);
    counter.next += 1;
    return {
      ref: `calc:${counter.next}`,
      resultado,
      formula,
      operandos,
      literais,
      simulacao,
      ...(anexo ? { anexo: true as const } : {}),
    };
  } catch (error) {
    return {
      erro: error instanceof Error ? error.message : 'INVALID_CALCULATION',
      mensagem:
        'Não calculei: confira a expressão, as referências e os caminhos dos valores desta pergunta.',
    };
  }
}

function readNumericPointer(root: unknown, path: string): number {
  if (path.length > 512 || (path !== '' && !path.startsWith('/')))
    throw new Error('INVALID_PATH');
  let current = root;
  const segments = path === '' ? [] : path.slice(1).split('/');
  if (segments.length > 16) throw new Error('INVALID_PATH');
  for (const part of segments) {
    if (/~(?![01])/u.test(part)) throw new Error('INVALID_PATH');
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (
      FORBIDDEN_KEYS.has(key) ||
      current === null ||
      typeof current !== 'object' ||
      !Object.hasOwn(current, key) ||
      (Array.isArray(current) && !/^(?:0|[1-9]\d*)$/.test(key))
    ) {
      throw new Error('INVALID_PATH');
    }
    // Plain JSON evidence only; invoking a getter is never part of arithmetic.
    const descriptor = Object.getOwnPropertyDescriptor(current, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value'))
      throw new Error('INVALID_PATH');
    current = descriptor.value as unknown;
  }
  if (typeof current !== 'number' || !Number.isFinite(current))
    throw new Error('NON_NUMERIC_EVIDENCE');
  return current;
}

function addVariable(
  variables: Map<string, Fraction>,
  name: unknown,
  value: number,
) {
  if (
    typeof name !== 'string' ||
    !IDENTIFIER.test(name) ||
    FORBIDDEN_KEYS.has(name) ||
    variables.has(name)
  ) {
    throw new Error('INVALID_NAME');
  }
  variables.set(name, decimal(value));
}

function decimal(value: number): Fraction {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)
    throw new Error('OUT_OF_RANGE');
  if (Number.isInteger(value)) assertCents(value, { allowNegative: true });
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(value));
  if (!match) throw new Error('INVALID_NUMBER');
  const exponent = Number(match[4] ?? 0) - (match[3]?.length ?? 0);
  if (Math.abs(exponent) > 32) throw new Error('OUT_OF_RANGE');
  const n = BigInt(`${match[1]}${match[2]}${match[3] ?? ''}`);
  return fraction(
    exponent >= 0 ? n * 10n ** BigInt(exponent) : n,
    exponent < 0 ? 10n ** BigInt(-exponent) : 1n,
  );
}

function fraction(n: bigint, d: bigint): Fraction {
  if (d === 0n) throw new Error('DIVISION_BY_ZERO');
  if (n.toString().length > 256 || d.toString().length > 256)
    throw new Error('OUT_OF_RANGE');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  let a = n < 0n ? -n : n;
  let b = d;
  while (b) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return { n: n / a, d: d / a };
}

function evaluate(
  expression: string,
  variables: ReadonlyMap<string, Fraction>,
): Fraction {
  const tokens = expression.match(/[A-Za-z][A-Za-z0-9_]*|[+*/()-]|\S/g) ?? [];
  if (tokens.length > 128) throw new Error('EXPRESSION_TOO_COMPLEX');
  let position = 0;
  const primary = (depth: number): Fraction => {
    if (depth > 32) throw new Error('EXPRESSION_TOO_COMPLEX');
    const token = tokens[position++];
    if (token === '+' || token === '-') {
      const result = primary(depth + 1);
      return { n: token === '-' ? -result.n : result.n, d: result.d };
    }
    if (token === '(') {
      const result = sum(depth + 1);
      if (tokens[position++] !== ')') throw new Error('INVALID_EXPRESSION');
      return result;
    }
    const value = variables.get(token);
    if (!value) throw new Error('UNKNOWN_VARIABLE');
    return value;
  };
  const product = (depth: number): Fraction => {
    let left = primary(depth);
    while (tokens[position] === '*' || tokens[position] === '/') {
      const operator = tokens[position++];
      const right = primary(depth);
      left =
        operator === '*'
          ? fraction(left.n * right.n, left.d * right.d)
          : fraction(left.n * right.d, left.d * right.n);
    }
    return left;
  };
  const sum = (depth: number): Fraction => {
    let left = product(depth);
    while (tokens[position] === '+' || tokens[position] === '-') {
      const operator = tokens[position++];
      const right = product(depth);
      left = fraction(
        left.n * right.d + (operator === '+' ? right.n : -right.n) * left.d,
        left.d * right.d,
      );
    }
    return left;
  };
  const result = sum(0);
  if (position !== tokens.length) throw new Error('INVALID_EXPRESSION');
  return result;
}

function renderExact(value: Fraction): number | string {
  if (value.d === 1n)
    return assertCents(Number(value.n), { allowNegative: true });
  // Decimal output is admitted only if round-tripping preserves the rational.
  // Repeating fractions remain exact text instead of silently rounding cents.
  const numeric = Number(value.n) / Number(value.d);
  try {
    const roundTrip = decimal(numeric);
    if (roundTrip.n === value.n && roundTrip.d === value.d) return numeric;
  } catch {
    /* An exact fraction string does not lose precision. */
  }
  return `${value.n}/${value.d}`;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
