import { Prisma } from '@prisma/client';
import { compareIngredientLockOrder } from './consume-if-available';

/**
 * O PLANO DA BAIXA, ANTES DE QUALQUER ESCRITA (V3, 27/09/2026).
 *
 * Um fato fisico ja aceito (o motoboy entregou) nao pode ser desfeito porque a
 * regra de estoque recusou o lancamento: "uma inconsistencia contabil nao
 * autoriza inventar que o cliente nao recebeu". Para separar a recusa
 * DETERMINISTICA da regra (piso de estoque, insumo que nao existe na filial)
 * de uma falha TECNICA, a baixa passou a ser decidida em duas etapas: este
 * plano, que so le linhas ja travadas `FOR UPDATE`, e a escrita, que so roda
 * quando o plano cabe. Sem escrita parcial e sem savepoint: se o plano recusa,
 * nada do estoque foi tocado.
 *
 * Funcoes puras de proposito: a agregacao por insumo e a regra do piso tem
 * spec proprio, sem banco.
 */
export type ConsumptionLine = {
  ingredientId: string;
  ingredientName: string;
  consumed: Prisma.Decimal;
};

export type IngredientRequirement = {
  ingredientId: string;
  ingredientName: string;
  required: Prisma.Decimal;
};

/**
 * O que faltou para a baixa caber. `available` nulo = o insumo nao existe
 * nesta filial (o `consumeIfAvailable` recusaria com "nao pertence a esta
 * filial"); preenchido = o saldo travado, abaixo do exigido com o piso ligado.
 * Numeros como TEXTO decimal: vao para o evento e para o alerta sem perder
 * precisao de `Decimal`.
 */
export type StockShortage = {
  ingredientId: string;
  ingredientName: string;
  required: string;
  available: string | null;
};

/**
 * O PISO DA VENDA: qualquer uma das duas configuracoes que proibem saldo negativo
 * o liga. Uma funcao so, porque quem cobra antes (o ticket publico) e quem baixa
 * depois precisam responder igual: com regras diferentes, o Pix e cobrado e o
 * aceite recusa.
 */
export function enforcesStockFloor(settings: {
  blockSaleWithoutStock?: boolean | null;
  allowNegativeStock?: boolean | null;
}) {
  return (
    settings.blockSaleWithoutStock === true ||
    settings.allowNegativeStock === false
  );
}

/**
 * Soma o consumo por insumo, na ordem global de trava. Dois itens do mesmo
 * pedido que usam o mesmo insumo contam JUNTOS: o piso e sobre o saldo do
 * insumo, nao sobre cada linha — duas baixas de 1 com saldo 1 cabem uma a uma
 * na leitura isolada e nao cabem juntas.
 */
export function aggregateByIngredient(
  lines: readonly ConsumptionLine[],
): IngredientRequirement[] {
  const byIngredient = new Map<string, IngredientRequirement>();
  for (const line of lines) {
    const current = byIngredient.get(line.ingredientId);
    if (current) {
      current.required = current.required.plus(line.consumed);
    } else {
      byIngredient.set(line.ingredientId, {
        ingredientId: line.ingredientId,
        ingredientName: line.ingredientName,
        required: new Prisma.Decimal(line.consumed),
      });
    }
  }
  return [...byIngredient.values()].sort((left, right) =>
    compareIngredientLockOrder(left.ingredientId, right.ingredientId),
  );
}

/**
 * A regra do piso, a mesma de `consumeIfAvailable`, aplicada ao TOTAL:
 *   - insumo ausente na filial recusa sempre (a escrita recusaria);
 *   - com o piso ligado, saldo abaixo do total exigido recusa;
 *   - sem o piso, o saldo pode ficar negativo — a filial escolheu isso.
 */
export function stockShortages(
  requirements: readonly IngredientRequirement[],
  stockByIngredient: ReadonlyMap<string, Prisma.Decimal>,
  enforceFloor: boolean,
): StockShortage[] {
  const shortages: StockShortage[] = [];
  for (const requirement of requirements) {
    const available = stockByIngredient.get(requirement.ingredientId);
    if (available === undefined) {
      shortages.push({
        ingredientId: requirement.ingredientId,
        ingredientName: requirement.ingredientName,
        required: requirement.required.toString(),
        available: null,
      });
      continue;
    }
    if (enforceFloor && available.lessThan(requirement.required)) {
      shortages.push({
        ingredientId: requirement.ingredientId,
        ingredientName: requirement.ingredientName,
        required: requirement.required.toString(),
        available: available.toString(),
      });
    }
  }
  return shortages;
}
