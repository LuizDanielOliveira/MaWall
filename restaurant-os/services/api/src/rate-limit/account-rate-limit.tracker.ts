import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { publicStoreTokenKeyring } from '../public-store/public-store-token-keyring';
import { ipBucketOf } from '../security/client-ip';

/**
 * O SAL DOS HASHES DE IP E DE CONTA DOS TETOS NOVOS (S-19, Loja App v5).
 *
 * Ate aqui todo teto por IP do link publico hasheava com `keyring.current`
 * (`PublicOrderService.hashIp`, `CheckoutAttemptGuardService.attemptKey`): uma
 * rotacao de `PUBLIC_STORE_TOKEN_SECRET` zerava todos os contadores de uma
 * vez, e o dia da rotacao virava o dia em que o teto nao valia. Os tetos da
 * conta do cliente (OTP, rotas Bearer) hasheiam com um sal PROPRIO,
 * `PUBLIC_STORE_IP_HASH_SALT`, para que rotacao de token e continuidade de
 * contador sejam independentes.
 *
 * SEM O SAL, o servico cai no `keyring.current` COM AVISO no boot (contrato
 * da Wave 1a, `env.schema.ts`): a defesa continua valendo com a limitacao
 * antiga, e o operador le no log por que ela ainda esta acoplada a rotacao.
 * O aviso sai UMA vez por processo — repetir a cada requisicao afogaria o log
 * exatamente onde ele e util.
 */
let warnedAboutFallback = false;

export function resolvePublicStoreIpHashSalt(
  config: Pick<ConfigService, 'get'>,
  logger: Pick<Logger, 'warn'> = new Logger('PublicStoreIpHashSalt'),
): string {
  const salt = config.get<string>('PUBLIC_STORE_IP_HASH_SALT')?.trim();
  if (salt) return salt;
  if (!warnedAboutFallback) {
    warnedAboutFallback = true;
    logger.warn(
      'PUBLIC_STORE_IP_HASH_SALT ausente: os tetos da conta do cliente hasheiam com PUBLIC_STORE_TOKEN_SECRET e serao ZERADOS na proxima rotacao do token. Defina o sal (32..256 caracteres) para desacoplar.',
    );
  }
  return publicStoreTokenKeyring(config).current;
}

/** So para o spec provar o aviso unico sem depender da ordem dos casos. */
export function resetIpHashSaltWarningForTests() {
  warnedAboutFallback = false;
}

/**
 * O rastreador POR CONTA das rotas Bearer (S-18): `sha256(sal:accountId)`.
 *
 * Por que hashear um id que ja e opaco: a chave vai para o Redis compartilhado
 * com prefixo previsivel, e um dump do Redis nao pode virar a lista de contas
 * que estavam ativas naquela hora — o sal impede correlacionar a chave com a
 * linha do banco.
 */
export function accountRateLimitTracker(salt: string, accountId: string) {
  return createHash('sha256').update(`${salt}:${accountId}`).digest('hex');
}

/**
 * O hash de IP dos tetos NOVOS (OTP): o sal proprio, a filial e o endereco. A
 * filial entra pelo mesmo motivo de `PublicOrderService.hashIp` — impedir
 * correlacionar o mesmo visitante entre lojas diferentes pelas chaves.
 *
 * O endereco entra pelo BALDE (`ipBucketOf`): IPv6 por /64 (seg m10, onda R3),
 * IPv4 igual a antes.
 */
export function hashPublicStoreIp(salt: string, branchId: string, ip: string) {
  return createHash('sha256')
    .update(`${salt}:${branchId}:${ipBucketOf(ip)}`)
    .digest('hex');
}
