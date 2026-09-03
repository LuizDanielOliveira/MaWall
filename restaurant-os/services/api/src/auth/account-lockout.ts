import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';

/**
 * LOCKOUT POR CONTA — uma so implementacao para os dois fatores.
 *
 * Ate 02/09/2026 este contador vivia dentro de `AuthService` e so a SENHA
 * errada passava por ele. O segundo fator (`MfaService.completeLoginChallenge`
 * e `stepUp`) recusava o codigo errado com um 401 e nada mais: sem contador no
 * desafio, sem encostar em `failedLoginAttempts`, sem linha na trilha. A unica
 * barreira era o throttle por IP, que rotacao de endereco derrota — e o espaco
 * de um TOTP e de 10^6 codigos (achado AUTH-04 da auditoria).
 *
 * A peca saiu para um modulo proprio pelo mesmo motivo de
 * `last-active-owner.ts`: um segundo chamador que COPIASSE a logica passaria
 * nos testes de hoje e divergiria no dia em que o teto ou a duracao mudassem.
 * Os dois fatores agora respondem a `LOGIN_LOCKOUT_MAX_ATTEMPTS` e
 * `LOGIN_LOCKOUT_DURATION_MINUTES` — as MESMAS variaveis, com os mesmos
 * defaults (10 tentativas, 15 minutos) — e ao mesmo par de colunas em `User`.
 */
export type AccountLockoutPolicy = {
  maxAttempts: number;
  lockMinutes: number;
};

export function accountLockoutPolicy(
  config: Pick<ConfigService, 'get'>,
): AccountLockoutPolicy {
  return {
    maxAttempts: config.get<number>('LOGIN_LOCKOUT_MAX_ATTEMPTS', 10),
    lockMinutes: config.get<number>('LOGIN_LOCKOUT_DURATION_MINUTES', 15),
  };
}

export type FailedAuthAttemptOutcome = {
  /** Contador DEPOIS desta falha; 0 quando a escrita falhou ou quando trancou. */
  attempts: number;
  /** Verdadeiro exatamente na falha que armou `loginLockedUntil`. */
  lockedNow: boolean;
};

/**
 * Incrementa o contador de falhas da conta e, no teto, arma o bloqueio.
 *
 * BEST-EFFORT de proposito: falha de banco aqui nunca transforma o 401 em 500.
 * O rate-limit por IP continua sendo a primeira barreira; este e o que fecha
 * a rotacao de IPs.
 *
 * A chave e a COMPOSTA `tenantId_id`, e nao o `id` sozinho: `User` e
 * tenant-scoped, e uma escrita por id puro dependeria de o uuid nunca colidir
 * entre inquilinos (a catraca `check-tenant-query-scoping` cobra isso de toda
 * query nova).
 */
export async function registerFailedAuthAttempt(
  client: Pick<Prisma.TransactionClient, 'user'>,
  policy: AccountLockoutPolicy,
  subject: { id: string; tenantId: string },
): Promise<FailedAuthAttemptOutcome> {
  let attempts = 0;
  let lockedNow = false;
  try {
    // O `where` e repetido INLINE nas duas escritas de proposito: a catraca
    // `check-tenant-query-scoping` le o texto dos argumentos de cada query e
    // precisa enxergar o `tenantId` ali, nao numa variavel de fora.
    const updated = await client.user.update({
      where: { tenantId_id: { tenantId: subject.tenantId, id: subject.id } },
      data: { failedLoginAttempts: { increment: 1 } },
      select: { failedLoginAttempts: true },
    });
    attempts = updated.failedLoginAttempts;
    if (attempts >= policy.maxAttempts) {
      await client.user.update({
        where: { tenantId_id: { tenantId: subject.tenantId, id: subject.id } },
        data: {
          failedLoginAttempts: 0,
          loginLockedUntil: new Date(Date.now() + policy.lockMinutes * 60_000),
        },
      });
      lockedNow = true;
    }
  } catch {
    /* best-effort: contador nao pode derrubar a resposta de autenticacao */
  }
  return { attempts, lockedNow };
}
