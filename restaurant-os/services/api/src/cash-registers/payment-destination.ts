import { PaymentMethod, Prisma } from '@prisma/client';

/**
 * DINHEIRO SEM DESTINO — a definição, num lugar só.
 *
 * Um pagamento tem QUATRO destinos mutuamente exclusivos: vinculado a um caixa,
 * conferido fora do caixa, ignorado com justificativa, ou guardado na carteira
 * da filial. Os três primeiros moram em colunas de `ExternalPaymentRecord`; o
 * quarto mora numa linha de `CashWalletEntry`, e por isso escapava de quem só
 * olhava as colunas: o dinheiro guardado na carteira continuava aparecendo como
 * "sem destino" na mesma caixa de diálogo que tem o botão de guardar na
 * carteira, e dali aceitava um SEGUNDO destino. O mesmo dinheiro entrava na
 * conferência de gaveta e no relatório de conferido-fora — contado duas vezes,
 * sem corrida nenhuma, com auditoria dos dois lados.
 *
 * A entrada da carteira conta em QUALQUER estado: `HELD` é dinheiro esperando,
 * `SETTLED` já foi para uma gaveta pela varredura e `WITHDRAWN` saiu para o
 * cofre. Nos três casos o destino já foi decidido — e a única porta de volta é
 * a própria carteira.
 *
 * Este filtro serve a LEITURA — e a TODA leitura, não a uma. Quatro superfícies
 * perguntam "quanto dinheiro está sem destino?": a lista de pendências da tela
 * de Caixa (`CashRegistersService.findUnlinkedPayments`), o laudo de
 * consistência (`payments_without_cash`), a reconciliação do relatório de
 * pagamentos (`pendingOutsideCents`) e o painel do dono
 * (`unresolvedPaymentsCount`). Enquanto três delas olhavam só as três colunas, o
 * dinheiro guardado na carteira contava como pendente nelas e NÃO aparecia na
 * única lista que tem botão para resolvê-lo — um alarme permanente que o
 * operador não conseguia desligar, porque o único gesto que o desligaria seria
 * dar um SEGUNDO destino ao mesmo dinheiro, que é justamente o que este módulo
 * passou a impedir. Um alarme que não se apaga deixa de ser lido, e o dia em que
 * houver uma pendência de verdade ela chega na mesma cor do ruído.
 *
 * Quem ESCREVE um destino usa `claimPaymentDestination`, logo abaixo: um filtro
 * de leitura não decide nada sob concorrência.
 */
export const PAYMENT_WITHOUT_DESTINATION = {
  method: { not: PaymentMethod.PENDING },
  cashRegisterId: null,
  reviewedOutsideCashAt: null,
  ignoredAt: null,
  walletEntry: { is: null },
} satisfies Prisma.ExternalPaymentRecordWhereInput;

/**
 * O COMPLEMENTO EXATO do filtro acima dentro do "fora de gaveta": o dinheiro que
 * a CARTEIRA decidiu. Mora aqui, coladinho, para que os dois não possam divergir
 * — tirar a carteira da conta de pendências sem dar a ela uma linha própria faz
 * o dinheiro sumir do relatório em vez de mudar de coluna, que é uma mentira
 * pior do que a que estava lá.
 *
 * A entrada `SETTLED` NÃO aparece aqui, e é correto: a varredura carimba
 * `cashRegisterId` no pagamento, então esse dinheiro já é contado como conferido
 * em caixa. A `WITHDRAWN` aparece — ela saiu pela porta declarada da carteira
 * (cofre, depósito), com justificativa registrada, e é no extrato da carteira
 * que essa saída é explicada. Por isso a linha do relatório se chama "carteira
 * da filial", e não "saldo da carteira": ela responde por onde o dinheiro foi
 * decidido, não quanto ainda está lá.
 */
export const PAYMENT_IN_WALLET = {
  method: { not: PaymentMethod.PENDING },
  cashRegisterId: null,
  reviewedOutsideCashAt: null,
  ignoredAt: null,
  walletEntry: { isNot: null },
} satisfies Prisma.ExternalPaymentRecordWhereInput;

/** Os quatro destinos, e o que cada um precisa escrever. */
export type PaymentDestination =
  | { kind: 'CASH_REGISTER'; cashRegisterId: string }
  | { kind: 'WALLET'; reason: string; createdBy: string }
  | { kind: 'REVIEWED_OUTSIDE'; reviewedBy: string }
  | { kind: 'IGNORED'; ignoredBy: string; reason: string };

/**
 * Uma linha que a chamada de fato CONQUISTOU. É a única fonte de verdade sobre
 * o que aconteceu: nem a lista pedida pelo usuário, nem a lista lida antes da
 * escrita. Relatar qualquer uma das duas registra no livro um dinheiro que
 * outra transação levou.
 */
export type ClaimedPayment = {
  paymentId: string;
  amountCents: number;
  /** Id da entrada de carteira criada — só existe no destino `WALLET`. */
  walletEntryId: string | null;
};

type LockedRow = { id: string };
type UpdatedRow = { id: string; amountCents: number };
type InsertedRow = { id: string; paymentId: string; amountCents: number };

/**
 * A TRAVA — a ÚNICA instrução do sistema que trava pagamento para decidir
 * destino. Ela é uma função exportada, e não um trecho copiado dentro de
 * `claimPaymentDestination`, por um motivo que não é estético.
 *
 * A ordem por id é o que impede deadlock entre duas chamadas com conjuntos que
 * se cruzam ({A,B} e {B,A}): travadas em ordens opostas, uma das duas morre com
 * 40P01 e o operador leva um 500 na tela de Caixa. Só que essa garantia é
 * GLOBAL ou não existe: basta UM escritor travar as mesmas linhas em outra
 * ordem para o ciclo voltar a ser possível. Enquanto a trava morava dentro do
 * primitivo, a varredura da carteira (`CashWalletService.settle`) atualizava
 * `ExternalPaymentRecord` com um `IN (...)` cru — e um `IN (...)` cru trava na
 * ordem que o plano emitir, que num Bitmap Heap Scan é a ordem FÍSICA das
 * linhas, sem relação nenhuma com a ordem dos ids. Quatro dos cinco escritores
 * honrando a ordem é o mesmo que nenhum.
 *
 * O `LockRows` do Postgres fica ACIMA do `Sort`, então as linhas são travadas na
 * ordem do `ORDER BY` — é isto que torna a ordem determinística de verdade, e
 * não a ordem do array que veio do TypeScript.
 *
 * O predicado cobre os TRÊS destinos que moram em colunas; o quarto (a carteira)
 * mora em outra tabela e é conferido por quem chama, já sob esta trava. A
 * varredura é a única chamadora que NÃO confere o quarto: o dinheiro dela vem
 * justamente de dentro da carteira, e a entrada correspondente já foi
 * conquistada na mesma transação.
 */
export async function lockPaymentsWithoutDestination(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; branchId: string; paymentIds: string[] },
): Promise<string[]> {
  // Ordenar aqui é redundante com o `ORDER BY` do SQL e barato: deixa a ordem
  // do lock explícita para quem lê o TypeScript sem abrir o plano do Postgres.
  const wanted = [...new Set(input.paymentIds)].sort();
  if (wanted.length === 0) return [];

  const locked = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
      FROM "ExternalPaymentRecord"
     WHERE "tenantId" = ${input.tenantId}
       AND "branchId" = ${input.branchId}
       AND "cashRegisterId" IS NULL
       AND "reviewedOutsideCashAt" IS NULL
       AND "ignoredAt" IS NULL
       AND "method" <> 'PENDING'::"PaymentMethod"
       AND "id" IN (${Prisma.join(wanted)})
     ORDER BY "id"
       FOR UPDATE
  `);
  return locked.map((row) => row.id);
}

/**
 * UM PAGAMENTO, UM DESTINO — o primitivo que decide, para os quatro.
 *
 * O QUE ISTO SUBSTITUI. Cada destino tinha o seu próprio "ler agora, escrever
 * depois": a carteira lia os pagamentos elegíveis com um `findMany` FORA de
 * transação e inseria em seguida; o caixa, o conferido-fora e o ignorado
 * passavam por um `updateMany` cujo filtro de relação (`walletEntry is null`)
 * vira uma SUBCONSULTA. Nos dois formatos existe uma janela entre decidir e
 * escrever, e no segundo ela sobrevive até dentro do Postgres: em READ
 * COMMITTED, quando a linha já está travada por outra transação, o `UPDATE`
 * reavalia o seu `WHERE` contra a versão nova da LINHA, mas reexecuta a
 * subconsulta com o snapshot ANTIGO — ou seja, continua enxergando a carteira
 * como vazia depois de outra transação ter guardado o pagamento nela.
 *
 * O resultado, nos dois casos, é o mesmo: o pagamento termina com DOIS
 * destinos, cada um com a sua auditoria, e o dinheiro é contado duas vezes no
 * fechamento.
 *
 * COMO ESTE PRIMITIVO FECHA A JANELA, em três movimentos:
 *
 * 1. TRAVA A LINHA DO PAGAMENTO, em ordem determinística de id, por
 *    `lockPaymentsWithoutDestination` — a mesma função que a varredura da
 *    carteira usa. A ordem não é estética: duas chamadas com conjuntos que se
 *    cruzam ({A,B} e {B,A}) travariam em ordens opostas e uma delas morreria de
 *    deadlock. Ordenar faz a segunda simplesmente ESPERAR — desde que TODO
 *    escritor passe pela mesma instrução, e é por isso que ela é exportada.
 *
 * 2. RELÊ O DESTINO DEPOIS DA TRAVA. Os três destinos que moram em colunas
 *    entram no próprio `WHERE` da trava: quem chega atrás acorda, o Postgres
 *    reavalia o predicado contra a versão nova da linha e a linha some do
 *    resultado. O quarto destino mora em OUTRA tabela, onde nenhuma reavaliação
 *    de linha ajuda — por isso a carteira é consultada aqui, já sob a trava, e
 *    por isso toda escrita de carteira tem de passar por este primitivo.
 *
 * 3. ESCREVE UMA VEZ SÓ, CONDICIONAL, e devolve o que o banco de fato mudou
 *    (`RETURNING`). O predicado é repetido na escrita de propósito: a trava já
 *    garante a exclusão, o predicado garante que ela continue garantida no dia
 *    em que alguém mexer aqui sem ler este comentário.
 *
 * O que NÃO está aqui: uma coluna `destination` única em `ExternalPaymentRecord`
 * resolveria isto sem trava nenhuma (`UPDATE ... WHERE "destination" IS NULL`).
 * Ela exige migração com backfill do estado atual (inclusive um `JOIN` com a
 * carteira), e passa a haver DUAS verdades — a coluna nova e as quatro antigas —
 * durante todo o tempo em que qualquer código ainda escrever as antigas. A
 * trava entrega a mesma garantia hoje, sem janela de migração; a coluna vale
 * quando a carteira precisar de um quinto destino.
 */
export async function claimPaymentDestination(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    branchId: string;
    paymentIds: string[];
    destination: PaymentDestination;
  },
): Promise<ClaimedPayment[]> {
  const { tenantId, branchId, destination } = input;

  // 1 + 2. Trava e relê, pela mesma porta que todo escritor de destino usa.
  const locked = await lockPaymentsWithoutDestination(tx, {
    tenantId,
    branchId,
    paymentIds: input.paymentIds,
  });
  if (locked.length === 0) return [];

  // O quarto destino. Esta leitura só vale porque acontece DEPOIS da trava:
  // quem estava guardando na carteira ou já confirmou (e aparece aqui), ou
  // ainda nem travou a linha do pagamento.
  const inWallet = await tx.cashWalletEntry.findMany({
    where: {
      tenantId,
      branchId,
      paymentId: { in: locked },
    },
    select: { paymentId: true },
  });
  const taken = new Set(inWallet.map((row) => row.paymentId));
  const free = locked.filter((id) => !taken.has(id));
  if (free.length === 0) return [];

  // 3. A escrita.
  if (destination.kind === 'WALLET') {
    // Guardar na carteira é um INSERT, e um INSERT não tem `WHERE` próprio —
    // por isso ele nasce do SELECT do próprio pagamento, com o predicado
    // inteiro dentro. `ON CONFLICT DO NOTHING` mantém o índice único como
    // último cinto (um pagamento entra na carteira UMA vez), e o `RETURNING`
    // devolve exatamente as linhas que existem agora porque esta chamada as
    // criou.
    const created = await tx.$queryRaw<InsertedRow[]>(Prisma.sql`
      INSERT INTO "CashWalletEntry" (
        "id", "tenantId", "branchId", "paymentId", "method", "amountCents",
        "reason", "createdBy", "updatedAt"
      )
      SELECT gen_random_uuid()::text,
             "tenantId",
             "branchId",
             "id",
             "method",
             "amountCents",
             ${destination.reason}::text,
             ${destination.createdBy}::text,
             CURRENT_TIMESTAMP
        FROM "ExternalPaymentRecord"
       WHERE "tenantId" = ${tenantId}
         AND "branchId" = ${branchId}
         AND "cashRegisterId" IS NULL
         AND "reviewedOutsideCashAt" IS NULL
         AND "ignoredAt" IS NULL
         AND "method" <> 'PENDING'::"PaymentMethod"
         AND "id" IN (${Prisma.join(free)})
      ON CONFLICT DO NOTHING
      RETURNING "id", "paymentId", "amountCents"
    `);
    return created.map((row) => ({
      paymentId: row.paymentId,
      amountCents: row.amountCents,
      walletEntryId: row.id,
    }));
  }

  const updated = await tx.$queryRaw<UpdatedRow[]>(Prisma.sql`
    UPDATE "ExternalPaymentRecord"
       SET ${assignmentFor(destination)}
     WHERE "tenantId" = ${tenantId}
       AND "branchId" = ${branchId}
       AND "cashRegisterId" IS NULL
       AND "reviewedOutsideCashAt" IS NULL
       AND "ignoredAt" IS NULL
       AND "method" <> 'PENDING'::"PaymentMethod"
       AND "id" IN (${Prisma.join(free)})
    RETURNING "id", "amountCents"
  `);
  return updated.map((row) => ({
    paymentId: row.id,
    amountCents: row.amountCents,
    walletEntryId: null,
  }));
}

/** O que cada destino de coluna escreve. `WALLET` não passa por aqui: é INSERT. */
function assignmentFor(
  destination: Exclude<PaymentDestination, { kind: 'WALLET' }>,
): Prisma.Sql {
  switch (destination.kind) {
    case 'CASH_REGISTER':
      return Prisma.sql`"cashRegisterId" = ${destination.cashRegisterId}`;
    case 'REVIEWED_OUTSIDE':
      return Prisma.sql`
        "reviewedOutsideCashAt" = CURRENT_TIMESTAMP,
        "reviewedOutsideCashBy" = ${destination.reviewedBy}
      `;
    case 'IGNORED':
      return Prisma.sql`
        "ignoredAt" = CURRENT_TIMESTAMP,
        "ignoredBy" = ${destination.ignoredBy},
        "reviewNote" = ${destination.reason}
      `;
  }
}
