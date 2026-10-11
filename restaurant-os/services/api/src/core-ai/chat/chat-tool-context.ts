/**
 * O QUE UMA FERRAMENTA DEVOLVE, DO TAMANHO QUE CABE NO CONTEXTO DO MODELO.
 *
 * Ate 11/10/2026 toda lista saia cortada em 20 itens, mesmo quando o JSON
 * inteiro estava muito abaixo do orcamento: o laco de encolhimento comecava na
 * largura 20. Um cardapio de 60 pratos chegava ao modelo com 20, e a Sinapse
 * respondia sobre "o cardapio" sem saber que via um terco dele.
 *
 * Agora nada e cortado enquanto cabe. Quando passa do orcamento, encolhe
 * primeiro a lista que mais ocupa (e so ela), mantendo os PRIMEIROS itens: as
 * ferramentas ja entregam as listas na ordem que importa (mais vendidos,
 * mais urgentes) e, mais importante, os JSON Pointers das claims apontam para
 * a saida completa da ferramenta. Reordenar faria `/products/3` do modelo ser
 * outro prato na evidencia; cortar o fim mantem cada indice no mesmo item.
 *
 * O corte e dito com todas as letras em `truncado` (lista, quantos foram
 * mostrados, de quantos), para o modelo nao tratar o pedaco como o todo.
 */

export const MAX_PROVIDER_TOOL_OUTPUT_CHARS = 24_000;

/** Lista nunca encolhe abaixo disso; abaixo vira o corte de emergencia. */
const MIN_LIST_ITEMS = 2;
const MAX_STRING_CHARS = 1_000;
const MAX_DEPTH = 6;
const MAX_ATTEMPTS = 64;

export const TRUNCATION_REASON =
  'O resultado passou do tamanho que cabe nesta leitura; as listas abaixo mostram só os primeiros itens, na ordem da ferramenta.';

type ListCut = { mostrados: number; total: number };

type ListShape = {
  /** Caminho com `*` no lugar dos indices: `/products/*\/receita`. */
  shape: string;
  /** Maior lista mantida com esse formato. */
  kept: number;
  /** Caracteres serializados de todas as listas desse formato. */
  chars: number;
  /** Os mesmos caracteres sem os das listas aninhadas dentro delas. */
  own: number;
};

/**
 * Limita profundidade, texto e, so quando preciso, o tamanho das listas.
 * Saida que nao cabe nem com todas as listas no minimo cai no corte uniforme
 * antigo (que tambem limita chaves de objeto) e, por fim, num aviso.
 */
export function boundChatToolContext(value: unknown): unknown {
  const keep = new Map<string, number>();
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const cuts = new Map<string, ListCut>();
    const bounded = boundValue(value, '', 0, keep, cuts);
    const reported = withTruncationReport(bounded, cuts);
    const size = JSON.stringify(reported)?.length ?? 0;
    if (size <= MAX_PROVIDER_TOOL_OUTPUT_CHARS) return reported;

    const target = largestShrinkableList(bounded);
    if (!target) break;
    const overshoot = size - MAX_PROVIDER_TOOL_OUTPUT_CHARS;
    // Proporcional ao excesso, com folga de 5%: uma lista dominante encolhe
    // em uma ou duas voltas, e nunca menos de um item por volta.
    const proportional = Math.floor(
      target.kept * Math.max(0, 1 - overshoot / target.chars) * 0.95,
    );
    keep.set(
      target.shape,
      Math.max(MIN_LIST_ITEMS, Math.min(target.kept - 1, proportional)),
    );
  }
  return emergencyBound(value);
}

function boundValue(
  value: unknown,
  shape: string,
  depth: number,
  keep: ReadonlyMap<string, number>,
  cuts: Map<string, ListCut>,
): unknown {
  if (depth >= MAX_DEPTH) return '[depth-limited]';
  if (typeof value === 'string') return value.slice(0, MAX_STRING_CHARS);
  if (Array.isArray(value)) {
    const itemShape = `${shape}/*`;
    const limit = keep.get(shape);
    const kept = limit === undefined ? value : value.slice(0, limit);
    if (kept.length < value.length) {
      const previous = cuts.get(shape);
      cuts.set(shape, {
        mostrados: Math.max(previous?.mostrados ?? 0, kept.length),
        total: Math.max(previous?.total ?? 0, value.length),
      });
    }
    return kept.map((item) =>
      boundValue(item, itemShape, depth + 1, keep, cuts),
    );
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        boundValue(item, `${shape}/${key}`, depth + 1, keep, cuts),
      ]),
    );
  }
  return value;
}

/**
 * A lista (pelo formato) que mais ocupa por conta PROPRIA e ainda pode
 * encolher. Uma lista de pratos contem as fichas de cada um; medir pelo total
 * cortaria sempre os pratos e deixaria as fichas inteiras. Medindo so o que e
 * dela, encolhe primeiro a ficha de cada prato e a lista de pratos fica.
 */
function largestShrinkableList(bounded: unknown): ListShape | null {
  const shapes = new Map<string, ListShape>();
  const walk = (item: unknown, shape: string) => {
    if (Array.isArray(item)) {
      const current = shapes.get(shape) ?? { shape, kept: 0, chars: 0, own: 0 };
      current.kept = Math.max(current.kept, item.length);
      current.chars += JSON.stringify(item)?.length ?? 0;
      shapes.set(shape, current);
      for (const child of item) walk(child, `${shape}/*`);
      return;
    }
    if (item && typeof item === 'object') {
      for (const [key, child] of Object.entries(item)) {
        walk(child, `${shape}/${key}`);
      }
    }
  };
  walk(bounded, '');
  const entries = [...shapes.values()];
  for (const entry of entries) {
    // A lista "mae" de outra e a mais longa que e prefixo dela.
    const children = entries.filter(
      (other) =>
        other.shape.startsWith(`${entry.shape}/`) &&
        !entries.some(
          (middle) =>
            middle !== entry &&
            middle.shape.startsWith(`${entry.shape}/`) &&
            other.shape.startsWith(`${middle.shape}/`),
        ),
    );
    entry.own =
      entry.chars - children.reduce((total, child) => total + child.chars, 0);
  }
  return (
    entries
      .filter((entry) => entry.kept > MIN_LIST_ITEMS)
      .sort((a, b) => b.own - a.own || a.shape.localeCompare(b.shape))[0] ??
    null
  );
}

/**
 * O aviso do corte mora na raiz, ao lado do dado. Raiz que e lista (nenhuma
 * ferramenta devolve assim) sai so cortada: embrulhar mudaria os caminhos.
 */
function withTruncationReport(
  bounded: unknown,
  cuts: ReadonlyMap<string, ListCut>,
): unknown {
  if (cuts.size === 0) return bounded;
  if (!bounded || typeof bounded !== 'object' || Array.isArray(bounded)) {
    return bounded;
  }
  return {
    ...(bounded as Record<string, unknown>),
    truncado: {
      motivo: TRUNCATION_REASON,
      listas: [...cuts.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([shape, cut]) => ({
          lista: shape || '/',
          mostrados: cut.mostrados,
          total: cut.total,
        })),
    },
  };
}

/** Ultimo recurso: o corte uniforme antigo, que tambem limita chaves. */
function emergencyBound(value: unknown): unknown {
  for (const width of [10, 5, 2]) {
    const bounded = uniformBound(value, width, 0);
    const reported =
      bounded && typeof bounded === 'object' && !Array.isArray(bounded)
        ? {
            ...(bounded as Record<string, unknown>),
            truncado: { motivo: TRUNCATION_REASON, listas: [] },
          }
        : bounded;
    if (
      (JSON.stringify(reported)?.length ?? 0) <= MAX_PROVIDER_TOOL_OUTPUT_CHARS
    ) {
      return reported;
    }
  }
  return { truncated: true, reason: 'context_budget_exceeded' };
}

function uniformBound(value: unknown, width: number, depth: number): unknown {
  if (depth >= MAX_DEPTH) return '[depth-limited]';
  if (typeof value === 'string') return value.slice(0, MAX_STRING_CHARS);
  if (Array.isArray(value)) {
    return value
      .slice(0, width)
      .map((item) => uniformBound(item, width, depth + 1));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, width)
        .map(([key, item]) => [key, uniformBound(item, width, depth + 1)]),
    );
  }
  return value;
}

/** A saida passou pelo corte? Serve para a incerteza "dados incompletos". */
export function wasTruncated(bounded: unknown): boolean {
  return Boolean(
    bounded &&
    typeof bounded === 'object' &&
    !Array.isArray(bounded) &&
    ('truncado' in bounded || 'truncated' in bounded),
  );
}

/**
 * A propria ferramenta avisou que o dado veio incompleto: falhou (`error`),
 * cortou a leitura no banco (`dadosIncompletos`) ou ja chegou cortada. So
 * com um aviso destes a resposta pode dizer "dados incompletos"; a observacao
 * do guia das telas nao e aviso de dado faltando.
 */
export function reportsIncompleteData(output: unknown): boolean {
  if (!output || typeof output !== 'object' || Array.isArray(output)) {
    return false;
  }
  const record = output as Record<string, unknown>;
  return (
    wasTruncated(record) ||
    (typeof record.error === 'string' && record.error.length > 0) ||
    (typeof record.dadosIncompletos === 'string' &&
      record.dadosIncompletos.length > 0)
  );
}
