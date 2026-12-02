import { useCallback, useMemo } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../auth/use-auth";
import { api, type ChannelPriceList, type ChannelPriceRow, type IntegrationConnection, type StorefrontConfig } from "../../../lib/api";
import { MAIN_STORE_ID, useBrandLens } from "../../../lib/brand-lens";
import { providerSupportsCatalogPublication } from "../../../lib/catalog-publication-providers";
import { canRunIntegrationOperations } from "../../../lib/integration-ui";
import type { CardapioData } from "../hooks/use-cardapio-data";
import { PRONTIDAO_VAZIA, prontidao, type EntradaDaProntidao, type Prontidao } from "../model/completude";
import { useCasa, type CasaLojaDaLente, type CasaPode } from "./casa-contexto";
import { useCorDaLoja } from "./espelho/use-cor-da-loja";

/*
 * OS DADOS QUE A CASA SOMA AO CARDAPIO (plano 2.3.2, 1.5 e risco R8), sempre
 * com as MESMAS chaves de consulta das telas donas do dado, para as duas
 * dividirem cache e invalidacao:
 *   ["integrations", "connections"]   conexoes (Integracoes), so com settings.manage (a rota
 *                                     exige: services/api/src/auth/route-authority-inventory.spec.ts);
 *   ["storefront-config", branchId]   a configuracao da Loja publica, so com branch.manage;
 *   ["channel-prices", publicId]      preco por canal, sob demanda (product.view e settings.view);
 *   ["ingredients", ...]              a filial tem insumo? (inventory.view);
 *   ["catalog-command-resolutions", publicId, 1]  as alteracoes sem confirmacao de cada iFood
 *                                     (settings.manage e product.view), a mesma do cartao da conexao.
 * O celular nunca le `GET /public/v1/s/:slug` (cada leitura conta visita).
 * Comentario sem acento (catraca de i18n).
 */

export type ConexaoDaCasa = {
  publicId: string;
  provedor: "ifood" | "99food" | "outro";
  /** brandId da conexao (null: a loja principal). */
  loja: string | null;
  /** O canal e a loja, ja traduzidos ("iFood" e "Caserita" na frase `cardapio.casa.conexao.nome`). */
  nome: string;
  /** publica = providerSupportsCatalogPublication(provider) e canRunIntegrationOperations(status). */
  papel: "publica" | "so-pedidos" | "com-erro" | "desconectada";
  /** Ausente = "nao configurada", nunca 0. */
  comissaoBps: number | null;
  comissaoEntregaIfoodBps: number | null;
  taxaPagamentoBps: number | null;
  /** lastSuccessfulSyncAt, senao lastHealthAt. */
  ultimaConversa: string | null;
};

const SEM_CONEXOES: readonly ConexaoDaCasa[] = [];

export function provedorDaConexao(provider: string): ConexaoDaCasa["provedor"] {
  if (provider === "ifood") return "ifood";
  if (provider === "ninetynine-food") return "99food";
  return "outro";
}

/**
 * O papel da conexao para o alcance e para Canais. A que roda e sabe receber
 * o cardapio publica; a que roda sem saber so recebe pedidos; a que nao roda
 * esta com erro (quando o servidor guardou um) ou desconectada.
 */
export function papelDaConexao(conexao: Pick<IntegrationConnection, "provider" | "status" | "lastErrorCode">): ConexaoDaCasa["papel"] {
  if (canRunIntegrationOperations(conexao.status)) {
    return providerSupportsCatalogPublication(conexao.provider) ? "publica" : "so-pedidos";
  }
  return conexao.lastErrorCode ? "com-erro" : "desconectada";
}

function bpsOuNada(valor: number | null | undefined): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

/** A conexao como a casa le. `nomear` monta o nome traduzido (canal e loja). */
export function conexaoDaCasa(
  conexao: IntegrationConnection,
  nomear: (provedor: ConexaoDaCasa["provedor"], loja: string | null, nomeDaConexao: string) => string,
): ConexaoDaCasa {
  const provedor = provedorDaConexao(conexao.provider);
  const loja = conexao.brandId ?? null;
  return {
    publicId: conexao.publicId,
    provedor,
    loja,
    nome: nomear(provedor, loja, conexao.displayName),
    papel: papelDaConexao(conexao),
    comissaoBps: bpsOuNada(conexao.config?.commissionBps),
    comissaoEntregaIfoodBps: bpsOuNada(conexao.config?.commissionBpsIfoodDelivery),
    taxaPagamentoBps: bpsOuNada(conexao.config?.paymentFeeBps),
    ultimaConversa: conexao.lastSuccessfulSyncAt ?? conexao.lastHealthAt ?? null,
  };
}

/**
 * O nome da conexao na casa: o canal e a loja juntos pela frase
 * `cardapio.casa.conexao.nome` (em `juntar`) quando a loja tem nome e o canal
 * e conhecido; senao o nome que a conexao tem em Integracoes, ou o canal.
 */
export function nomeDaConexao(
  conexao: { provedor: ConexaoDaCasa["provedor"]; nomeDaConexao: string; canal: string; nomeDaLoja: string | null },
  juntar: (canal: string, loja: string) => string,
): string {
  if (conexao.nomeDaLoja && conexao.provedor !== "outro") return juntar(conexao.canal, conexao.nomeDaLoja);
  return conexao.nomeDaConexao || conexao.canal;
}

/**
 * As conexoes da filial (a mesma consulta de Integracoes). A rota pede
 * settings.manage (nao settings.view, como o plano supunha): sem ela a casa
 * nem pergunta, e a lista fica vazia (Canais mostra so o atalho).
 */
export function useConexoes({ token, pode }: { token: string | null; pode: Pick<CasaPode, "editarConfig"> }): readonly ConexaoDaCasa[] {
  const { t } = useTranslation();
  const { brands } = useBrandLens();
  const ligado = Boolean(token) && pode.editarConfig;
  const consulta = useQuery({
    queryKey: ["integrations", "connections"],
    queryFn: () => api.integrationConnections(token as string),
    enabled: ligado,
    staleTime: 30_000,
  });
  const dados = consulta.data;
  return useMemo(() => {
    if (!ligado || !dados) return SEM_CONEXOES;
    return dados.map((conexao) =>
      conexaoDaCasa(conexao, (provedor, loja, nomeDaConexaoEmIntegracoes) => {
        const canal =
          provedor === "ifood"
            ? t("cardapio.casa.conexao.canal.ifood")
            : provedor === "99food"
              ? t("cardapio.casa.conexao.canal.noventaENove")
              : nomeDaConexaoEmIntegracoes;
        const nomeDaLoja = brands.find((marca) => marca.id === (loja ?? MAIN_STORE_ID))?.name ?? null;
        return nomeDaConexao({ provedor, nomeDaConexao: nomeDaConexaoEmIntegracoes, canal, nomeDaLoja }, (umCanal, umaLoja) =>
          t("cardapio.casa.conexao.nome", { canal: umCanal, loja: umaLoja }),
        );
      }),
    );
  }, [ligado, dados, brands, t]);
}

/**
 * A configuracao da Loja publica (logo, capa, jeito de mostrar, dias do selo
 * "Novo", categoria em destaque). So leitura e so com branch.manage: sem a
 * permissao, `null` e o celular usa os padroes da loja. Dentro da casa.
 */
export function useConfigDaLoja(): StorefrontConfig | null {
  const { token, user } = useAuth();
  const { pode } = useCasa();
  const branchId = user?.branchId ?? null;
  const ligado = Boolean(token) && pode.marcas;
  const consulta = useQuery({
    queryKey: ["storefront-config", branchId],
    queryFn: ({ signal }) => api.storefront.config(token as string, signal),
    enabled: ligado,
    staleTime: 60_000,
  });
  return ligado ? (consulta.data ?? null) : null;
}

export type PrecosDoCanal = {
  lista: ChannelPriceList | null;
  porProduto: ReadonlyMap<string, ChannelPriceRow>;
  lendo: boolean;
  falhou: boolean;
  /** Releitura explicita depois de gravar (o tempo real nao invalida esta consulta). */
  reler: () => void;
};

/** O preco de cada produto num canal, sob demanda (`publicId` nulo nao le). Dentro da casa. */
export function usePrecosDoCanal(publicId: string | null): PrecosDoCanal {
  const { token } = useAuth();
  const { pode } = useCasa();
  const ligado = Boolean(token && publicId) && pode.ver && pode.verConfig;
  const consulta = useQuery({
    queryKey: ["channel-prices", publicId],
    queryFn: () => api.channelPrices(token as string, publicId as string),
    enabled: ligado,
  });
  const dados = ligado ? consulta.data : undefined;
  const porProduto = useMemo(
    () => new Map<string, ChannelPriceRow>((dados?.products ?? []).map((linha) => [linha.productId, linha])),
    [dados],
  );
  const { refetch } = consulta;
  const reler = useCallback(() => {
    if (ligado) void refetch();
  }, [ligado, refetch]);
  return { lista: dados ?? null, porProduto, lendo: ligado && consulta.isFetching, falhou: ligado && consulta.isError, reler };
}

/** A filial tem insumo cadastrado? Decide se "sem ficha tecnica" conta como falta. */
export function useTemInsumos({ token, pode }: { token: string | null; pode: Pick<CasaPode, "verEstoque"> }): boolean {
  const ligado = Boolean(token) && pode.verEstoque;
  const consulta = useQuery({
    queryKey: ["ingredients", "existe"],
    queryFn: () => api.ingredients(token as string, { limit: 1 }),
    enabled: ligado,
    staleTime: 60_000,
  });
  return ligado && (consulta.data?.total ?? 0) > 0;
}

/**
 * A loja que a lente mostra: o nome do resumo e a cor do celular. A cor e a
 * da marca quando a lente esta numa marca com cor; senao a da filial; senao
 * a padrao da loja (`useCorDaLoja`). A loja principal nunca usa a cor de
 * marca (ela nao tem uma).
 */
export function useLojaDaLente(): CasaLojaDaLente {
  const { t } = useTranslation();
  const lente = useBrandLens();
  const ativaId = lente.activeBrandId;
  const ativa = ativaId
    ? (lente.brands.find((marca) => marca.id === ativaId) ?? (lente.activeBrand?.id === ativaId ? lente.activeBrand : null))
    : null;
  const marca = ativa && ativa.id !== MAIN_STORE_ID ? ativa : null;
  const cor = useCorDaLoja(marca?.accentColor ?? null);
  const todas = lente.enabled && ativaId === null;
  const principal = lente.brands.find((item) => item.id === MAIN_STORE_ID)?.name ?? null;
  const nome = todas ? t("cardapio.casa.todasAsMarcas") : (ativa?.name ?? principal ?? t("cardapio.casa.lojaPrincipal"));
  const corDaLoja = cor?.cor ?? null;
  const tinta = cor?.tinta ?? null;
  return useMemo(
    () => ({ id: ativaId, nome, todas, cor: corDaLoja && tinta ? { cor: corDaLoja, tinta } : null }),
    [ativaId, nome, todas, corDaLoja, tinta],
  );
}

/**
 * O contador de Canais (conceito 3.2) soma as conexoes com erro (esta conta)
 * e as alteracoes sem confirmacao (`useSemConfirmacaoNosCanais`, lidas do
 * nosso banco). Os bloqueios de publicacao ficam de fora: so saem do plano
 * lido ao vivo do iFood, e esse so sai por gesto (plano P7), nunca ao abrir a
 * casa.
 */
export function conexoesComErro(conexoes: readonly Pick<ConexaoDaCasa, "papel">[]): number {
  return conexoes.filter((conexao) => conexao.papel === "com-erro").length;
}

/**
 * Quantas alteracoes do cardapio foram ao iFood e ficaram sem confirmacao,
 * somadas em todas as conexoes do iFood (a primeira pagina de cada uma, a
 * mesma que o cartao da conexao conta). Com a MESMA chave e a mesma leitura
 * do cartao (`["catalog-command-resolutions", publicId, 1]`): os dois dividem
 * cache, e registrar uma resposta em "Sem confirmacao" invalida as duas. So
 * com settings.manage e product.view (a rota pede); sem elas, zero.
 */
export function useSemConfirmacaoNosCanais({
  token,
  pode,
  conexoes,
}: {
  token: string | null;
  pode: Pick<CasaPode, "editarConfig" | "ver">;
  conexoes: readonly ConexaoDaCasa[];
}): number {
  const ligado = Boolean(token) && pode.editarConfig && pode.ver;
  const doIfood = useMemo(() => (ligado ? conexoes.filter((conexao) => conexao.provedor === "ifood") : SEM_CONEXOES), [ligado, conexoes]);
  return useQueries({
    queries: doIfood.map((conexao) => ({
      queryKey: ["catalog-command-resolutions", conexao.publicId, 1],
      queryFn: () => api.catalogUncertainCommands(token as string, conexao.publicId, 1),
      staleTime: 30_000,
    })),
    combine: (leituras) => leituras.reduce((soma, leitura) => soma + (leitura.data?.items.length ?? 0), 0),
  });
}

/** O dado que a conta de prontidao le (o de `useCardapioData`). */
export type DadoDaProntidao = Pick<
  CardapioData,
  "allProducts" | "allCategories" | "stations" | "groupsById" | "views" | "hasData"
> & { lens: Pick<CardapioData["lens"], "activeBrandId"> };

/**
 * A entrada da conta de prontidao. TODOS os produtos e categorias da filial
 * (`allProducts`, `allCategories`), nunca o recorte da marca: a conta recorta
 * pela lente e so assim acha o produto sem categoria dentro de uma marca.
 * Com praca ou grupo ainda chegando a conta mentiria: sem as quatro leituras,
 * nada (null). O contador de Canais soma as conexoes com erro e as alteracoes
 * sem confirmacao (`semConfirmacao`).
 */
export function entradaDaProntidao(
  data: DadoDaProntidao,
  extra: { conexoes: readonly ConexaoDaCasa[]; temInsumos: boolean; nomeDaLente: string; semConfirmacao?: number },
): EntradaDaProntidao | null {
  if (!data.hasData) return null;
  return {
    produtos: data.allProducts,
    categorias: data.allCategories,
    pracas: data.stations,
    gruposPorId: data.groupsById,
    views: data.views,
    lente: { marca: data.lens.activeBrandId, nome: extra.nomeDaLente },
    conexoes: extra.conexoes,
    temInsumos: extra.temInsumos,
    problemasNosCanais: conexoesComErro(extra.conexoes) + (extra.semConfirmacao ?? 0),
  };
}

/**
 * A prontidao do cardapio: uma conta so para o anel do Inicio, a fracao do
 * trilho, os contadores dos destinos e as pendencias (`prontidao()` do
 * modelo). Recalcula so quando o dado muda.
 */
export function useProntidao({
  data,
  conexoes,
  temInsumos,
  nomeDaLente,
  semConfirmacao = 0,
}: {
  data: CardapioData;
  conexoes: readonly ConexaoDaCasa[];
  temInsumos: boolean;
  /** O nome da loja que a lente mostra (as frases dizem "Nao vende na Caserita"). */
  nomeDaLente: string;
  /** As alteracoes sem confirmacao nos iFood (`useSemConfirmacaoNosCanais`). */
  semConfirmacao?: number;
}): Prontidao {
  const { allProducts, allCategories, stations, groupsById, views, lens, hasData } = data;
  const marca = lens.activeBrandId;
  return useMemo(() => {
    const entrada = entradaDaProntidao(
      { allProducts, allCategories, stations, groupsById, views, hasData, lens: { activeBrandId: marca } },
      { conexoes, temInsumos, nomeDaLente, semConfirmacao },
    );
    return entrada ? prontidao(entrada) : PRONTIDAO_VAZIA;
  }, [hasData, allProducts, allCategories, stations, groupsById, views, marca, nomeDaLente, conexoes, temInsumos, semConfirmacao]);
}
