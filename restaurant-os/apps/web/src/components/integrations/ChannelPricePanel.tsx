import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eraser, Home, RefreshCw, Store, Tag } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type ChannelPriceRow,
  type IntegrationConnection,
} from "../../lib/api";
import {
  canClearChannelPrice,
  canDecideChannelPrice,
  channelPriceErrorKey,
  channelPriceNeedsAttention,
  channelPriceRows,
  countUsingHousePrice,
  isChannelPriceDirty,
  isChannelPriceRowSellable,
  type ChannelPriceFilter,
} from "../../lib/channel-price-ui";
/*
 * O parser de dinheiro e o CANONICO do produto, e nao um proprio desta tela.
 *
 * `parseMoneyInput` ja aplica a regionalizacao ativa, o mesmo teto
 * `MAX_MONEY_INPUT_CENTS` que o DTO do servidor impoe, e devolve `EMPTY` para
 * campo vazio em vez de zero — que e literalmente a regra que este painel
 * existe para defender. Um parser proprio aqui seria um segundo lugar onde essa
 * regra pode divergir.
 */
import {
  formatCurrency,
  formatDate,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../ui/formatters";

/**
 * O preco que o cliente DESTE canal paga.
 *
 * O modelo existia com UM escritor (a importacao do iFood) e nenhuma rota: quem
 * nao importou o cardapio do parceiro publicava o preco do SALAO num canal que
 * cobra comissao, e nao havia tela onde corrigir. Este painel e a tela.
 *
 * A REGRA QUE ESTA TELA NAO PODE VIOLAR, e por que ela tem dois botoes:
 *
 *   apagar NAO e gravar zero.
 *
 * Ausencia de linha significa "publique o preco da casa"; zero e um preco que
 * alguem decidiu (brinde). Um campo so, com "vazio volta ao normal", seria mais
 * simples de usar e transformaria todo brinde num preco cheio no dia em que
 * alguem limpasse o campo sem querer. Por isso `Gravar` e `Apagar` sao acoes
 * separadas, e o campo vazio nao faz nada.
 */
export function ChannelPricePanel({
  token,
  connection,
  canManageMenu,
}: {
  token: string;
  connection: IntegrationConnection;
  /** menu.manage + product.view — as mesmas que o servidor exige no PUT/DELETE. */
  canManageMenu: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ChannelPriceFilter>("all");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);

  const queryKey = ["channel-prices", connection.publicId];

  /**
   * Consulta LOCAL — le o nosso banco, nao o parceiro. Ao contrario dos previews
   * de importacao e publicacao, esta nao custa OAuth nem paginacao na Merchant
   * API, entao pode viver na raiz de cache normal e revalidar sem medo.
   */
  const list = useQuery({
    queryKey,
    queryFn: () => api.channelPrices(token, connection.publicId),
    staleTime: 30_000,
  });

  const rows = useMemo(
    () => channelPriceRows(list.data?.products, { search, filter }),
    [list.data?.products, search, filter],
  );

  /**
   * Recontado da lista e nao lido de `summary.usingHousePrice`: depois de
   * gravar, o resumo do servidor e a lista na tela divergem por um instante, e
   * o numero do topo nao pode discordar do que o operador conta logo abaixo.
   */
  const usingHouse = countUsingHousePrice(list.data?.products);

  const decisionsAllowed =
    canManageMenu && canDecideChannelPrice(connection.status);

  function reportError(error: unknown) {
    const key = channelPriceErrorKey(error);
    setFeedback({
      tone: "error",
      text: t(`integrations.center.channelPrice.errors.${key}`),
    });
    // Corrida (404/409) significa que outro operador mexeu nesta linha: reler e
    // a unica resposta honesta, senao a tela continua mostrando o estado velho.
    void queryClient.invalidateQueries({ queryKey });
  }

  const save = useMutation({
    mutationFn: ({
      productId,
      priceCents,
    }: {
      productId: string;
      priceCents: number;
    }) =>
      api.setChannelPrice(token, connection.publicId, productId, {
        priceCents,
      }),
    onSuccess: (_row, variables) => {
      setDrafts((current) => {
        const next = { ...current };
        delete next[variables.productId];
        return next;
      });
      setFeedback({
        tone: "ok",
        text: t("integrations.center.channelPrice.feedback.saved"),
      });
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: reportError,
  });

  const clear = useMutation({
    mutationFn: (productId: string) =>
      api.clearChannelPrice(token, connection.publicId, productId),
    onSuccess: (_row, productId) => {
      setDrafts((current) => {
        const next = { ...current };
        delete next[productId];
        return next;
      });
      setFeedback({
        tone: "ok",
        text: t("integrations.center.channelPrice.feedback.cleared"),
      });
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: reportError,
  });

  const busy = save.isPending || clear.isPending;

  /** O texto do campo: o rascunho quando existe, senao a decisao gravada. */
  function draftText(row: ChannelPriceRow) {
    const draft = drafts[row.productId];
    if (draft !== undefined) return draft;
    return row.channelPriceCents === null
      ? ""
      : formatCurrency(row.channelPriceCents);
  }

  function submit(row: ChannelPriceRow) {
    const parsed = parseMoneyInput(draftText(row));
    if (!parsed.ok) {
      // Mensagem do catalogo COMUM de dinheiro: as frases ja existem e ja sao
      // as mesmas de todo outro campo de preco do produto.
      setFeedback({ tone: "error", text: t(moneyInputErrorKey(parsed.code)) });
      return;
    }
    save.mutate({ productId: row.productId, priceCents: parsed.cents });
  }

  return (
    <section
      className="integration-subpanel channel-price"
      aria-labelledby="channel-price-title"
    >
      <header className="channel-price__head">
        <h3 id="channel-price-title">
          <Tag size={16} aria-hidden="true" />
          {t("integrations.center.channelPrice.title")}
        </h3>
        <p>
          {t("integrations.center.channelPrice.subtitle", {
            channel: connection.displayName,
          })}
        </p>
      </header>

      {/* A frase que separa as duas acoes. Nao e decoracao: e a unica coisa na
          tela que explica por que existem dois botoes, e sem ela o operador
          usaria "gravar zero" para limpar. */}
      <p className="channel-price__rule">
        {t("integrations.center.channelPrice.rule")}
      </p>

      {!canManageMenu && (
        <p className="channel-price__band is-locked" role="status">
          {t("integrations.center.channelPrice.noPermission")}
        </p>
      )}

      {canManageMenu && !canDecideChannelPrice(connection.status) && (
        <p className="channel-price__band is-locked" role="status">
          {t("integrations.center.channelPrice.disconnected")}
        </p>
      )}

      {list.isLoading ? (
        <p role="status">{t("integrations.center.channelPrice.loading")}</p>
      ) : list.isError ? (
        <button
          className="cust-ghost"
          type="button"
          onClick={() => void list.refetch()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {t("integrations.center.channelPrice.reload")}
        </button>
      ) : (
        <>
          <div className="channel-price__summary">
            <span>
              {t("integrations.center.channelPrice.summary.products", {
                count: list.data?.summary.products ?? 0,
              })}
            </span>
            <span className={usingHouse > 0 ? "is-attention" : ""}>
              {t("integrations.center.channelPrice.summary.usingHouse", {
                count: usingHouse,
              })}
            </span>
          </div>

          <div className="channel-price__filters">
            <label>
              <span>{t("integrations.center.channelPrice.searchLabel")}</span>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t(
                  "integrations.center.channelPrice.searchPlaceholder",
                )}
              />
            </label>
            <div
              className="channel-price__tabs"
              role="group"
              aria-label={t("integrations.center.channelPrice.filterAria")}
            >
              {(["all", "house", "channel"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={filter === value ? "is-active" : ""}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {t(`integrations.center.channelPrice.filters.${value}`)}
                </button>
              ))}
            </div>
          </div>

          {feedback && (
            <p
              className={`channel-price__band ${
                feedback.tone === "ok" ? "is-ok" : "is-error"
              }`}
              role={feedback.tone === "ok" ? "status" : "alert"}
            >
              {feedback.text}
            </p>
          )}

          {rows.length === 0 ? (
            <p role="status">{t("integrations.center.channelPrice.empty")}</p>
          ) : (
            <div className="channel-price__tableWrap">
              <table className="channel-price__table">
                <caption className="channel-price__caption">
                  {t("integrations.center.channelPrice.caption")}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">
                      {t("integrations.center.channelPrice.col.product")}
                    </th>
                    <th scope="col">
                      {t("integrations.center.channelPrice.col.house")}
                    </th>
                    <th scope="col">
                      {t("integrations.center.channelPrice.col.published")}
                    </th>
                    <th scope="col">
                      {t("integrations.center.channelPrice.col.decision")}
                    </th>
                    <th scope="col">
                      {t("integrations.center.channelPrice.col.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const parsed = parseMoneyInput(draftText(row));
                    const dirty =
                      parsed.ok && isChannelPriceDirty(row, parsed.cents);
                    const clearable = canClearChannelPrice(row);
                    return (
                      <tr
                        key={row.productId}
                        className={
                          channelPriceNeedsAttention(row) ? "is-house" : ""
                        }
                      >
                        <td>
                          <strong>{row.name}</strong>
                          <small>
                            {row.categoryName ??
                              t(
                                "integrations.center.channelPrice.noCategory",
                              )}
                          </small>
                          {!isChannelPriceRowSellable(row) && (
                            <small className="channel-price__paused">
                              {t("integrations.center.channelPrice.notSellable")}
                            </small>
                          )}
                        </td>
                        <td>
                          <span className="channel-price__cellLabel">
                            <Home size={12} aria-hidden="true" />
                            {t("integrations.center.channelPrice.col.house")}
                          </span>
                          {formatCurrency(row.housePriceCents)}
                        </td>
                        <td>
                          <span className="channel-price__cellLabel">
                            <Store size={12} aria-hidden="true" />
                            {t("integrations.center.channelPrice.col.published")}
                          </span>
                          <strong>
                            {formatCurrency(row.publishedPriceCents)}
                          </strong>
                          {/* A ORIGEM ao lado do numero. Sem ela, duas linhas
                              mostrando "R$ 32,00" sao indistinguiveis: uma
                              porque alguem decidiu, a outra porque o preco do
                              salao esta vazando com a comissao dentro. */}
                          <small
                            className={
                              row.priceSource === "HOUSE_PRICE"
                                ? "channel-price__source is-house"
                                : "channel-price__source"
                            }
                          >
                            {t(
                              `integrations.center.channelPrice.source.${row.priceSource}`,
                            )}
                          </small>
                        </td>
                        <td>
                          <label className="channel-price__input">
                            <span className="channel-price__cellLabel">
                              {t(
                                "integrations.center.channelPrice.col.decision",
                              )}
                            </span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={draftText(row)}
                              disabled={!decisionsAllowed || busy}
                              aria-label={t(
                                "integrations.center.channelPrice.inputAria",
                                { product: row.name },
                              )}
                              placeholder={t(
                                "integrations.center.channelPrice.inputPlaceholder",
                              )}
                              onChange={(event) =>
                                setDrafts((current) => ({
                                  ...current,
                                  [row.productId]: event.target.value,
                                }))
                              }
                            />
                          </label>
                          {row.decidedAt && (
                            <small>
                              {/* `formatDate` e nao `toLocaleDateString()`: o
                                  fuso e o locale desta tela vem da
                                  regionalizacao da FILIAL, e o do navegador e
                                  o de quem esta olhando. Uma decisao de preco
                                  tomada as 21h de Manaus aparece com a data do
                                  dia seguinte para quem abre a tela em Lisboa,
                                  e o contrato de regionalizacao existe
                                  exatamente para isso. */}
                              {t("integrations.center.channelPrice.decidedAt", {
                                date: formatDate(row.decidedAt),
                              })}
                            </small>
                          )}
                        </td>
                        <td className="channel-price__actions">
                          <button
                            type="button"
                            className="cust-primary"
                            disabled={!decisionsAllowed || busy || !dirty}
                            onClick={() => submit(row)}
                          >
                            {t("integrations.center.channelPrice.save")}
                          </button>
                          {/* SEGUNDO BOTAO, e nao "gravar vazio". Apagar
                              devolve a linha ao preco da casa; gravar zero
                              cria um brinde. As duas acoes existem no servidor
                              e precisam existir aqui. */}
                          <button
                            type="button"
                            className="cust-ghost"
                            disabled={!canManageMenu || busy || !clearable}
                            title={t(
                              "integrations.center.channelPrice.clearHint",
                            )}
                            onClick={() => clear.mutate(row.productId)}
                          >
                            <Eraser size={13} aria-hidden="true" />
                            {t("integrations.center.channelPrice.clear")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
