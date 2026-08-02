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
  isActive: boolean;
};

export type ModifierGroupRow = {
  id: string;
  name: string;
  minSelected: number;
  maxSelected: number;
  isRequired: boolean;
  isActive: boolean;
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
  groups: ModifierGroupRow[];
  options: ModifierOptionRow[];
  selections: ModifierSelection[];
}): ModifierResolution {
  const activeGroups = input.groups.filter((group) => group.isActive);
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

  const extraCents = resolved.reduce(
    (total, modifier) => total + modifier.priceCents * modifier.quantity,
    0,
  );

  return { ok: true, modifiers: resolved, extraCents };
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
