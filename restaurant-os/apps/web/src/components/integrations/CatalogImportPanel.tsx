import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CloudDownload,
  Link2,
  Lock,
  PackageX,
  Pause,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type CatalogImportBlocker,
  type CatalogImportItemPlan,
  type CatalogImportOutcome,
  type CatalogImportPlan,
  type CatalogImportResult,
  type IntegrationConnection,
} from "../../lib/api";
import {
  IMPORT_PLAN_TTL_MS,
  IMPORT_REASON_MAX,
  IMPORT_REASON_MIN,
  canImportCatalog,
  countHousePriceAdoptions,
  countImportedItems,
  countNameMatches,
  hasImportWork,
  importReviewRows,
  isImportPlanExpired,
  needsKitchenStation,
  needsPublishToClaim,
} from "../../lib/catalog-import-ui";
import { canRunIntegrationOperations } from "../../lib/integration-ui";
import { dashboardSectionPath } from "../../lib/dashboard-route";
import { enderecoDoCardapio } from "../../lib/cardapio-entradas";
import { formatCurrency, formatTime } from "../../ui/formatters";

/** Dois nomes cabem em 2 linhas a 360 px; o resto vira "+N" e fica no `title`. */
const MAX_NAMED_SKIPPED_OPTIONS = 2;

/**
 * Opcoes do parceiro que nao entram porque o grupo tambem serve a outra loja.
 *
 * O motivo sai uma vez so, fora das linhas de grupo: a frase inteira numa linha
 * so mede 3 linhas a 360 px, na fonte real, e aviso aqui cabe em 2.
 */
function SkippedSharedOptions({
  rows,
}: {
  rows: CatalogImportPlan["skippedSharedOptions"];
}) {
  const { t } = useTranslation();
  if (!rows?.length) return null;

  const namesByGroup = new Map<string, string[]>();
  for (const { groupName, optionName } of rows) {
    const names = namesByGroup.get(groupName) ?? [];
    if (!names.includes(optionName)) names.push(optionName);
    namesByGroup.set(groupName, names);
  }

  return (
    <div className="catalog-import__band">
      <AlertTriangle size={15} />
      <div>
        {[...namesByGroup].map(([group, names]) => {
          const hidden = names.length - MAX_NAMED_SKIPPED_OPTIONS;
          const named = names.slice(0, MAX_NAMED_SKIPPED_OPTIONS).join(", ");
          return (
            <span key={group} title={names.join(", ")}>
              {t("integrations.center.import.skippedSharedOption", {
                count: names.length,
                group,
                options: hidden > 0 ? `${named} +${hidden}` : named,
              })}
            </span>
          );
        })}
        <span>
          {t("integrations.center.import.skippedSharedWhy", {
            count: namesByGroup.size,
          })}
        </span>
      </div>
    </div>
  );
}

/**
 * Espelho do cardapio do parceiro para o nosso.
 *
 * O gemeo invertido de `CatalogPublicationPanel`, e a assimetria entre os dois
 * e o que esta tela precisa comunicar sem que ninguem tenha que ler codigo:
 *
 * - **publicar** escreve na loja do cliente, item por item, e pode dar certo
 *   pela metade;
 * - **importar** escreve no cardapio da casa, de uma vez so, e ou entra tudo ou
 *   nao entra nada.
 *
 * Os dois riscos que a revisao existe para impedir sao locais e nao aparecem
 * sozinhos: um produto nascer com o preco do marketplace como preco do salao, e
 * um item do parceiro ser casado com o produto errado por semelhanca de nome.
 * Cada um tem faixa propria e reconhecimento proprio.
 */
export function CatalogImportPanel({
  token,
  connection,
  canManageMenu,
  onImported,
}: {
  token: string;
  connection: IntegrationConnection;
  /** menu.manage + product.view — as mesmas que o servidor exige no POST. */
  canManageMenu: boolean;
  onImported: (result: CatalogImportResult) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [confirmCopied, setConfirmCopied] = useState(false);
  const [reason, setReason] = useState("");
  const [houseAck, setHouseAck] = useState(false);
  const [matchAck, setMatchAck] = useState(false);
  const [stationId, setStationId] = useState("");
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const locked = !canRunIntegrationOperations(connection.status);

  /**
   * Pracas de producao da filial.
   *
   * Carregada junto do plano (`enabled: opened`) e nao no render: produto que
   * nasce sem praca cai todo na praca padrao, entao a escolha faz parte da
   * revisao — mas ler a lista so porque alguem abriu a aba Integracoes seria uma
   * consulta por nada.
   */
  const stations = useQuery({
    queryKey: ["integration-catalog-import-stations", connection.publicId],
    queryFn: () => api.kitchenStations(token),
    enabled: opened,
    staleTime: 5 * 60_000,
  });
  const activeStations = useMemo(
    () => (stations.data ?? []).filter((station) => station.isActive),
    [stations.data],
  );

  /**
   * Fora da raiz `["integrations"]` pelo mesmo motivo do preview de publicacao:
   * o pai invalida aquela raiz em testar/sincronizar/reconciliar, e o v5 refaz
   * as queries ativas — cada clique em outro botao dispararia um OAuth mais a
   * paginacao do catalogo no parceiro, que responde 429 e derruba a revisao.
   */
  const plan = useQuery({
    queryKey: ["integration-catalog-import-preview", connection.publicId],
    queryFn: () =>
      api.integrationCatalogImportPreview(token, connection.publicId),
    enabled: opened,
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });

  const runImport = useMutation({
    mutationFn: () =>
      api.importIntegrationCatalog(token, connection.publicId, {
        confirm: confirm.trim(),
        reason,
        planFingerprint: plan.data?.planFingerprint ?? "",
        // Omitido quando vazio: o DTO valida UUID, e string vazia viraria 400
        // no lugar de "a filial nao tem praca para escolher".
        ...(stationId ? { kitchenStationId: stationId } : {}),
      }),
    onSuccess: (result) => {
      // O plano descrevia o cardapio ANTES da escrita. Manter a tabela na tela
      // ofereceria importar de novo o que acabou de entrar.
      setOpened(false);
      queryClient.removeQueries({
        queryKey: ["integration-catalog-import-preview", connection.publicId],
      });
      // O preview de PUBLICACAO tambem envelheceu: os produtos novos mudam o
      // plano dele por completo. Sem esta linha o operador abriria a publicacao
      // e veria o cardapio de antes da importacao.
      queryClient.removeQueries({
        queryKey: ["integration-catalog-preview", connection.publicId],
      });
      setConfirm("");
      setReason("");
      setHouseAck(false);
      setMatchAck(false);
      onImported(result);
    },
  });

  const data = plan.data ?? null;
  const readAt = data ? plan.dataUpdatedAt : 0;

  useEffect(() => {
    if (!opened) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(timer);
  }, [opened]);

  /**
   * Leitura nova descreve outro cardapio: o `confirm` e os reconhecimentos
   * valiam para os numeros anteriores. A justificativa permanece — ela e a
   * intencao do operador, nao uma afirmacao sobre os valores lidos.
   */
  useEffect(() => {
    setConfirm("");
    setHouseAck(false);
    setMatchAck(false);
  }, [readAt]);

  const planExpired = data !== null && isImportPlanExpired(readAt, now);
  const detail = data?.plan ?? null;
  const staleConflict =
    runImport.error instanceof ApiError && runImport.error.status === 409;
  const planUnusable = planExpired || staleConflict;

  const houseAdoptions = countHousePriceAdoptions(detail?.items);
  const nameMatches = countNameMatches(detail?.items);
  const blockers = detail?.blockers ?? [];
  const unchangedCount = detail?.preview.itemsUnchanged ?? 0;
  const pausedCount = detail?.preview.itemsPaused ?? 0;
  const divergences = detail?.preview.channelPriceDivergences ?? 0;
  const stockless = detail?.preview.productsWithoutRecipe ?? 0;
  const work = detail !== null && hasImportWork(detail.items);

  const rows = useMemo(
    () => importReviewRows(detail?.items, { includeUnchanged: showUnchanged }),
    [detail, showUnchanged],
  );

  const canImport = canImportCatalog({
    plan: data,
    publicId: connection.publicId,
    confirm: confirm.trim(),
    reason,
    houseAcknowledged: houseAck,
    matchAcknowledged: matchAck,
    kitchenStationId: stationId,
    stationOptions: activeStations.length,
    pending: runImport.isPending,
    expired: planUnusable,
    locked,
    allowed: canManageMenu,
  });

  const showForm = work && !planUnusable && canManageMenu;
  const askStation = needsKitchenStation({
    items: detail?.items,
    stationOptions: activeStations.length,
  });

  function readPlan() {
    runImport.reset();
    setConfirm("");
    setHouseAck(false);
    setMatchAck(false);
    setNow(Date.now());
    if (opened) {
      void plan.refetch();
      return;
    }
    queryClient.removeQueries({
      queryKey: ["integration-catalog-import-preview", connection.publicId],
    });
    setOpened(true);
  }

  return (
    <section
      className="integration-subpanel catalog-import"
      aria-labelledby="catalog-import-title"
    >
      <header>
        <CloudDownload size={16} />
        <div>
          <strong id="catalog-import-title">
            {t("integrations.center.import.title")}
          </strong>
          <span>{t("integrations.center.import.subtitle")}</span>
        </div>
        <span className="catalog-import__brand">
          {t("integrations.center.import.brandLabel")}
        </span>
      </header>

      {locked ? (
        <div className="catalog-import__band is-locked">
          <Lock size={15} />
          <div>
            <strong>{t("integrations.center.import.lockedTitle")}</strong>
            <span>{t("integrations.center.import.lockedBody")}</span>
          </div>
        </div>
      ) : !opened ? (
        <>
          {!runImport.data && <p>{t("integrations.center.import.intro")}</p>}
          <div className="catalog-import__actions">
            <button className="cust-primary" type="button" onClick={readPlan}>
              <RefreshCw size={14} />{" "}
              {runImport.data
                ? t("integrations.center.import.reviewAgain")
                : t("integrations.center.import.review")}
            </button>
          </div>
        </>
      ) : plan.isPending || plan.isFetching ? (
        // A tabela antiga sai da tela durante a releitura: numeros velhos
        // visiveis enquanto a leitura nova esta em voo convidam a confirmar o
        // retrato que acabou de ser descartado.
        <p role="status">{t("integrations.center.import.reviewing")}</p>
      ) : plan.isError ? (
        <>
          <p role="alert">
            {operatorErrorMessage(
              plan.error,
              t,
              t("integrations.center.import.planError"),
            )}
          </p>
          <div className="catalog-import__actions">
            <button
              className="cust-ghost"
              type="button"
              onClick={() => plan.refetch()}
            >
              {t("integrations.center.import.reloadPlan")}
            </button>
          </div>
        </>
      ) : !data ? null : (
        <>
          <div
            className="catalog-import__preview"
            role="group"
            aria-label={t("integrations.center.import.preview.aria")}
          >
            <span>
              <strong>{data.plan.preview.itemsToCreate}</strong>{" "}
              {t("integrations.center.import.preview.itemsToCreate", {
                count: data.plan.preview.itemsToCreate,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.itemsToComplete}</strong>{" "}
              {t("integrations.center.import.preview.itemsToComplete", {
                count: data.plan.preview.itemsToComplete,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.itemsToLink}</strong>{" "}
              {t("integrations.center.import.preview.itemsToLink", {
                count: data.plan.preview.itemsToLink,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.itemsUnchanged}</strong>{" "}
              {t("integrations.center.import.preview.itemsUnchanged")}
            </span>
            <span>
              <strong>{data.plan.preview.categoriesToCreate}</strong>{" "}
              {t("integrations.center.import.preview.categoriesToCreate", {
                count: data.plan.preview.categoriesToCreate,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.groupsToCreate}</strong>{" "}
              {t("integrations.center.import.preview.groupsToCreate", {
                count: data.plan.preview.groupsToCreate,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.optionsToCreate}</strong>{" "}
              {t("integrations.center.import.preview.optionsToCreate", {
                count: data.plan.preview.optionsToCreate,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.localOnly}</strong>{" "}
              {t("integrations.center.import.preview.localOnly", {
                count: data.plan.preview.localOnly,
              })}
            </span>
          </div>

          <p className="catalog-import__stamp">
            {t("integrations.center.import.readAt", {
              time: formatTime(new Date(readAt).toISOString()),
            })}
          </p>

          {data.plan.sharedCategories?.length ? (
            <div className="catalog-import__band">
              <AlertTriangle size={15} />
              <div>
                <strong>{t("shell.brand.importSharedTitle")}</strong>
                <span>
                  {t("shell.brand.importShared", {
                    names: data.plan.sharedCategories
                      .map((category) => category.name)
                      .join(", "),
                  })}
                </span>
              </div>
            </div>
          ) : null}

          <SkippedSharedOptions rows={data.plan.skippedSharedOptions} />

          {planExpired && (
            <div className="catalog-import__band is-blocker">
              <AlertTriangle size={15} />
              <div>
                <strong>{t("integrations.center.import.expiredTitle")}</strong>
                {/* O numero vem da MESMA constante do gate: prosa com "5"
                    escrito a mao mentiria nos dois idiomas no dia em que o TTL
                    mudasse. */}
                <span>
                  {t("integrations.center.import.expiredBody", {
                    minutes: IMPORT_PLAN_TTL_MS / 60_000,
                  })}
                </span>
                <button className="cust-ghost" type="button" onClick={readPlan}>
                  {t("integrations.center.import.reviewAgain")}
                </button>
              </div>
            </div>
          )}

          {staleConflict && (
            <div className="catalog-import__band is-blocker">
              <AlertTriangle size={15} />
              <div>
                <strong>{t("integrations.center.import.staleTitle")}</strong>
                <span>{t("integrations.center.import.staleBody")}</span>
                <button className="cust-ghost" type="button" onClick={readPlan}>
                  {t("integrations.center.import.reviewAgain")}
                </button>
              </div>
            </div>
          )}

          {blockers.length > 0 && (
            <div className="catalog-import__band is-blocker">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.blockers.title", {
                    count: blockers.length,
                  })}
                </strong>
                {/* Impedimento aqui NAO trava a importacao inteira: ele pula o
                    item. Dizer o contrario faria o operador desistir de trazer
                    99 itens por causa de 1. */}
                <span>{t("integrations.center.import.blockers.body")}</span>
                <ul>
                  {blockers.map((blocker) => (
                    <li key={`${blocker.code}:${blocker.partnerItemId}`}>
                      {t(blockerKey(blocker.code), { name: blocker.name })}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {data.plan.items.length === 0 ? (
            <p>{t("integrations.center.import.emptyPlan")}</p>
          ) : !work ? (
            <div className="catalog-import__band is-clear">
              <Check size={15} />
              <div>
                <strong>{t("integrations.center.import.nothingTitle")}</strong>
                <span>
                  {t("integrations.center.import.nothingBody", {
                    count: unchangedCount,
                  })}
                </span>
              </div>
            </div>
          ) : null}

          {/* ── Risco 1: preco do marketplace virando preco do salao ── */}
          {houseAdoptions > 0 && (
            <div className="catalog-import__band is-house">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.housePrice.title", {
                    count: houseAdoptions,
                  })}
                </strong>
                <span>{t("integrations.center.import.housePrice.body")}</span>
                <a
                  className="catalog-import__link"
                  href={enderecoDoCardapio("produtos")}
                >
                  {t("integrations.center.import.housePrice.fixInMenu")}
                  <ArrowRight size={13} aria-hidden="true" />
                </a>
                {showForm && (
                  <label className="catalog-import__ack">
                    <input
                      type="checkbox"
                      checked={houseAck}
                      onChange={(event) => setHouseAck(event.target.checked)}
                    />
                    <span>
                      {t("integrations.center.import.housePrice.acknowledge")}
                    </span>
                  </label>
                )}
              </div>
            </div>
          )}

          {/* ── Risco 2: casamento por semelhanca de nome ── */}
          {nameMatches > 0 && (
            <div className="catalog-import__band is-risk">
              <Link2 size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.nameMatch.title", {
                    count: nameMatches,
                  })}
                </strong>
                <span>{t("integrations.center.import.nameMatch.body")}</span>
                {showForm && (
                  <label className="catalog-import__ack">
                    <input
                      type="checkbox"
                      checked={matchAck}
                      onChange={(event) => setMatchAck(event.target.checked)}
                    />
                    <span>
                      {t("integrations.center.import.nameMatch.acknowledge")}
                    </span>
                  </label>
                )}
              </div>
            </div>
          )}

          {/* Venda que nao move estoque e o erro mais caro desta tela, porque
              ele e SILENCIOSO: o pedido entra, a cozinha produz, e o insumo
              nunca sai da contagem. A diferenca so aparece no inventario do fim
              do mes, longe demais da causa. Fica logo abaixo do preco da casa —
              os dois sao consequencia de dinheiro, e vem juntos. */}
          {stockless > 0 && (
            <div className="catalog-import__band is-stock">
              <PackageX size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.stockless.title", {
                    count: stockless,
                  })}
                </strong>
                <span>{t("integrations.center.import.stockless.body")}</span>
                <a
                  className="catalog-import__link"
                  href={dashboardSectionPath("inventory")}
                >
                  {t("integrations.center.import.stockless.fixInStock")}
                  <ArrowRight size={13} aria-hidden="true" />
                </a>
              </div>
            </div>
          )}

          {divergences > 0 && (
            <div className="catalog-import__band is-paused">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.divergence.title", {
                    count: divergences,
                  })}
                </strong>
                <span>{t("integrations.center.import.divergence.body")}</span>
              </div>
            </div>
          )}

          {pausedCount > 0 && (
            <div className="catalog-import__band is-paused">
              <Pause size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.paused.title", {
                    count: pausedCount,
                  })}
                </strong>
                <span>{t("integrations.center.import.paused.body")}</span>
              </div>
            </div>
          )}

          {data.itemsOverCap > 0 && (
            <div className="catalog-import__band is-risk">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.overCap.title", {
                    count: data.itemsOverCap,
                  })}
                </strong>
                {/* O limite mostrado e DERIVADO dos numeros do plano: prosa com
                    o teto escrito a mao mentiria no dia em que o servidor
                    mudasse o valor. */}
                <span>
                  {t("integrations.center.import.overCap.body", {
                    limit:
                      data.plan.preview.itemsToCreate +
                      data.plan.preview.itemsToComplete +
                      data.plan.preview.itemsToLink -
                      data.itemsOverCap,
                  })}
                </span>
              </div>
            </div>
          )}

          {data.plan.items.length > 0 && (
            <div className="catalog-import__items">
              <div className="catalog-import__itemsHead">
                <strong>{t("integrations.center.import.items.title")}</strong>
                {unchangedCount > 0 && (
                  <button
                    className="cust-ghost"
                    type="button"
                    aria-pressed={showUnchanged}
                    onClick={() => setShowUnchanged((current) => !current)}
                  >
                    {showUnchanged
                      ? t("integrations.center.import.items.hideUnchanged", {
                          count: unchangedCount,
                        })
                      : t("integrations.center.import.items.showUnchanged", {
                          count: unchangedCount,
                        })}
                  </button>
                )}
              </div>
              {/* Com tudo sem mudanca e o filtro fechado nao sobra linha: o
                  cabecalho sozinho parece uma lista que falhou em carregar. */}
              <div
                className="catalog-import__tableWrap"
                hidden={rows.length === 0}
              >
                <table className="catalog-import__table">
                  <caption className="catalog-import__caption">
                    {t("integrations.center.import.items.aria")}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">
                        {t("integrations.center.import.items.colProduct")}
                      </th>
                      <th scope="col">
                        {t("integrations.center.import.items.colAction")}
                      </th>
                      <th scope="col">
                        {t("integrations.center.import.items.colPartnerPrice")}
                      </th>
                      <th scope="col">
                        {t("integrations.center.import.items.colHousePrice")}
                      </th>
                      <th scope="col">
                        {t("integrations.center.import.items.colStatus")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(
                      ({
                        item,
                        localHouseCents,
                        channelDivergence,
                        groups,
                        options,
                        fills,
                      }) => (
                        <tr
                          key={item.partnerItemId}
                          className={`catalog-import__row is-${item.action.toLowerCase()}`}
                        >
                          <td>
                            <span className="catalog-import__cellLabel">
                              {t("integrations.center.import.items.colProduct")}
                            </span>
                            <strong>{item.name}</strong>
                            <small>
                              {item.categoryName ??
                                t("integrations.center.import.items.noCategory")}
                            </small>
                            {item.matchedBy && (
                              <span
                                className={`catalog-import__match is-${item.matchedBy.toLowerCase()}`}
                              >
                                {t(matchKey(item.matchedBy))}
                              </span>
                            )}
                            {/* O que sera PREENCHIDO, campo a campo. Sem isto
                                "Completar" nao diz o que muda, e o operador nao
                                tem como saber que a descricao dele fica. */}
                            {fills.length > 0 && (
                              <span className="catalog-import__fills">
                                {fills
                                  .map((fill) => t(fillKey(fill)))
                                  .join(" · ")}
                              </span>
                            )}
                            {groups > 0 && (
                              <span className="catalog-import__extras">
                                {t("integrations.center.import.items.groupsBadge", {
                                  count: groups,
                                })}
                                {options > 0 && (
                                  <>
                                    {" · "}
                                    {t(
                                      "integrations.center.import.items.optionsBadge",
                                      { count: options },
                                    )}
                                  </>
                                )}
                              </span>
                            )}
                          </td>
                          <td>
                            <span className="catalog-import__cellLabel">
                              {t("integrations.center.import.items.colAction")}
                            </span>
                            {t(actionKey(item.action))}
                          </td>
                          <td>
                            <span className="catalog-import__cellLabel">
                              {t(
                                "integrations.center.import.items.colPartnerPrice",
                              )}
                            </span>
                            <strong>
                              {formatCurrency(item.partnerPriceCents)}
                            </strong>
                            {channelDivergence && (
                              <small className="catalog-import__diverges">
                                {t("integrations.center.import.items.channelKept", {
                                  amount: formatCurrency(
                                    channelDivergence.localCents,
                                  ),
                                })}
                              </small>
                            )}
                          </td>
                          <td>
                            <span className="catalog-import__cellLabel">
                              {t(
                                "integrations.center.import.items.colHousePrice",
                              )}
                            </span>
                            {item.action === "CREATE" ? (
                              <span className="catalog-import__newHouse">
                                {formatCurrency(
                                  item.housePriceCents ?? item.partnerPriceCents,
                                )}
                              </span>
                            ) : localHouseCents === null ? (
                              t("integrations.center.import.items.houseKept")
                            ) : (
                              formatCurrency(localHouseCents)
                            )}
                          </td>
                          <td>
                            <span className="catalog-import__cellLabel">
                              {t("integrations.center.import.items.colStatus")}
                            </span>
                            {item.isAvailable ? (
                              t("integrations.center.import.items.statusAvailable")
                            ) : (
                              <strong className="catalog-import__paused">
                                {t("integrations.center.import.items.statusPaused")}
                              </strong>
                            )}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {data.plan.localOnly.length > 0 && (
            <div className="catalog-import__band is-orphans">
              <AlertTriangle size={15} />
              <div>
                <strong>{t("integrations.center.import.localOnly.title")}</strong>
                <span>
                  {t("integrations.center.import.localOnly.body", {
                    count: data.plan.localOnly.length,
                  })}
                </span>
                {/* Sem esta frase o operador supoe que importar sincroniza nos
                    dois sentidos e vai procurar por que o produto daqui nao
                    apareceu no iFood. */}
                <span>{t("integrations.center.import.localOnly.keepNotice")}</span>
                <ul>
                  {data.plan.localOnly.slice(0, 12).map((product) => (
                    <li key={product.localProductId}>
                      {product.name} · {formatCurrency(product.priceCents)}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {work && !planUnusable && !canManageMenu && (
            <div className="catalog-import__band is-locked">
              <Lock size={15} />
              <div>
                <strong>
                  {t("integrations.center.import.permissionTitle")}
                </strong>
                <span>{t("integrations.center.import.permissionBody")}</span>
              </div>
            </div>
          )}

          {/* Praca de producao dos produtos que NASCEM. Fica FORA do bloco de
              confirmacao e antes dele: nao e uma tranca contra erro, e um dado
              que falta — e sem ele o cardapio importado aceita pedido do iFood
              sem mandar nada para a cozinha. */}
          {showForm && askStation && (
            <div className="catalog-import__station">
              <label>
                {t("integrations.center.import.station.label")}
                <select
                  value={stationId}
                  onChange={(event) => setStationId(event.target.value)}
                >
                  <option value="">
                    {t("integrations.center.import.station.placeholder")}
                  </option>
                  {activeStations.map((station) => (
                    <option key={station.id} value={station.id}>
                      {station.name}
                    </option>
                  ))}
                </select>
              </label>
              <span>{t("integrations.center.import.station.help")}</span>
            </div>
          )}

          {/* Filial sem praca cadastrada: nao ha o que escolher e o botao nao
              trava — mas o operador precisa saber que os produtos vao nascer
              sem roteamento de producao, ou vai descobrir no primeiro pedido
              que a cozinha nao recebeu. */}
          {showForm &&
            activeStations.length === 0 &&
            (detail?.preview.itemsToCreate ?? 0) > 0 && (
              <div className="catalog-import__band is-risk">
                <AlertTriangle size={15} />
                <div>
                  <strong>
                    {t("integrations.center.import.station.noneTitle")}
                  </strong>
                  <span>
                    {t("integrations.center.import.station.noneBody")}
                  </span>
                  <a
                    className="catalog-import__link"
                    href={enderecoDoCardapio("producao")}
                  >
                    {t("integrations.center.import.station.openProduction")}
                    <ArrowRight size={13} aria-hidden="true" />
                  </a>
                </div>
              </div>
            )}

          {showForm && (
            <div className="catalog-import__confirm">
              {/* O valor esperado SELECIONAVEL, com botao de copiar — mesma
                  razao do gate de publicacao: datilografar 36 caracteres nao e
                  seguranca, e copiar-e-colar ainda e uma decisao. */}
              <div className="catalog-import__confirm-source">
                <span>
                  {t("integrations.center.import.confirmSourceLabel")}
                </span>
                <code>{connection.publicId}</code>
                <button
                  type="button"
                  className="cust-ghost"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(connection.publicId)
                      .then(() => setConfirmCopied(true))
                      .catch(() => {
                        // Clipboard bloqueado (http sem contexto seguro): o
                        // <code> continua selecionavel.
                      });
                  }}
                >
                  {confirmCopied
                    ? t("integrations.center.import.confirmCopied")
                    : t("integrations.center.import.confirmCopy")}
                </button>
              </div>
              <label>
                {t("integrations.center.import.confirmPublicId")}
                <input
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  placeholder={connection.publicId}
                />
              </label>
              {confirm.trim().length > 0 &&
                confirm.trim() !== connection.publicId && (
                  <p className="catalog-import__confirm-mismatch" role="status">
                    {t("integrations.center.import.confirmMismatch")}
                  </p>
                )}
              <label>
                {t("integrations.center.auditReason")}
                <textarea
                  value={reason}
                  minLength={IMPORT_REASON_MIN}
                  maxLength={IMPORT_REASON_MAX}
                  rows={3}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              {runImport.isError && !staleConflict && (
                <p role="alert">
                  {operatorErrorMessage(
                    runImport.error,
                    t,
                    t("integrations.center.import.importError"),
                  )}
                </p>
              )}
              <button
                className="cust-primary"
                type="button"
                onClick={() => runImport.mutate()}
                disabled={!canImport}
              >
                <CloudDownload size={14} />{" "}
                {runImport.isPending
                  ? t("integrations.center.import.importing")
                  : t("integrations.center.import.import")}
              </button>
            </div>
          )}
        </>
      )}

      {runImport.data && <ImportResult result={runImport.data} />}
    </section>
  );
}

/**
 * Relatorio da importacao.
 *
 * Nao ha "falha parcial" para relatar — a transacao e atomica. O que existe e
 * um PASSO SEGUINTE, e ele e a informacao mais importante da tela: enquanto
 * `claimPending` for maior que zero, os itens estao vinculados mas o parceiro
 * ainda nao carrega o nosso codigo, e so a publicacao carimba.
 */
function ImportResult({ result }: { result: CatalogImportResult }) {
  const { t } = useTranslation();
  const touched = countImportedItems(result.summary);
  return (
    <div className="catalog-import__result is-ok" role="status">
      <strong>{t("integrations.center.import.result.title")}</strong>
      <span>
        {t("integrations.center.import.result.created", {
          count: result.summary.created,
        })}
        {" · "}
        {t("integrations.center.import.result.completed", {
          count: result.summary.completed,
        })}
        {" · "}
        {t("integrations.center.import.result.linked", {
          count: result.summary.linked,
        })}
      </span>
      <p>
        {t("integrations.center.import.result.summary", {
          count: touched,
          categories: result.summary.categoriesCreated,
          groups: result.summary.groupsCreated,
        })}
      </p>
      {result.summary.skipped > 0 && (
        <p>
          {t("integrations.center.import.result.skipped", {
            count: result.summary.skipped,
          })}
        </p>
      )}
      {needsPublishToClaim(result) && (
        <div className="catalog-import__claim">
          <Plus size={14} aria-hidden="true" />
          <div>
            <strong>
              {t("integrations.center.import.result.claim.title", {
                count: result.claimPending,
              })}
            </strong>
            <span>{t("integrations.center.import.result.claim.body")}</span>
          </div>
        </div>
      )}
      <ul>
        {result.items.slice(0, 50).map((entry) => (
          <li
            key={entry.partnerItemId}
            className={`is-${entry.outcome.toLowerCase()}`}
          >
            <strong>{entry.name}</strong>
            <em>{t(outcomeKey(entry.outcome))}</em>
          </li>
        ))}
      </ul>
    </div>
  );
}

function actionKey(action: CatalogImportItemPlan["action"]) {
  return (
    {
      CREATE: "integrations.center.import.items.action.create",
      COMPLETE: "integrations.center.import.items.action.complete",
      LINK: "integrations.center.import.items.action.link",
      UNCHANGED: "integrations.center.import.items.action.unchanged",
    } as const
  )[action];
}

function matchKey(source: NonNullable<CatalogImportItemPlan["matchedBy"]>) {
  return (
    {
      EXTERNAL_CODE: "integrations.center.import.items.match.externalCode",
      MAPPING: "integrations.center.import.items.match.mapping",
      NAME: "integrations.center.import.items.match.name",
    } as const
  )[source];
}

function fillKey(fill: CatalogImportItemPlan["fills"][number]) {
  return (
    {
      CATEGORY: "integrations.center.import.items.fill.category",
      DESCRIPTION: "integrations.center.import.items.fill.description",
      IMAGE: "integrations.center.import.items.fill.image",
      CHANNEL_PRICE: "integrations.center.import.items.fill.channelPrice",
    } as const
  )[fill];
}

/** Mapa TOTAL sobre o vocabulario do SERVIDOR: chave faltando viraria rotulo vazio. */
function outcomeKey(outcome: CatalogImportOutcome) {
  return (
    {
      CREATED: "integrations.center.import.result.outcome.created",
      COMPLETED: "integrations.center.import.result.outcome.completed",
      LINKED: "integrations.center.import.result.outcome.linked",
      UNCHANGED: "integrations.center.import.result.outcome.unchanged",
      SKIPPED: "integrations.center.import.result.outcome.skipped",
    } as const
  )[outcome];
}

function blockerKey(code: CatalogImportBlocker["code"]) {
  return (
    {
      PARTNER_ITEM_WITHOUT_NAME:
        "integrations.center.import.blockers.withoutName",
      PARTNER_ITEM_INVALID_PRICE:
        "integrations.center.import.blockers.invalidPrice",
      DUPLICATE_PARTNER_NAME: "integrations.center.import.blockers.duplicateName",
    } as const
  )[code];
}
