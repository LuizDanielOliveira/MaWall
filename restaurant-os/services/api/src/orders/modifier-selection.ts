import {
  checkedScaleCentsByBps,
  MAX_PUBLIC_ORDER_CENTS,
} from '@restaurant-os/money-core';
import {
  builderConfiguration,
  validBuilderMultiplier,
} from './builder-pricing';

/**
 * COMPLEMENTOS: o que vale e quanto custa.
 *
 * Núcleo PURO. Recebe os grupos do produto e o que o cliente escolheu, devolve
 * o erro ou o preço. Sem Prisma, sem Nest, sem I/O — dá para fixar cada regra
 * com uma chamada de função, e é por isso que ele existe separado.
 *
 * POR QUE ISTO PRECISOU NASCER. O `DirectOrderService` recusava em bloco todo
 * produto com grupo obrigatório ("exige complementos, use o compositor completo
 * do pedido"). Como o cardápio público só consegue criar pedido por esse
 * caminho, o `PublicMenuService` passou a ESCONDER esses produtos do link — um
 * restaurante que vende hambúrguer com ponto da carne simplesmente não tinha
 * hambúrguer no cardápio online, e ninguém no admin via por quê.
 *
 * Recusar era mais barato que validar. Validar é o que torna o produto
 * vendável.
 *
 * A REGRA DE OURO: o preço sai DAQUI, das linhas do banco, nunca do corpo da
 * requisição. O cliente manda ids; o servidor decide quanto custa.
 */

export type ModifierOptionRow = {
  id: string;
  modifierGroupId: string;
  name: string;
  priceCents: number;
  priceMultiplierBps?: number;
  isActive: boolean;
};

/**
 * COMO O GRUPO COBRA (Loja App v5, D6).
 *
 * `ADDITIVE` e o de sempre: cada escolha soma o proprio preco vezes a
 * quantidade. `MAX_OF_SELECTED` e a pizza meia a meia: dois sabores custam o
 * preco do MAIS CARO, uma vez — o modelo que toda pizzaria pratica e que um
 * grupo aditivo nao consegue expressar (somaria os dois sabores).
 *
 * String com CHECK no banco, nao enum do Prisma: valor novo em enum derruba o
 * cliente N-1 no deploy em ondas. Linha sem a coluna (`undefined`) e ADDITIVE.
 */
export const MODIFIER_PRICING_MODES = ['ADDITIVE', 'MAX_OF_SELECTED'] as const;
export type ModifierPricingMode = (typeof MODIFIER_PRICING_MODES)[number];

export type ModifierGroupRow = {
  id: string;
  name: string;
  minSelected: number;
  maxSelected: number;
  isRequired: boolean;
  isActive: boolean;
  /** Ausente = `ADDITIVE`. Ver `MODIFIER_PRICING_MODES`. */
  pricingMode?: string | null;
  builderRole?: string | null;
};

/** O que o cliente escolheu. `quantity` cobre "2× bacon". */
export type ModifierSelection = {
  modifierId: string;
  quantity: number;
};

export type ResolvedModifier = {
  modifierId: string;
  groupName: string;
  name: string;
  /** Preço unitário congelado no momento do pedido. */
  priceCents: number;
  quantity: number;
};

export type ModifierResolution =
  | { ok: true; modifiers: ResolvedModifier[]; extraCents: number }
  | { ok: false; error: string };

/** Teto por opção. "2× bacon" é real; "40× bacon" é engano ou abuso. */
const MAX_PER_OPTION = 10;

/**
 * Valida e precifica as escolhas de UM item.
 *
 * Ordem das checagens escolhida para a mensagem ser útil: primeiro o que o
 * cliente pode corrigir sozinho (faltou escolher, escolheu demais), depois o
 * que virou inconsistência (opção que não existe mais). Uma mensagem que diz
 * "opção inválida" quando o problema era "escolha 1" manda a pessoa procurar o
 * erro no lugar errado.
 */
export function resolveModifiers(input: {
  productName: string;
  builderKind?: string | null;
  groups: ModifierGroupRow[];
  options: ModifierOptionRow[];
  selections: ModifierSelection[];
}): ModifierResolution {
  const activeGroups = input.groups.filter((group) => group.isActive);
  const builder = builderConfiguration(input.builderKind, input.groups);
  if (builder.kind === 'invalid') return { ok: false, error: builder.error };
  const optionById = new Map(
    input.options.map((option) => [option.id, option] as const),
  );
  const groupById = new Map(
    activeGroups.map((group) => [group.id, group] as const),
  );

  // Quantas unidades foram escolhidas em cada grupo. Duas linhas para a mesma
  // opção somam — o cliente pode ter tocado duas vezes.
  const perGroup = new Map<string, number>();
  const resolved: ResolvedModifier[] = [];

  for (const selection of input.selections) {
    if (
      builder.kind === 'explicit' &&
      !Number.isSafeInteger(selection.quantity)
    )
      return { ok: false, error: 'Quantidade de complemento inválida.' };
    const quantity = Math.trunc(selection.quantity);
    if (!Number.isFinite(quantity) || quantity < 1) {
      return { ok: false, error: 'Quantidade de complemento inválida.' };
    }
    if (quantity > MAX_PER_OPTION) {
      return {
        ok: false,
        error: `Máximo de ${MAX_PER_OPTION} unidades por complemento.`,
      };
    }

    const option = optionById.get(selection.modifierId);
    // Opção inexistente e opção de OUTRO produto caem no mesmo lugar: quem
    // monta requisição à mão não ganha informação sobre o cardápio alheio.
    if (!option) {
      return { ok: false, error: 'Complemento indisponível. Revise o item.' };
    }
    if (!option.isActive) {
      return {
        ok: false,
        error: `${option.name} não está disponível agora.`,
      };
    }
    const group = groupById.get(option.modifierGroupId);
    if (!group) {
      return { ok: false, error: 'Complemento indisponível. Revise o item.' };
    }

    perGroup.set(group.id, (perGroup.get(group.id) ?? 0) + quantity);
    resolved.push({
      modifierId: option.id,
      groupName: group.name,
      name: option.name,
      priceCents: option.priceCents,
      quantity,
    });
  }

  for (const group of activeGroups) {
    const chosen = perGroup.get(group.id) ?? 0;
    // `isRequired` e `minSelected > 0` dizem a mesma coisa por caminhos
    // diferentes no cadastro. Tratar só um dos dois deixava passar produto que
    // o admin considerava obrigatório.
    const min = group.isRequired
      ? Math.max(1, group.minSelected)
      : group.minSelected;

    if (chosen < min) {
      return { ok: false, error: describeMissing(group, min, chosen) };
    }
    if (group.maxSelected > 0 && chosen > group.maxSelected) {
      return {
        ok: false,
        error: `${group.name}: escolha no máximo ${group.maxSelected}.`,
      };
    }
  }

  let sizeMultiplier = 10000;
  if (builder.kind === 'explicit' && builder.size) {
    const size = resolved.find(
      (modifier) =>
        optionById.get(modifier.modifierId)?.modifierGroupId ===
        builder.size!.id,
    );
    const value = size
      ? (optionById.get(size.modifierId)?.priceMultiplierBps ?? 10000)
      : null;
    if (!validBuilderMultiplier(value))
      return { ok: false, error: 'Tamanho indisponível. Revise o item.' };
    sizeMultiplier = value;
  }

  /*
   * MAX_OF_SELECTED (D6): o grupo cobra SO a escolha mais cara, uma vez.
   *
   * O preco continua saindo das linhas — e o preco de UMA das linhas —, e a
   * conta e escrita NO PROPRIO retrato dos complementos: a mais cara fica com o
   * preco dela, as outras vao a zero ("incluso no preco do maior"). Assim
   * `sum(priceCents × quantity)` continua sendo exatamente o `extraCents`, que
   * e a invariante que o aceite usa para conferir o preco-base do produto
   * (`basePriceOf` em `public-order-inbox.service.ts`) e o que a cozinha le no
   * ticket. Um campo `chargedCents` separado quebraria essa conta em silencio.
   *
   * Quantidade > 1 num grupo assim e recusada: "2× Calabresa" numa meia a meia
   * nao tem leitura possivel (a pizza tem um preco, e a escolha repetida ja
   * conta como duas unidades para o minimo do grupo).
   */
  for (const group of activeGroups) {
    if (!isMaxOfSelectedRow(group)) continue;
    const inGroup = resolved.filter(
      (modifier) =>
        optionById.get(modifier.modifierId)?.modifierGroupId === group.id,
    );
    if (inGroup.length === 0) continue;
    if (inGroup.some((modifier) => modifier.quantity !== 1)) {
      return {
        ok: false,
        error: `${group.name}: cada opção conta uma vez neste grupo.`,
      };
    }
    let priciest = inGroup[0];
    for (const modifier of inGroup) {
      if (modifier.priceCents > priciest.priceCents) priciest = modifier;
    }
    for (const modifier of inGroup) {
      if (modifier !== priciest) modifier.priceCents = 0;
    }
    if (builder.kind === 'explicit' && group.id === builder.halves.id) {
      if (
        new Set(inGroup.map((modifier) => modifier.modifierId)).size !==
        inGroup.length
      )
        return {
          ok: false,
          error: 'Cada metade deve ser escolhida uma única vez.',
        };
      try {
        priciest.priceCents = checkedScaleCentsByBps(
          priciest.priceCents,
          sizeMultiplier,
        );
      } catch {
        return {
          ok: false,
          error: 'O preço desta combinação excede o limite permitido.',
        };
      }
    }
  }

  const extraCents = resolved.reduce(
    (total, modifier) => total + modifier.priceCents * modifier.quantity,
    0,
  );
  if (
    builder.kind === 'explicit' &&
    (!Number.isSafeInteger(extraCents) || extraCents > MAX_PUBLIC_ORDER_CENTS)
  )
    return {
      ok: false,
      error: 'O preço desta combinação excede o limite permitido.',
    };

  return { ok: true, modifiers: resolved, extraCents };
}

/** Linha antiga sem a coluna, ou fora do vocabulario, cobra como sempre. */
function isMaxOfSelectedRow(group: Pick<ModifierGroupRow, 'pricingMode'>) {
  return group.pricingMode === 'MAX_OF_SELECTED';
}

/**
 * A frase que falta escolher, em linguagem de gente.
 *
 * "minSelected=1, maxSelected=1" é como o banco guarda; "Escolha 1" é o que a
 * pessoa entende. Traduzir aqui, e não na tela, faz o erro do servidor e o
 * texto do cardápio dizerem a mesma coisa.
 */
function describeMissing(
  group: ModifierGroupRow,
  min: number,
  chosen: number,
): string {
  if (chosen === 0) {
    return min === 1
      ? `${group.name}: escolha 1 opção.`
      : `${group.name}: escolha ${min} opções.`;
  }
  return `${group.name}: faltam ${min - chosen} de ${min}.`;
}

/**
 * A regra do grupo escrita para o cliente ler ANTES de escolher.
 *
 * Usada pelo cardápio público. Nasce aqui, junto da validação, para a regra
 * exibida e a regra aplicada nunca divergirem — que é o defeito clássico
 * ("Escolha até 3" na tela, `maxSelected: 2` no banco).
 */
export function describeRule(group: {
  minSelected: number;
  maxSelected: number;
  isRequired: boolean;
}): string {
  const min = group.isRequired
    ? Math.max(1, group.minSelected)
    : group.minSelected;
  const max = group.maxSelected;

  if (min === 0 && max <= 0) return 'Opcional';
  if (min === 0) return max === 1 ? 'Escolha até 1' : `Escolha até ${max}`;
  if (min === max) return min === 1 ? 'Escolha 1' : `Escolha ${min}`;
  if (max <= 0) return `Escolha ao menos ${min}`;
  return `Escolha de ${min} a ${max}`;
}
