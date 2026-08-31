import { BadRequestException } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';

/**
 * A INVARIANTE DO ULTIMO DONO, fora do servico que a descobriu — 30/08/2026.
 *
 * POR QUE ELA SAIU DE `users.service.ts`. Ate hoje ela tinha UM chamador
 * (`setStatus`/`setRoles`) e podia morar dentro dele. A anonimizacao de um
 * funcionario a pedido do titular e o SEGUNDO caminho que a precisa, e pelo
 * motivo mais duro que existe: ela leva a identidade para `INACTIVE` com uma
 * senha inutilizavel e sem volta. Anonimizar o unico dono ativo tranca o
 * restaurante para fora do proprio sistema, permanentemente — e o pedido do
 * titular teria sido atendido.
 *
 * A ALTERNATIVA ERA COPIAR a consulta para o servico novo, e copiar uma
 * invariante e a forma mais barata de ficar com duas. No dia em que alguem
 * acrescentasse um terceiro cargo de dono (`OWNER_ROLE_KEYS`), a copia
 * continuaria protegendo dois — em silencio, e so no caminho irreversivel.
 *
 * Nada muda de comportamento: `UsersService` passa a chamar exatamente estas
 * duas funcoes, com os mesmos argumentos e a mesma mensagem.
 */

/** Os cargos que sustentam a conta. Um deles precisa sobrar ATIVO, sempre. */
export const OWNER_ROLE_KEYS = ['owner', 'admin'];

const LAST_ACTIVE_OWNER_LOCK_PREFIX = 'users:last-active-owner';

/**
 * Serializa, POR CONTA, quem estiver mexendo em quem e dono.
 *
 * Sem a trava, duas requisicoes concorrentes que desativam os dois ultimos
 * donos leem "existe outro dono ativo" ao mesmo tempo, as duas passam, e a
 * conta acaba sem nenhum. O lock e de transacao (`xact`): solta no commit ou
 * no rollback, sem precisar de `finally`.
 */
export async function lockLastActiveOwnerInvariantWithin(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${LAST_ACTIVE_OWNER_LOCK_PREFIX}:${tenantId}`}, 0)) IS NULL AS "locked"`,
  );
}

/**
 * Recusa quando `userId` e o ULTIMO dono ativo da conta.
 *
 * A contagem exclui o proprio alvo de proposito: a pergunta nao e "ha donos?",
 * e "sobra dono depois desta escrita?".
 */
export async function assertNotLastActiveOwnerWithin(
  tx: Prisma.TransactionClient,
  tenantId: string,
  userId: string,
): Promise<void> {
  const owners = await tx.user.count({
    where: {
      tenantId,
      status: UserStatus.ACTIVE,
      id: { not: userId },
      roles: { some: { role: { key: { in: OWNER_ROLE_KEYS } } } },
    },
  });
  if (owners === 0) {
    throw new BadRequestException(
      'Não é possível remover o último administrador ativo do sistema.',
    );
  }
}
