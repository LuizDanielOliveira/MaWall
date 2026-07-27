/**
 * Contrato do token de acesso, num lugar só.
 *
 * Antes, `verifyAsync` era chamado apenas com `{ secret }` em dois pontos
 * independentes (`jwt-auth.guard.ts` e `realtime.gateway.ts`). Faltavam três
 * travas:
 *
 * 1. `algorithms` — sem a lista, o mesmo segredo aceita HS256, HS384 e HS512.
 *    (`alg: none` já era recusado pelo jsonwebtoken por haver segredo, mas
 *    depender disso é depender de um detalhe da biblioteca.)
 * 2. `issuer` / `audience` — sem eles, qualquer token assinado com
 *    `JWT_ACCESS_SECRET` por outro processo que compartilhe o segredo (worker,
 *    script de migração, ambiente de staging mal isolado) é aceito como sessão
 *    de usuário desta API.
 *
 * Assinatura e verificação leem daqui, então não há como divergirem.
 */
export const JWT_ALGORITHM = 'HS256' as const;
export const JWT_ISSUER = 'restaurant-os/api' as const;
export const JWT_AUDIENCE = 'restaurant-os/app' as const;
