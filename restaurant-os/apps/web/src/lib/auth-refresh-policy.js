/**
 * So uma rejeicao de autenticacao prova que o refresh deixou de ser valido.
 * Rede indisponivel, 403 de CSRF/configuracao e 5xx sao falhas recuperaveis e
 * nao devem expulsar o operador nem ser rotuladas como sessao expirada.
 */
export function shouldEndSessionAfterRefreshFailure(status) {
  return status === 401;
}
