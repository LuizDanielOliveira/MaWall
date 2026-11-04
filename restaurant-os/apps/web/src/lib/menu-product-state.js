/**
 * Estado de venda de um produto — o núcleo do Cardápio.
 *
 * A tela antiga misturava "Ativo", "Disponível" e "Visível" como se fossem a
 * mesma coisa e deixava o operador juntar as peças. Este módulo faz o
 * contrário: resolve TUDO em um estado final e uma frase que o explica.
 *
 * A regra que governa este arquivo: **só bloqueia aqui o que o backend bloqueia
 * de verdade.** Cada caso de `BLOCKED` abaixo corresponde a um `throw` de
 * `orders.service.ts` (validação canônica do item de pedido; a da praça mora em
 * `products/sale-availability.ts`). Inventar um
 * bloqueio que o servidor aceitaria faria o operador "consertar" um produto que
 * já vendia; omitir um que o servidor recusa manda ele descobrir no meio do
 * pico, com o cliente na frente.
 *
 * Mensagens saem como chave de i18n + parâmetros, e não como texto pronto: o
 * módulo continua puro e testável, e a tradução fica onde as outras estão.
 */

/**
 * Reduz os grupos de modificadores ao que o motor precisa.
 *
 * O endpoint da LISTA de produtos não devolve as opções — só id, nome, min/max
 * e obrigatoriedade — então a contagem de opções ativas vem de uma consulta
 * própria a `/modifier-groups`, cruzada por id. Sem esse cruzamento, a regra de
 * bloqueio por grupo sem opção seria um chute.
 */
export function indexModifierGroups(groups) {
  const index = new Map();
  for (const group of groups ?? []) {
    index.set(group.id, {
      id: group.id,
      name: group.name,
      isActive: group.isActive,
      isRequired: group.isRequired,
      minSelected: group.minSelected,
      activeOptionCount: (group.modifiers ?? []).filter(
        (modifier) => modifier.isActive,
      ).length,
    });
  }
  return index;
}

/**
 * O CUSTO DO PRODUTO — UMA RESPOSTA SÓ, PARA A TELA INTEIRA.
 *
 * O servidor resolve a precedência (congelado > receita > manual) em
 * `services/api/src/costing/cogs.ts` e envia o veredito em
 * `effectiveCostCents` — `null` quando não há custo cadastrado em NENHUM
 * degrau. `costCents` é só o degrau MANUAL, e sobrevive como fallback para
 * servidor antigo (deploy em duas fases). Ali `0` significa "ninguém
 * preencheu", não "não custa nada".
 *
 * Esta função existe porque a conversão tinha sido feita pela metade DENTRO
 * deste arquivo: `marginPercentOf` já lia `effectiveCostCents`, mas
 * `resolveProductState` ainda decidia o aviso "sem custo cadastrado" a partir
 * de `costCents` cru — e é a MESMA função que chama `marginPercentOf` para
 * montar o objeto de retorno. Um prato com ficha técnica completa e custo
 * manual zerado saía com margem preenchida E com o aviso de que não há custo,
 * lado a lado, no mesmo card. Uma resolução, dois consumidores, zero chance de
 * aparecer um terceiro.
 *
 * Devolve `null` para "não há custo conhecido" — nunca `0`, que na tela vira
 * margem de 100%.
 */
export function effectiveCostOf(product) {
  const effective =
    product.effectiveCostCents === undefined
      ? product.costCents
      : product.effectiveCostCents;
  if (typeof effective !== 'number' || !Number.isFinite(effective)) return null;
  return effective > 0 ? effective : null;
}

/**
 * Margem sobre o PREÇO (não sobre o custo): é a leitura que o dono usa para
 * decidir cardápio, e a que bate com o relatório de engenharia de menu.
 */
export function marginPercentOf(product) {
  if (product.priceCents <= 0) return null;
  const effective = effectiveCostOf(product);
  if (effective === null) return null;
  return ((product.priceCents - effective) / product.priceCents) * 100;
}

/**
 * Grupo que EXIGE escolha, na mesma leitura do servidor: obrigatório explícito
 * OU mínimo maior que zero, e só quando o próprio grupo está ativo — grupo
 * inativo não entra na validação do pedido.
 */
function demandsChoice(group) {
  return group.isActive && (group.isRequired || group.minSelected > 0);
}

export function resolveProductState(product, modifierIndex, station) {
  const issues = [];
  // Quantas regras chegaram a rodar para ESTE produto. Nem todas se aplicam a
  // todos: SERVICE não passa pela cozinha, e as regras de grupo só existem se
  // houver grupo. Contar as aplicáveis é o que permite ao inspetor dizer
  // "5 verificações concluídas" sem inventar um denominador fixo.
  let checksRun = 0;

  const linkedGroups = (product.modifierGroups ?? [])
    .map((link) => modifierIndex.get(link.modifierGroup?.id ?? ''))
    .filter(Boolean);

  // ── Bloqueios ────────────────────────────────────────────────────────────
  // Cada um destes tem um `throw` correspondente no servidor.

  checksRun += 1;
  if (!product.isActive) {
    issues.push({
      id: 'inactive',
      kind: 'BLOCK',
      key: 'menu.state.issue.inactive.label',
    });
  }

  if (product.category) checksRun += 1;
  if (product.category && !product.category.isActive) {
    issues.push({
      id: 'category-inactive',
      kind: 'BLOCK',
      key: 'menu.state.issue.categoryInactive.label',
      params: { name: product.category.name },
    });
  }

  // SERVICE não passa pela cozinha — taxa de serviço, couvert, entrega. Exigir
  // estação dele seria inventar um bloqueio que o servidor não faz.
  //
  // Sem estação própria é falta de cadastro: o item vai para a padrão da filial
  // e isto é só atenção (mais abaixo). Só bloqueia quando o servidor recusa, que
  // é a filial sem nenhuma estação ativa (`fallbackStation: null`). Ausente é
  // servidor anterior a esta regra, e ele também recusa.
  if (product.type !== 'SERVICE') checksRun += 1;
  const fallbackStation =
    product.type !== 'SERVICE' && !product.kitchenStationId
      ? product.fallbackStation
      : null;
  if (
    product.type !== 'SERVICE' &&
    !product.kitchenStationId &&
    !fallbackStation
  ) {
    issues.push({
      id: 'no-station',
      kind: 'BLOCK',
      key: 'menu.state.issue.noStation.label',
    });
  }

  if (station) checksRun += 1;
  if (station && !station.isActive) {
    issues.push({
      id: 'station-inactive',
      kind: 'BLOCK',
      key: 'menu.state.issue.stationInactive.label',
      params: { name: station.name },
    });
  }

  for (const group of linkedGroups) {
    if (demandsChoice(group)) checksRun += 2;
    if (demandsChoice(group) && group.activeOptionCount === 0) {
      issues.push({
        id: `group-empty:${group.id}`,
        kind: 'BLOCK',
        key: 'menu.state.issue.groupWithoutOption.label',
        params: { name: group.name },
      });
    }
  }

  // ── Atenção operacional ──────────────────────────────────────────────────
  // Vende hoje. Cobra o preço depois.

  if (fallbackStation) {
    issues.push({
      id: 'station-default',
      kind: 'ATTENTION',
      key: 'menu.state.issue.stationDefault.label',
      params: { name: fallbackStation.name },
    });
  }

  for (const group of linkedGroups) {
    if (
      demandsChoice(group) &&
      group.activeOptionCount > 0 &&
      group.minSelected > group.activeOptionCount
    ) {
      issues.push({
        id: `group-short:${group.id}`,
        kind: 'ATTENTION',
        key: 'menu.state.issue.groupShort.label',
        params: {
          name: group.name,
          min: group.minSelected,
          available: group.activeOptionCount,
        },
      });
    }
  }

  // A estação padrão também prepara: o tempo de preparo vale igual para ela.
  const goesToKitchen =
    product.type !== 'SERVICE' &&
    Boolean(product.kitchenStationId || fallbackStation);
  if (goesToKitchen) checksRun += 1;
  if (
    goesToKitchen &&
    !product.preparationTimeMinutes
  ) {
    issues.push({
      id: 'no-prep-time',
      kind: 'ATTENTION',
      key: 'menu.state.issue.noPrepTime.label',
    });
  }

  // ── Organização ──────────────────────────────────────────────────────────
  // Nem erro nem sucesso. É a faixa que a tela antiga pintava de verde.

  checksRun += 4; // categoria, custo, imagem e SKU
  if (!product.categoryId) {
    issues.push({
      id: 'no-category',
      kind: 'POLISH',
      key: 'menu.state.issue.noCategory.label',
    });
  }

  // A MESMA resolução que a margem usa. Ler `costCents` cru aqui era emitir
  // "sem custo cadastrado" no card que, três linhas abaixo, mostra a margem
  // vinda da receita.
  if (effectiveCostOf(product) === null) {
    issues.push({
      id: 'no-cost',
      kind: 'POLISH',
      key: 'menu.state.issue.noCost.label',
    });
  }

  if (!product.imageUrl) {
    issues.push({
      id: 'no-image',
      kind: 'POLISH',
      key: 'menu.state.issue.noImage.label',
    });
  }

  if (!product.sku) {
    issues.push({
      id: 'no-sku',
      kind: 'POLISH',
      key: 'menu.state.issue.noSku.label',
    });
  }

  // ── Estado final ─────────────────────────────────────────────────────────
  //
  // Bloqueio vence pausa, e a ordem importa. Pausa é decisão de quem opera e se
  // desfaz num toque; bloqueio é cadastro quebrado e precisa de conserto.
  // Mostrar "Pausado" num item que também está bloqueado esconderia o trabalho
  // que sobrou — o operador despausaria e continuaria sem vender.

  const blocks = issues.filter((issue) => issue.kind === 'BLOCK');

  if (blocks.length > 0) {
    return {
      state: 'BLOCKED',
      explanation: explanationForBlock(blocks, product),
      issues,
      checksPassed: checksRun - issues.length,
      marginPercent: marginPercentOf(product),
    };
  }

  if (!product.isAvailable) {
    return {
      state: 'PAUSED',
      explanation: { key: 'menu.state.explain.paused' },
      issues,
      checksPassed: checksRun - issues.length,
      marginPercent: marginPercentOf(product),
    };
  }

  return {
    state: 'SELLING',
    explanation: explanationForSelling(issues),
    issues,
    checksPassed: checksRun - issues.length,
    marginPercent: marginPercentOf(product),
  };
}

/**
 * A frase do bloqueio nomeia UM motivo, não uma lista.
 *
 * Quem chega nesta tela quer saber o que fazer agora. "Bloqueado por 3 motivos"
 * empurra a interpretação de volta para quem já estava perdido — o primeiro
 * bloqueio é o primeiro conserto, e os outros aparecem nas pendências do
 * inspetor.
 */
function explanationForBlock(blocks, product) {
  const first = blocks[0];
  if (blocks.length === 1) {
    // Rótulo e explicação são duas chaves irmãs sob o mesmo código. No catálogo
    // aninhado uma chave não pode ser string E objeto, então elas não podem ser
    // 'X' e 'X.explain' — são 'X.label' e 'X.explain'.
    return {
      key: first.key.replace(/.label$/, '.explain'),
      params: first.params,
    };
  }
  return {
    key: 'menu.state.explain.blockedMany',
    params: { count: blocks.length, name: product.name },
  };
}

function explanationForSelling(issues) {
  const attention = issues.filter((issue) => issue.kind === 'ATTENTION');
  // A estação padrão é o caso que diz para onde o item vai: "1 ponto de atenção"
  // esconderia a única informação que o dono veio buscar.
  if (attention.length === 1 && attention[0].id === 'station-default') {
    return {
      key: 'menu.state.issue.stationDefault.explain',
      params: attention[0].params,
    };
  }
  if (attention.length > 0) {
    return {
      key: 'menu.state.explain.sellingWithAttention',
      params: { count: attention.length },
    };
  }
  return { key: 'menu.state.explain.selling' };
}

export function summarizeCatalog(states) {
  const health = {
    total: states.size,
    selling: 0,
    paused: 0,
    blocked: 0,
    attention: 0,
    polish: 0,
  };

  for (const state of states.values()) {
    if (state.state === 'SELLING') health.selling += 1;
    if (state.state === 'PAUSED') health.paused += 1;
    if (state.state === 'BLOCKED') health.blocked += 1;
    // Um produto conta UMA vez por faixa, mesmo com três pendências dela: a
    // faixa de saúde mede quantos itens precisam de mão, não quantos reparos.
    if (state.issues.some((issue) => issue.kind === 'ATTENTION')) {
      health.attention += 1;
    }
    if (state.issues.some((issue) => issue.kind === 'POLISH')) {
      health.polish += 1;
    }
  }

  return health;
}
