import { ApiError } from "./api-error.ts";
import { serverErrorCode } from "./operator-error.ts";

/**
 * "Verificar acesso" que FALHOU: o codigo da recusa do parceiro, ou null.
 *
 * A rota `POST /integrations/connections/:publicId/test` responde a recusa
 * do adapter (IFOOD_MERCHANT_NOT_OWNED, IFOOD_MERCHANT_PROBE_FAILED,
 * IFOOD_MERCHANT_NOT_AUTHORIZED e, desde 26/09, IFOOD_MERCHANT_MODULE_REFUSED:
 * o token saiu, mas o iFood nao liberou a consulta de lojas) como **502 com
 * `{code, message, retryable}`** — a mesma forma da
 * importacao e da publicacao de catalogo. Antes da tarefa 356 (26/09) ela caia
 * no 500 generico, o painel dizia "servico indisponivel" e o codigo so
 * aparecia depois, em `lastErrorCode`, quando a lista era relida.
 *
 * So o 502 e recusa do PARCEIRO. Um 400 (`INTEGRATION_CONNECTION_INACTIVE`),
 * um 409 (a conexao mudou durante o teste) ou um 403 tambem trazem `code`,
 * mas nao dizem nada sobre o acesso a loja: esses continuam com o tradutor
 * geral (`operatorErrorMessage`), que le a frase do servidor.
 */
export function accessCheckRefusalCode(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.status !== 502) return null;
  return serverErrorCode(error);
}
