import { ForbiddenException } from '@nestjs/common';
import type { IfoodProductionDenied } from './ifood-production-policy';

/**
 * A recusa da politica de producao como resposta HTTP (07/11/2026).
 *
 * `IfoodProductionDenied` e um Error puro: nas rotas de cardapio ele virava
 * 500 e a tela dizia "servico indisponivel", mandando o operador repetir o
 * que nunca passa sem grant. Nada foi enviado ao iFood (`neverDispatched`):
 * e recusa nossa, de autorizacao, entao 403 com o codigo proprio.
 *
 * Mora fora de `ifood-production-policy.ts` de proposito: a politica e
 * modulo puro, carregado tambem pelo teste do painel
 * (`grant-vencimento-tem-alerta.contract.test.mjs`), que nao resolve pacote
 * do Nest.
 */
export function ifoodProductionDeniedHttp(error: IfoodProductionDenied) {
  return new ForbiddenException({
    code: error.code,
    message:
      error.code === 'IFOOD_PRODUCTION_GRANT_REQUIRED'
        ? 'Este modulo do iFood nao esta autorizado para esta loja.'
        : `Operacao do iFood recusada pela politica de producao (${error.code}).`,
    retryable: false,
  });
}
