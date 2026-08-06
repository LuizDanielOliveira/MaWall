import { BadRequestException } from '@nestjs/common';
import { Ingredient, Prisma } from '@prisma/client';

/**
 * O PISO DO ESTOQUE, EM UM LUGAR SÓ.
 *
 * A pergunta "cabe?" e a escrita "baixa" precisam ser a MESMA operação. Enquanto
 * foram duas — um `findFirst` na composição do pedido e um `decrement`
 * incondicional na entrega, em transações diferentes — a resposta envelhecia no
 * caminho: duas vendas da última unidade liam 1, as duas passavam, as duas
 * baixavam e o saldo terminava em -1 com a trava LIGADA.
 *
 * Aqui quem decide é o próprio UPDATE, sobre a linha que ele mesmo trava:
 * `WHERE currentStock >= quantidade`. Sob READ COMMITTED o Postgres reavalia
 * esse WHERE na versão corrente da linha depois de esperar o escritor
 * concorrente, então dois consumos nunca atravessam um piso que só comporta um.
 * Zero linhas afetadas = não coube; o throw aborta a transação inteira do
 * chamador (envio, pronto, entrega, fechamento de conta, canal) — fail-closed.
 *
 * Um FOR UPDATE resolveria o mesmo problema serializando TODA venda que divide
 * um ingrediente. Este é o caminho quente; o update condicional só espera quem
 * disputa a mesma linha.
 */
export async function consumeIfAvailable(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    branchId: string;
    ingredientId: string;
    ingredientName: string;
    quantity: Prisma.Decimal;
    enforceFloor: boolean;
  },
): Promise<Ingredient> {
  if (!input.enforceFloor) {
    // A filial escolheu conviver com saldo negativo (allowNegativeStock). O
    // decremento continua atômico — só não tem piso. O escopo de tenant/filial
    // permanece no WHERE mesmo sem piso: um id sozinho não prova a quem a linha
    // pertence, e este caminho não pode ser a porta que o outro fecha.
    const decremented = await tx.ingredient.updateMany({
      where: {
        id: input.ingredientId,
        tenantId: input.tenantId,
        branchId: input.branchId,
      },
      data: { currentStock: { decrement: input.quantity } },
    });

    if (decremented.count === 0) {
      throw new BadRequestException(
        `Ingrediente "${input.ingredientName}" não pertence a esta filial.`,
      );
    }

    return readLockedIngredient(tx, input);
  }

  const applied = await tx.ingredient.updateMany({
    where: {
      id: input.ingredientId,
      tenantId: input.tenantId,
      branchId: input.branchId,
      currentStock: { gte: input.quantity },
    },
    data: { currentStock: { decrement: input.quantity } },
  });

  if (applied.count === 0) {
    throw new BadRequestException(
      `Estoque insuficiente de "${input.ingredientName}" para baixar ${Number(
        input.quantity,
      )}. A venda sem lastro está bloqueada nas configurações da filial.`,
    );
  }

  return readLockedIngredient(tx, input);
}

/**
 * `updateMany` devolve contagem, e o chamador precisa da LINHA (custo do
 * movimento, alerta de estoque baixo, 86 do produto). A releitura acontece na
 * mesma transação, sobre a linha que o UPDATE acima mantém travada até o
 * commit — não há janela entre decidir e ler.
 */
function readLockedIngredient(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; branchId: string; ingredientId: string },
) {
  return tx.ingredient.findFirstOrThrow({
    where: {
      id: input.ingredientId,
      tenantId: input.tenantId,
      branchId: input.branchId,
    },
  });
}

/**
 * ORDEM GLOBAL DE TRAVA. Dois consumos concorrentes que tocam os mesmos
 * ingredientes em ordens opostas se travam em círculo e o Postgres mata um dos
 * dois (40P01). A ordem da receita e a ordem do lote são arbitrárias; esta não
 * é. Todo escritor que baixa mais de um ingrediente na mesma transação ordena
 * por aqui.
 */
export function compareIngredientLockOrder(a: string, b: string) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
