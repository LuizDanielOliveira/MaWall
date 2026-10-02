import { PUBLIC_READ, publicRequest } from "./api.ts";
import {
  branchesResponseV1,
  type StoreBranchSummary,
} from "./public-response-schemas.ts";
import { publicCouponsSchema, type PublicCoupon } from './state/public-coupons.ts';

/**
 * AS ROTAS NOVAS DO CATALOGO (Loja App v5, onda 0 — 29/09/2026).
 *
 * `api.ts` e o contrato das sete rotas de sempre e carrega a fatia congelada
 * de pagamento (§4.1 do plano) — cada linha nova la e uma linha a mais para o
 * revisor do trilho conferir. As rotas que a v5 acrescenta ao CATALOGO
 * (filiais irmas, lista de cupons, mesa por QR — §3.2) moram aqui, num modulo
 * que a Home importa de forma preguicosa junto com a tela que as usa, e que
 * passa pela MESMA porta de transporte (`publicRequest`, `PUBLIC_READ`): teto
 * de tempo, `accept` sem forcar `content-type`, `credentials: "omit"`,
 * `ShopError` com o `code` do corpo, schema por resposta.
 *
 * ESQUELETO DE PROPOSITO. Hoje so `branches()` existe, e a rota dela AINDA
 * NAO EXISTE no servidor (nasce na onda 1b, `public-catalog.controller.ts`):
 * este modulo compila, e testado pelo schema, e NAO E IMPORTADO por `App`.
 * Quem o importar primeiro e o seletor de filiais da onda 2a (S1) — e ai a
 * chamada so acontece quando `store.capabilities.branches` for verdadeiro,
 * que e a regra "ausente = desligado" do resto da loja. `coupons()` e
 * `table()` entram nas ondas que criam as telas delas, no mesmo formato.
 *
 * NUNCA `Authorization` nas leituras cacheaveis: estas rotas tem ETag e um
 * cabecalho de sessao numa resposta com cache e a receita do vazamento entre
 * clientes (S-21). A UNICA excecao e `couponsForAccount` (02/10/2026): a lista
 * de cupons lida pela conta traz a elegibilidade DELA, e por isso viaja com
 * `cache: "no-store"` de um lado e volta `private, no-store` do outro — nunca
 * pelo mesmo cache da lista anonima. Ela mora aqui, e nao em `api-customer`,
 * so para continuar no pedaco preguicoso da tela de cupons.
 */

export type { StoreBranchSummary };
export type { PublicCoupon };

export const apiCatalog = {
  /** Anonymous, cacheable catalog; no customer session or code validation. */
  coupons: (slug: string, options?: { signal?: AbortSignal }) =>
    publicRequest<{ coupons: PublicCoupon[] }>(
      `/s/${encodeURIComponent(slug)}/coupons`, undefined,
      { ...PUBLIC_READ, ...options, schema: publicCouponsSchema },
    ),
  /** The same catalog read by the signed-in customer: adds per-account eligibility, never cached. */
  couponsForAccount: (slug: string, token: string, options?: { signal?: AbortSignal }) =>
    publicRequest<{ coupons: PublicCoupon[] }>(
      `/s/${encodeURIComponent(slug)}/coupons`,
      { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' },
      { ...PUBLIC_READ, ...options, schema: publicCouponsSchema },
    ),
  /**
   * As filiais irmas de `slug` (D13): mesma rede, pedido online ligado, slug
   * ativo. O servidor devolve so o que a pilula precisa — e coordenadas so
   * quando a filial escolheu publica-las (S-15). Leitura pura: repete uma vez
   * em falha de rede/tempo, como `api.store`.
   */
  branches: (slug: string, options?: { signal?: AbortSignal }) =>
    publicRequest<{ branches: StoreBranchSummary[] }>(
      `/s/${encodeURIComponent(slug)}/branches`,
      undefined,
      { ...PUBLIC_READ, ...options, schema: branchesResponseV1 },
    ),
};
