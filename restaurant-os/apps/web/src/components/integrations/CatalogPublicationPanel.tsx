import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ClipboardList,
  CloudUpload,
  Image as ImageIcon,
  Lock,
  Pause,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  api,
  type CatalogPublicationBlocker,
  type CatalogPublicationItemPlan,
  type CatalogPublicationOutcome,
  type CatalogPublicationRejectionKey,
  type CatalogPublicationResult,
  type IntegrationConnection,
} from "../../lib/api";
import {
  CATALOG_PLAN_TTL_MS,
  CATALOG_REASON_MAX,
  CATALOG_REASON_MIN,
  canPublishCatalog,
  catalogReviewRows,
  countHousePricedChanges,
  hasCatalogChanges,
  hasImageWarning,
  isCatalogPlanExpired,
  isFailedPublicationOutcome,
} from "../../lib/catalog-publication-ui";
import { canRunIntegrationOperations } from "../../lib/integration-ui";
import { enderecoDaConexaoNoCardapio } from "../../lib/cardapio-entradas";
import { formatCurrency, formatTime } from "../../ui/formatters";

/**
 * Publicacao de cardapio no parceiro.
 *
 * O impacto da publicacao vem inteiro antes
 * do botao, item por item, com a variacao de preco visivel e assinada. O que a
 * tela esconder, o cliente descobre vendendo pelo preco errado.
 */
export function CatalogPublicationPanel({
  token,
  connection,
  canPublishMenu,
  onPublished,
}: {
  token: string;
  connection: IntegrationConnection;
  /**
   * Permissao de CARDAPIO (menu.manage + product.view), nao de configuracao:
   * o publish do servidor exige as duas. Sem este gate a tela deixaria quem so
   * tem `settings.manage` percorrer o ritual inteiro — leitura ao vivo,
   * reconhecimentos, justificativa — para receber 403 no ultimo clique.
   */
  canPublishMenu: boolean;
  onPublished: (result: CatalogPublicationResult) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [confirmCopied, setConfirmCopied] = useState(false);
  const [reason, setReason] = useState("");
  const [houseAck, setHouseAck] = useState(false);
  const [swingAck, setSwingAck] = useState(false);
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const locked = !canRunIntegrationOperations(connection.status);

  /**
   * A leitura do plano fica FORA da raiz `["integrations"]` de proposito.
   *
   * Todas as outras queries desta tela usam aquela raiz, e o pai chama
   * `invalidateQueries(["integrations"])` no sucesso de testar, sincronizar,
   * reconciliar, reprocessar, pausar e mapear. Como o v5 refaz as queries
   * ativas, herdar a raiz faria cada uma dessas acoes disparar um OAuth mais a
   * paginacao do catalogo na API do parceiro — que responde 429 e derruba a
   * revisao inteira por causa de um clique em outro botao.
   *
   * `enabled: opened` completa a regra: nenhum catalogo de parceiro e lido so
   * porque alguem abriu a aba Integracoes.
   */
  const plan = useQuery({
    queryKey: ["integration-catalog-preview", connection.publicId],
    queryFn: () => api.integrationCatalogPreview(token, connection.publicId),
    enabled: opened,
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    // 429 e 5xx do parceiro sao para o operador ver e decidir, nao para a tela
    // insistir por conta propria contra um limite de taxa.
    retry: false,
  });

  const publish = useMutation({
    // O `planFingerprint` vem do preview e e obrigatorio no servidor: e a
    // terceira tranca (prova O QUE foi confirmado). O gate ja recusa liberar
    // sem uma assinatura valida; o fallback vazio existe so para o tipo.
    mutationFn: () =>
      api.publishIntegrationCatalog(token, connection.publicId, {
        // Aparado aqui e no gate: espaco de copia-e-cola nao pode ser a
        // diferenca entre publicar e encarar um botao cinza sem explicacao.
        confirm: confirm.trim(),
        reason,
        planFingerprint: plan.data?.planFingerprint ?? "",
      }),
    onSuccess: (result) => {
      // O plano descrevia a loja ANTES da escrita. Manter a tabela na tela
      // mostraria deltas que acabaram de deixar de existir, e o operador
      // publicaria de novo achando que ainda ha diferenca.
      setOpened(false);
      queryClient.removeQueries({
        queryKey: ["integration-catalog-preview", connection.publicId],
      });
      setConfirm("");
      setReason("");
      setHouseAck(false);
      setSwingAck(false);
      void queryClient.invalidateQueries({
        queryKey: ["catalog-command-resolutions", connection.publicId],
      });
      onPublished(result);
    },
    onError: () => {
      void queryClient.invalidateQueries({
        queryKey: ["catalog-command-resolutions", connection.publicId],
      });
    },
  });

  const data = plan.data ?? null;
  const readAt = data ? plan.dataUpdatedAt : 0;

  // O carimbo do plano so vence com o tempo passando, e sem um tique periodico
  // a tela ficaria oferecendo publicacao sobre uma leitura de meia hora atras.
  useEffect(() => {
    if (!opened) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 20_000);
    return () => window.clearInterval(timer);
  }, [opened]);

  /**
   * Leitura nova descreve outra loja: o `confirm` e os reconhecimentos valiam
   * para os numeros anteriores. A justificativa permanece porque ela e a
   * intencao do operador, nao uma afirmacao sobre os valores lidos.
   */
  useEffect(() => {
    setConfirm("");
    setHouseAck(false);
    setSwingAck(false);
  }, [readAt]);

  const planExpired = data !== null && isCatalogPlanExpired(readAt, now);
  // O servidor devolve o plano ANINHADO em `plan`; ler o envelope achatado ja
  // deixou esta tela quebrando no primeiro render uma vez.
  const detail = data?.plan ?? null;
  const housePriced = countHousePricedChanges(detail?.items);
  const swingCents = detail?.preview.largestPriceSwingCents ?? 0;
  const pausedCount = detail?.preview.itemsPublishedPaused ?? 0;
  const unchangedCount = detail?.preview.itemsUnchanged ?? 0;
  const changes = detail !== null && hasCatalogChanges(detail.items);
  const blockers = detail?.blockers ?? [];
  const warnings = detail?.warnings ?? [];
  /**
   * Impedimentos da CONEXAO (status inativo, matriz de autoridade sem
   * `COMMAND_PROVIDER`), decididos pelo servidor no mesmo preview.
   *
   * Eles nao aparecem em `plan.blockers`, que fala do cardapio. Sem le-los
   * aqui, uma conexao que a matriz nao deixa comandar oferecia o ritual
   * inteiro — reconhecimentos, justificativa, confirmacao do ID — para parar
   * num botao desabilitado sem explicacao nenhuma.
   */
  const connectionBlockers = data?.connectionBlockers ?? [];

  const rows = useMemo(
    () => catalogReviewRows(detail?.items, { includeUnchanged: showUnchanged }),
    [detail, showUnchanged],
  );
  const newCategories = useMemo(
    () =>
      new Set(
        (detail?.categories ?? [])
          .filter((category) => category.action === "CREATE")
          .map((category) => category.localCategoryId),
      ),
    [detail],
  );

  /**
   * 409 do servidor: o catalogo do parceiro mudou entre a leitura e o clique.
   *
   * O plano na tela passa a descrever uma loja que nao existe mais, entao ele
   * conta como vencido — reoferecer o mesmo botao com os mesmos numeros faria o
   * operador confirmar duas vezes a mesma ficcao.
   */
  const uncertainConflict =
    publish.error instanceof ApiError &&
    publish.error.status === 409 &&
    publish.error.code === "CATALOG_COMMAND_OUTCOME_UNKNOWN";
  const staleConflict =
    publish.error instanceof ApiError &&
    publish.error.status === 409 &&
    !uncertainConflict;
  const planUnusable = planExpired || staleConflict || uncertainConflict;
  /**
   * O ritual de confirmacao so e OFERECIDO quando ele pode terminar em
   * publicacao. Oferece-lo sabendo que o servidor vai recusar ensina que
   * confirmar nao significa nada.
   *
   * Sao TRES nomes porque as duas saidas do mesmo plano precisam ser
   * exaustivas: com a conexao impedida a tela explica o impedimento, sem ele
   * oferece o ritual. Enquanto a condicao vivia repetida em cada controle,
   * acrescentar um termo — o impedimento de conexao foi o quarto — exigia
   * lembrar de editar as quatro copias.
   */
  const planActionable = changes && blockers.length === 0 && !planUnusable;
  const connectionBlocked = planActionable && connectionBlockers.length > 0;
  const ritualOffered = planActionable && connectionBlockers.length === 0;
  const canPublish = canPublishCatalog({
    plan: data,
    publicId: connection.publicId,
    confirm: confirm.trim(),
    reason,
    houseAcknowledged: houseAck,
    swingAcknowledged: swingAck,
    pending: publish.isPending,
    expired: planUnusable,
    locked,
    allowed: canPublishMenu,
  });

  function readPlan() {
    publish.reset();
    setConfirm("");
    setHouseAck(false);
    setSwingAck(false);
    setNow(Date.now());
    if (opened) {
      void plan.refetch();
      return;
    }
    queryClient.removeQueries({
      queryKey: ["integration-catalog-preview", connection.publicId],
    });
    setOpened(true);
  }

  return (
    <section
      className="integration-subpanel catalog-publication"
      aria-labelledby="catalog-publication-title"
    >
      <header>
        <CloudUpload size={16} />
        <div>
          <strong id="catalog-publication-title">
            {t("integrations.center.publication.title")}
          </strong>
          <span>{t("integrations.center.publication.subtitle")}</span>
        </div>
        <span className="catalog-publication__brand">
          {t("integrations.center.publication.brandLabel")}
        </span>
      </header>

      {locked ? (
        <div className="catalog-publication__band is-locked">
          <Lock size={15} />
          <div>
            <strong>{t("integrations.center.publication.lockedTitle")}</strong>
            <span>{t("integrations.center.publication.lockedBody")}</span>
          </div>
        </div>
      ) : !opened ? (
        <>
          {!publish.data && <p>{t("integrations.center.publication.intro")}</p>}
          <div className="catalog-publication__actions">
            <button className="cust-primary" type="button" onClick={readPlan}>
              <ClipboardList size={14} />{" "}
              {publish.data
                ? t("integrations.center.publication.reviewAgain")
                : t("integrations.center.publication.review")}
            </button>
          </div>
        </>
      ) : plan.isPending || plan.isFetching ? (
        // Durante uma releitura a tabela antiga sai da tela. Deixar os numeros
        // velhos visiveis enquanto a leitura nova esta em voo convida a
        // confirmar o retrato que acabou de ser descartado.
        <p role="status">{t("integrations.center.publication.reviewing")}</p>
      ) : plan.isError ? (
        <>
          <p role="alert">
            {operatorErrorMessage(
              plan.error,
              t,
              t("integrations.center.publication.planError"),
            )}
          </p>
          <div className="catalog-publication__actions">
            <button
              className="cust-ghost"
              type="button"
              onClick={() => plan.refetch()}
            >
              {t("integrations.center.publication.reloadPlan")}
            </button>
          </div>
        </>
      ) : !data ? null : (
        <>
          <div
            className="catalog-publication__preview"
            role="group"
            aria-label={t("integrations.center.publication.preview.aria")}
          >
            {/* O numero e o rotulo sao elementos separados, entao o rotulo
                precisa concordar com a contagem por conta propria — sem isso a
                tela escreve "1 itens a criar" logo acima de um botao que pede
                confianca. */}
            <span>
              <strong>{data.plan.preview.itemsToCreate}</strong>{" "}
              {t("integrations.center.publication.preview.itemsToCreate", {
                count: data.plan.preview.itemsToCreate,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.itemsToUpdate}</strong>{" "}
              {t("integrations.center.publication.preview.itemsToUpdate", {
                count: data.plan.preview.itemsToUpdate,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.itemsUnchanged}</strong>{" "}
              {t("integrations.center.publication.preview.itemsUnchanged")}
            </span>
            <span>
              <strong>{data.plan.preview.categoriesToCreate}</strong>{" "}
              {t("integrations.center.publication.preview.categoriesToCreate", {
                count: data.plan.preview.categoriesToCreate,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.priceIncreases}</strong>{" "}
              {t("integrations.center.publication.preview.priceIncreases", {
                count: data.plan.preview.priceIncreases,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.priceDecreases}</strong>{" "}
              {t("integrations.center.publication.preview.priceDecreases", {
                count: data.plan.preview.priceDecreases,
              })}
            </span>
            <span>
              <strong>{data.plan.preview.itemsPublishedPaused}</strong>{" "}
              {t(
                "integrations.center.publication.preview.itemsPublishedPaused",
                { count: data.plan.preview.itemsPublishedPaused },
              )}
            </span>
            <span>
              <strong>{formatCurrency(swingCents)}</strong>{" "}
              {t("integrations.center.publication.preview.largestSwing")}
            </span>
          </div>

          <p>{t("integrations.center.publication.preservedPauses")}</p>

          <p className="catalog-publication__stamp">
            {t("integrations.center.publication.readAt", {
              time: formatTime(new Date(readAt).toISOString()),
            })}
          </p>

          {planExpired && (
            <div className="catalog-publication__band is-blocker">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.expiredTitle")}
                </strong>
                {/* O numero vem da MESMA constante do gate: prosa com "5"
                    escrito a mao mentiria nos dois idiomas no dia em que o
                    TTL mudasse. */}
                <span>
                  {t("integrations.center.publication.expiredBody", {
                    minutes: CATALOG_PLAN_TTL_MS / 60_000,
                  })}
                </span>
                <button className="cust-ghost" type="button" onClick={readPlan}>
                  {t("integrations.center.publication.reviewAgain")}
                </button>
              </div>
            </div>
          )}

          {staleConflict && (
            <div className="catalog-publication__band is-blocker">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.staleTitle")}
                </strong>
                <span>{t("integrations.center.publication.staleBody")}</span>
                <button className="cust-ghost" type="button" onClick={readPlan}>
                  {t("integrations.center.publication.reviewAgain")}
                </button>
              </div>
            </div>
          )}

          {uncertainConflict && (
            <div className="catalog-publication__band is-blocker" role="alert">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.uncertainTitle")}
                </strong>
                <span>
                  {t("integrations.center.publication.uncertainBody", {
                    panel: t("integrations.center.commandResolution.title"),
                  })}
                </span>
                <button className="cust-ghost" type="button" onClick={readPlan}>
                  {t("integrations.center.publication.reviewAgain")}
                </button>
              </div>
            </div>
          )}

          {blockers.length > 0 && (
            <div className="catalog-publication__band is-blocker">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.blockers.title")}
                </strong>
                <span>
                  {t("integrations.center.publication.blockers.body")}
                </span>
                {/* O servidor manda CODIGO, nao frase: e a unica faixa que
                    explica como destravar, e um texto nascido la chegaria
                    cru e num idioma so. O `groupName` entra na chave E na
                    frase: um produto com DOIS grupos obrigatorios vazios
                    rende dois blockers de mesmo code+name — sem o grupo,
                    seriam duas linhas identicas (e duas keys duplicadas) que
                    nao dizem QUAL grupo reativar. */}
                <ul>
                  {blockers.map((blocker) => (
                    <li
                      key={`${blocker.code}:${blocker.name}:${blocker.groupName ?? ""}`}
                    >
                      {t(blockerKey(blocker.code), {
                        name: blocker.name,
                        groupName: blocker.groupName ?? "",
                        length: blocker.length ?? 0,
                        limit: blocker.limit ?? 0,
                      })}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="catalog-publication__band is-paused">
              <Pause size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.partnerPaused.title", {
                    count: warnings.length,
                  })}
                </strong>
                <span>
                  {t("integrations.center.publication.partnerPaused.body")}
                </span>
                <ul>
                  {warnings.map((warning) => (
                    <li key={`${warning.code}:${warning.name}`}>
                      {warning.name}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {data.plan.items.length === 0 ? (
            <p>{t("integrations.center.publication.emptyPlan")}</p>
          ) : !changes ? (
            <div className="catalog-publication__band is-clear">
              <Check size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.nothingTitle")}
                </strong>
                <span>
                  {t("integrations.center.publication.nothingBody", {
                    count: unchangedCount,
                  })}
                </span>
              </div>
            </div>
          ) : null}

          {/* O aviso de preco da casa vem ANTES da tabela e uma vez, nao como
              selo por linha: e a informacao que muda a decisao de publicar, e
              repetida em cada linha ela viraria decoracao. */}
          {housePriced > 0 && (
            <div className="catalog-publication__band is-house">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.housePrice.title", {
                    count: housePriced,
                  })}
                </strong>
                <span>
                  {t("integrations.center.publication.housePrice.body")}
                </span>
                <a
                  className="catalog-publication__link"
                  href={enderecoDaConexaoNoCardapio(connection.publicId)}
                >
                  {t("integrations.center.publication.housePrice.fixInMenu")}
                  <ArrowRight size={13} aria-hidden="true" />
                </a>
                {ritualOffered && canPublishMenu && (
                  <label className="catalog-publication__ack">
                    <input
                      type="checkbox"
                      checked={houseAck}
                      onChange={(event) => setHouseAck(event.target.checked)}
                    />
                    <span>
                      {t(
                        "integrations.center.publication.housePrice.acknowledge",
                      )}
                    </span>
                  </label>
                )}
              </div>
            </div>
          )}

          {swingCents > 0 && (
            <div className="catalog-publication__band is-risk">
              <TrendingDown size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.priceRisk.title", {
                    amount: formatCurrency(swingCents),
                  })}
                </strong>
                <span>
                  {t("integrations.center.publication.priceRisk.body")}
                </span>
                {ritualOffered && canPublishMenu && (
                  <label className="catalog-publication__ack">
                    <input
                      type="checkbox"
                      checked={swingAck}
                      onChange={(event) => setSwingAck(event.target.checked)}
                    />
                    <span>
                      {t(
                        "integrations.center.publication.priceRisk.acknowledge",
                      )}
                    </span>
                  </label>
                )}
              </div>
            </div>
          )}

          {pausedCount > 0 && (
            <div className="catalog-publication__band is-paused">
              <Pause size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.paused.title", {
                    count: pausedCount,
                  })}
                </strong>
                <span>{t("integrations.center.publication.paused.body")}</span>
              </div>
            </div>
          )}

          {/* O teto de itens por publicacao e calculado pelo servidor PARA a
              revisao (`itemsOverCap`). Escondido, ele viraria surpresa
              pos-publicacao: o operador confirmaria 300 mudancas e receberia
              100 "Nao enviado" que a tela sabia de antemao. O limite mostrado
              e derivado dos numeros do proprio plano — prosa com o teto
              escrito a mao mentiria no dia em que o servidor mudasse o valor. */}
          {data.itemsOverCap > 0 && (
            <div className="catalog-publication__band is-risk">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.overCap.title", {
                    count: data.itemsOverCap,
                  })}
                </strong>
                <span>
                  {t("integrations.center.publication.overCap.body", {
                    limit:
                      data.plan.preview.itemsToCreate +
                      data.plan.preview.itemsToUpdate -
                      data.itemsOverCap,
                  })}
                </span>
              </div>
            </div>
          )}

          {data.plan.items.length > 0 && (
            <div className="catalog-publication__items">
              <div className="catalog-publication__itemsHead">
                <strong>
                  {t("integrations.center.publication.items.title")}
                </strong>
                {unchangedCount > 0 && (
                  <button
                    className="cust-ghost"
                    type="button"
                    aria-pressed={showUnchanged}
                    onClick={() => setShowUnchanged((current) => !current)}
                  >
                    {showUnchanged
                      ? t(
                          "integrations.center.publication.items.hideUnchanged",
                          { count: unchangedCount },
                        )
                      : t(
                          "integrations.center.publication.items.showUnchanged",
                          { count: unchangedCount },
                        )}
                  </button>
                )}
              </div>
              {/* Com tudo sem mudanca e o filtro fechado nao sobra linha: o
                  cabecalho da tabela sozinho parece uma lista que falhou em
                  carregar. Some junto, e o botao acima segue oferecendo revelar. */}
              <div
                className="catalog-publication__tableWrap"
                hidden={rows.length === 0}
              >
                <table className="catalog-publication__table">
                  <caption className="catalog-publication__caption">
                    {t("integrations.center.publication.items.aria")}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">
                        {t("integrations.center.publication.items.colProduct")}
                      </th>
                      <th scope="col">
                        {t("integrations.center.publication.items.colAction")}
                      </th>
                      <th scope="col">
                        {t(
                          "integrations.center.publication.items.colPublished",
                        )}
                      </th>
                      <th scope="col">
                        {t("integrations.center.publication.items.colNew")}
                      </th>
                      <th scope="col">
                        {t("integrations.center.publication.items.colDelta")}
                      </th>
                      <th scope="col">
                        {t("integrations.center.publication.items.colStatus")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(
                      ({
                        item,
                        publishedCents,
                        deltaCents,
                        direction,
                        modifiers,
                        photo,
                      }) => (
                        <tr
                          key={item.localProductId}
                          className={`catalog-publication__row is-${item.action.toLowerCase()}`}
                        >
                          <td>
                            <span className="catalog-publication__cellLabel">
                              {t(
                                "integrations.center.publication.items.colProduct",
                              )}
                            </span>
                            <strong>{item.name}</strong>
                            <small>
                              {item.categoryName}
                              {newCategories.has(item.localCategoryId) && (
                                <em>
                                  {" · "}
                                  {t(
                                    "integrations.center.publication.items.newCategoryBadge",
                                  )}
                                </em>
                              )}
                            </small>
                            <span
                              className={`catalog-publication__source is-${item.priceSource.toLowerCase()}`}
                            >
                              {t(priceSourceKey(item.priceSource))}
                            </span>
                            {/* Selo DISCRETO de complementos: quem decide se
                                ele existe e o modulo puro (`modifiers` vem
                                pronto na linha). Item sem grupo nao ganha
                                ruido — selo em toda linha ensinaria o operador
                                a ignora-lo no item que tem escolhas. */}
                            {modifiers !== null && (
                              <span className="catalog-publication__extras">
                                {t(
                                  "integrations.center.publication.items.groupsBadge",
                                  { count: modifiers.groups },
                                )}
                                {" · "}
                                {t(
                                  "integrations.center.publication.items.optionsBadge",
                                  { count: modifiers.options },
                                )}
                              </span>
                            )}
                            {/* Foto so quando SOBE nesta publicacao: o selo
                                afirma o que o PUT vai fazer, nao o que o
                                produto tem cadastrado. Quem decide e o modulo
                                puro (`photo` vem pronto na linha), lendo o
                                campo REAL do fio. */}
                            {photo && (
                              <span className="catalog-publication__photo">
                                <ImageIcon size={11} aria-hidden="true" />
                                {t(
                                  "integrations.center.publication.items.photoBadge",
                                )}
                              </span>
                            )}
                          </td>
                          <td>
                            <span className="catalog-publication__cellLabel">
                              {t(
                                "integrations.center.publication.items.colAction",
                              )}
                            </span>
                            {t(actionKey(item.action))}
                          </td>
                          <td>
                            <span className="catalog-publication__cellLabel">
                              {t(
                                "integrations.center.publication.items.colPublished",
                              )}
                            </span>
                            {publishedCents === null
                              ? t(
                                  "integrations.center.publication.items.absent",
                                )
                              : formatCurrency(publishedCents)}
                          </td>
                          <td>
                            <span className="catalog-publication__cellLabel">
                              {t(
                                "integrations.center.publication.items.colNew",
                              )}
                            </span>
                            <strong>{formatCurrency(item.priceCents)}</strong>
                          </td>
                          <td>
                            <span className="catalog-publication__cellLabel">
                              {t(
                                "integrations.center.publication.items.colDelta",
                              )}
                            </span>
                            {deltaCents === null || deltaCents === 0 ? (
                              "—"
                            ) : (
                              <span
                                className={`catalog-publication__delta is-${direction}`}
                              >
                                {direction === "down" ? (
                                  <TrendingDown size={13} aria-hidden="true" />
                                ) : (
                                  <TrendingUp size={13} aria-hidden="true" />
                                )}
                                {deltaCents > 0 ? "+" : "-"}
                                {formatCurrency(Math.abs(deltaCents))}
                              </span>
                            )}
                          </td>
                          <td>
                            <span className="catalog-publication__cellLabel">
                              {t(
                                "integrations.center.publication.items.colStatus",
                              )}
                            </span>
                            {item.status === "AVAILABLE" ? (
                              t(
                                "integrations.center.publication.items.statusAvailable",
                              )
                            ) : (
                              <strong className="catalog-publication__paused">
                                {t(
                                  "integrations.center.publication.items.statusPaused",
                                )}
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

          {data.plan.orphans.length > 0 && (
            <div className="catalog-publication__band is-orphans">
              <AlertTriangle size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.orphans.title")}
                </strong>
                <span>
                  {t("integrations.center.publication.orphans.body", {
                    count: data.plan.orphans.length,
                  })}
                </span>
                {/* Sem esta frase o operador supoe que publicar sincroniza nos
                    dois sentidos e vai procurar por que o item antigo continua
                    vendendo na loja. */}
                <span>
                  {t("integrations.center.publication.orphans.keepNotice")}
                </span>
                <ul>
                  {data.plan.orphans.map((orphan) => (
                    <li key={orphan.partnerItemId}>
                      {orphan.name} · {formatCurrency(orphan.priceCents)}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Impedimento da CONEXAO antes de tudo: e o unico que some sem
              ninguem mexer no cardapio, e o texto vem do servidor porque e ele
              quem sabe se travou o status ou a matriz de autoridade. */}
          {connectionBlocked && (
            <div className="catalog-publication__band is-locked">
              <Lock size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.connectionBlockedTitle")}
                </strong>
                {connectionBlockers.map((blocker) => (
                  <span key={blocker}>{blocker}</span>
                ))}
              </div>
            </div>
          )}

          {/* Sem a permissao de cardapio o formulario NEM aparece: oferecer o
              ritual e recusar no clique final ensinaria que o gate de
              confirmacao nao significa nada. */}
          {ritualOffered && !canPublishMenu && (
            <div className="catalog-publication__band is-locked">
              <Lock size={15} />
              <div>
                <strong>
                  {t("integrations.center.publication.permissionTitle")}
                </strong>
                <span>
                  {t("integrations.center.publication.permissionBody")}
                </span>
              </div>
            </div>
          )}

          {/* Gate visivel sobre operacao impossivel ensina o operador que
              confirmar nao significa nada. Sem mudanca ou com bloqueio, o campo
              de confirmacao nao aparece. */}
          {ritualOffered && canPublishMenu && (
            <div className="catalog-publication__confirm">
              {/* O valor esperado SELECIONAVEL, com botao de copiar.
                  Placeholder nao se copia: sem esta linha o operador digita um
                  UUID de 36 caracteres na mao — e o gate vira tortura de
                  digitacao em vez de gesto deliberado. Copiar e colar ainda e
                  uma decisao; datilografia nao e seguranca. */}
              <div className="catalog-publication__confirm-source">
                <span>
                  {t("integrations.center.publication.confirmSourceLabel")}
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
                        // <code> continua selecionavel — copiar a mao funciona.
                      });
                  }}
                >
                  {confirmCopied
                    ? t("integrations.center.publication.confirmCopied")
                    : t("integrations.center.publication.confirmCopy")}
                </button>
              </div>
              <label>
                {t("integrations.center.publication.confirmPublicId")}
                <input
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  placeholder={connection.publicId}
                />
              </label>
              {/* O aviso aparece ENQUANTO digita, nao depois do clique: um
                  UUID com um caractere trocado e invisivel a olho nu, e sem
                  isto o operador fica encarando um botao cinza sem saber por
                  que (aconteceu em campo no primeiro uso). */}
              {confirm.trim().length > 0 &&
                confirm.trim() !== connection.publicId && (
                  <p
                    className="catalog-publication__confirm-mismatch"
                    role="status"
                  >
                    {t("integrations.center.publication.confirmMismatch")}
                  </p>
                )}
              <label>
                {t("integrations.center.auditReason")}
                <textarea
                  value={reason}
                  minLength={CATALOG_REASON_MIN}
                  maxLength={CATALOG_REASON_MAX}
                  rows={3}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              {/* O 409 tem faixa propria com a saida (reler o plano); repetir a
                  mensagem aqui so somaria ruido ao aviso que importa. */}
              {publish.isError && !staleConflict && !uncertainConflict && (
                <p role="alert">
                  {operatorErrorMessage(
                    publish.error,
                    t,
                    t("integrations.center.publication.publishError"),
                  )}
                </p>
              )}
              <button
                className="cust-primary"
                type="button"
                onClick={() => publish.mutate()}
                disabled={!canPublish}
              >
                <CloudUpload size={14} />{" "}
                {publish.isPending
                  ? t("integrations.center.publication.publishing")
                  : t("integrations.center.publication.publish")}
              </button>
            </div>
          )}
        </>
      )}

      {publish.data && <PublicationResult result={publish.data} />}
    </section>
  );
}

/**
 * Resultado item por item.
 *
 * O `PUT` do parceiro nao e transacional em lote: cada item e uma chamada, e
 * colapsar isso em "sucesso" esconderia justamente o caso comum — parte subiu,
 * parte foi recusada com um motivo especifico que so o parceiro sabe dizer.
 */
function PublicationResult({ result }: { result: CatalogPublicationResult }) {
  const { t } = useTranslation();
  // O veredito vem da lista contada AQUI (`result.items`), nao de um numero do
  // payload: um resumo dessincronizado da lista nao pode virar "tudo certo".
  // `UNCHANGED` nao e falha — o item ja esta na loja como o plano queria.
  const failed = result.items.filter(
    (entry) =>
      isFailedPublicationOutcome(entry.outcome) &&
      entry.outcome !== "UNKNOWN" &&
      entry.outcome !== "QUEUED" &&
      entry.outcome !== "PARTIAL",
  );
  const unconfirmed = result.items.filter(
    (entry) => entry.outcome === "UNKNOWN",
  );
  const queued = result.items.filter((entry) => entry.outcome === "QUEUED");
  const partial = result.items.filter((entry) => entry.outcome === "PARTIAL");
  const unconfirmedCategories = result.categories.filter(
    (entry) => entry.outcome === "UNCONFIRMED",
  );
  const hasUnconfirmed =
    unconfirmed.length > 0 || unconfirmedCategories.length > 0;
  return (
    <div
      className={`catalog-publication__result ${failed.length > 0 || hasUnconfirmed || queued.length > 0 || partial.length > 0 ? "is-partial" : "is-ok"}`}
      role="status"
    >
      <strong>{t("integrations.center.publication.result.title")}</strong>
      <span>
        {t("integrations.center.publication.result.published", {
          count: result.summary.published,
        })}
        {" · "}
        {t("integrations.center.publication.result.failed", {
          count: failed.length,
        })}
        {unconfirmed.length > 0 && (
          <>
            {" · "}
            {t("integrations.center.publication.result.unconfirmed", {
              count: unconfirmed.length,
            })}
          </>
        )}
        {queued.length > 0 && (
          <>
            {" · "}
            {t("integrations.center.publication.result.queued", {
              count: queued.length,
            })}
          </>
        )}
        {partial.length > 0 && (
          <>
            {" · "}
            {t("integrations.center.publication.result.partial", {
              count: partial.length,
            })}
          </>
        )}
        {unconfirmedCategories.length > 0 && (
          <>
            {" · "}
            {t("integrations.center.publication.result.unconfirmedCategories", {
              count: unconfirmedCategories.length,
            })}
          </>
        )}
      </span>
      <p>
        {hasUnconfirmed
          ? t("integrations.center.publication.result.hasUnconfirmed")
          : queued.length > 0
            ? t("integrations.center.publication.result.hasQueued")
            : partial.length > 0
              ? t("integrations.center.publication.result.hasPartial")
              : failed.length === 0
                ? t("integrations.center.publication.result.allOk")
                : t("integrations.center.publication.result.hasFailures")}
      </p>
      {result.requiresReview && (
        <p>{t("integrations.center.publication.result.requiresReview")}</p>
      )}
      <ul>
        {result.items.map((entry) => (
          <li
            key={entry.localProductId}
            className={`is-${entry.outcome.toLowerCase()}`}
          >
            <strong>{entry.name}</strong>
            <em>{t(outcomeKey(entry.outcome))}</em>
            {isFailedPublicationOutcome(entry.outcome) &&
              entry.outcome !== "QUEUED" && (
                <small>
                  {/* Recusa definitiva chega CLASSIFICADA: a frase traduzida
                    (conflito, item sumido, campo invalido) vem na frente e o
                    texto cru do parceiro fica como detalhe. */}
                  {entry.outcomeKey
                    ? t(rejectionKey(entry.outcomeKey))
                    : (entry.detail ??
                      entry.error ??
                      t(
                        entry.outcome === "PARTIAL"
                          ? "integrations.center.publication.result.hasPartial"
                          : "integrations.center.publication.result.noReason",
                      ))}
                  {entry.outcomeKey && entry.detail && (
                    <span className="catalog-publication__detail">
                      {" — "}
                      {entry.detail}
                    </span>
                  )}
                </small>
              )}
            {/* O detalhe da foto nao substitui o resultado do item: efeitos
                incertos continuam UNKNOWN e dependentes na fila, QUEUED. */}
            {hasImageWarning(entry) && (
              <small className="catalog-publication__imageWarning">
                {t("integrations.center.publication.result.imageWarning", {
                  reason: entry.photoWarning,
                })}
              </small>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function actionKey(action: CatalogPublicationItemPlan["action"]) {
  return (
    {
      CREATE: "integrations.center.publication.items.action.create",
      UPDATE: "integrations.center.publication.items.action.update",
      UNCHANGED: "integrations.center.publication.items.action.unchanged",
    } as const
  )[action];
}

function priceSourceKey(source: CatalogPublicationItemPlan["priceSource"]) {
  return (
    {
      CHANNEL: "integrations.center.publication.items.source.channel",
      HOUSE: "integrations.center.publication.items.source.house",
    } as const
  )[source];
}

/** Mapa TOTAL sobre o vocabulario do SERVIDOR: chave faltando aqui viraria
    `t(undefined)` — rotulo vazio na linha do relatorio que mais importa. */
function rejectionKey(key: CatalogPublicationRejectionKey) {
  return (
    {
      PARTNER_CONFLICT:
        "integrations.center.publication.result.rejection.conflict",
      PARTNER_NOT_FOUND:
        "integrations.center.publication.result.rejection.notFound",
      PARTNER_VALIDATION:
        "integrations.center.publication.result.rejection.validation",
      PARTNER_REJECTED:
        "integrations.center.publication.result.rejection.rejected",
    } as const
  )[key];
}

function outcomeKey(outcome: CatalogPublicationOutcome) {
  return (
    {
      PUBLISHED: "integrations.center.publication.result.outcome.published",
      UNCHANGED: "integrations.center.publication.result.outcome.unchanged",
      QUEUED: "integrations.center.publication.result.outcome.queued",
      PARTIAL: "integrations.center.publication.result.outcome.partial",
      REJECTED: "integrations.center.publication.result.outcome.rejected",
      RETRYABLE: "integrations.center.publication.result.outcome.retryable",
      UNKNOWN: "integrations.center.publication.result.outcome.unknown",
      SKIPPED: "integrations.center.publication.result.outcome.skipped",
    } as const
  )[outcome];
}

function blockerKey(code: CatalogPublicationBlocker["code"]) {
  return (
    {
      INVALID_PRICE: "integrations.center.publication.blockers.invalidPrice",
      // Limites do parceiro conferidos antes do PUT: preco > 0, nome <= 100,
      // descricao <= 500. A frase traz quanto cortar (length/limit).
      ZERO_PRICE: "integrations.center.publication.blockers.zeroPrice",
      NAME_TOO_LONG: "integrations.center.publication.blockers.nameTooLong",
      DESCRIPTION_TOO_LONG:
        "integrations.center.publication.blockers.descriptionTooLong",
      MISSING_CATEGORY:
        "integrations.center.publication.blockers.missingCategory",
      // Grupo obrigatorio agora SOBE com o item; o que trava e grupo
      // obrigatorio sem nenhuma opcao ativa — o cliente nao conseguiria
      // completar o pedido no parceiro.
      REQUIRED_GROUP_WITHOUT_OPTIONS:
        "integrations.center.publication.blockers.requiredGroupEmpty",
    } as const
  )[code];
}
