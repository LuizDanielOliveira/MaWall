import { keepPreviousData, useQuery } from "@tanstack/react-query";
// As classes .rep-* deste painel moram na folha de relatorios. O import e
// deduplicado com o de `ReportsCenter`, e existe aqui para que o componente
// nao dependa de quem o monta ter lembrado da folha.
import "../../reports.css";
import { AlertTriangle, Landmark, RefreshCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StuckRefundReview } from "./StuckRefundReview";
import { TerminalChargeReview } from "./TerminalChargeReview";
import { useOnlineStatus } from "../remote-data/use-online-status";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "../../lib/remote-data-state";
import { usePermissions } from "../../auth/permissions";
import {
  api,
  CHARGE_ATTENTION_KINDS,
  type ChargeAttentionKind,
  type ChargeNeedingAttention,
  type GatewayStatement,
  type PaymentsReport,
} from "../../lib/api";
import {
  stuckChargeHref,
  stuckChargeIdFromSearch,
  stuckKindFromSearch,
} from "../../lib/stuck-charge-link";
import {
  formatCurrency,
  formatDate,
  formatDateTime,
} from "../../ui/formatters";

/**
 * O EXTRATO DO GATEWAY E O DINHEIRO PRESO — a tela que faltava.
 *
 * `feeCents`, `netCents` e `settlementDate` sao gravados por cobranca desde que
 * a conciliacao existe e nenhuma tela os lia: o dono via o BRUTO e nao
 * conseguia responder as duas perguntas que fecham o mes — quanto o gateway
 * reteve, e quanto cai (e quando). O mesmo valia para a listagem de cobrancas
 * que exigem um humano: ela existia como ROTA (`GET /payments/charges`) e o
 * unico jeito de le-la era abrir o log do job de varredura.
 *
 * Duas leituras, uma tela, e de proposito: sao a mesma pergunta em dois
 * tempos. O extrato diz o que o provedor DEVE; a lista de presos diz o que ele
 * ja pagou e o razao nao registrou. Separadas em abas diferentes, quem fecha o
 * mes leria o agregado sem nunca ver que ha dinheiro fora dele.
 *
 * A REGRA QUE ATRAVESSA TUDO AQUI: nulo nao vira zero. `feeCents: null`
 * significa "o provedor ainda nao informou"; `0` afirmaria "nao houve taxa". A
 * primeira e uma pendencia, a segunda e uma mentira com aparencia de precisao.
 */

type Translator = (key: string, options?: Record<string, unknown>) => string;

/** Cobrancas com dinheiro preso mudam em minutos, nao em segundos. */
const STUCK_REFRESH_MS = 30_000;
const STUCK_AUTHORITY_MS = 60_000;
const STUCK_PAGE_LIMIT = 50;

const KIND_TONE: Record<ChargeAttentionKind, "danger" | "attention"> = {
  TERMINAL_REVIEW: "attention",
  TERMINAL_LATE_PAYMENT: "danger",
  // O dominio recusou registrar dinheiro que ja esta na conta do gateway: o
  // razao esta errado AGORA, e a diferenca cresce a cada venda.
  SETTLE_BLOCKED: "danger",
  // A devolucao esgotou as tentativas. O cliente pediu o dinheiro de volta e
  // ele nao voltou — a classe mais cara da lista.
  REFUND_DEAD_LETTER: "danger",
  // O cliente contestou no provedor ou o chargeback ja foi consumado: ha um
  // prazo correndo do lado de la e, no segundo caso, dinheiro que ja saiu.
  DISPUTE: "danger",
  AMOUNT_UNVERIFIED: "attention",
  REFUND_IN_FLIGHT: "attention",
};

export function GatewayPanel({
  d,
  token,
}: {
  d: PaymentsReport;
  token: string | null;
}) {
  return (
    <>
      <GatewayStatementSection gateway={d.gateway} />
      <StuckChargesSection token={token} />
    </>
  );
}

/* --------------------------------------------------------------- extrato */

export function GatewayStatementSection({
  gateway,
}: {
  gateway?: GatewayStatement;
}) {
  const { t } = useTranslation();
  // O bloco e novo no payload: uma aba aberta contra uma API mais velha nao o
  // recebe, e ler `.grossCents` de undefined derrubaria a tela inteira — com o
  // dinheiro preso, que vem de outra rota, junto.
  if (!gateway)
    return <div className="cust-muted">{t("reports.gateway.empty")}</div>;

  const naoInformado = t("reports.gateway.notInformed");
  const dicaNulo = t("reports.gateway.notInformedHint");

  return (
    <section className="rep-gateway">
      <header className="rep-section-head">
        <h3>
          <Landmark size={15} /> {t("reports.gateway.title")}
        </h3>
        <p>{t("reports.gateway.desc")}</p>
      </header>

      {gateway.chargesCount === 0 ? (
        <div className="cust-muted">{t("reports.gateway.empty")}</div>
      ) : (
        <>
          <div className="rep-metrics">
            <Metric
              label={t("reports.gateway.charges")}
              value={String(gateway.chargesCount)}
            />
            <Metric
              label={t("reports.gateway.gross")}
              value={money(gateway.grossCents)}
            />
            <Metric
              label={t("reports.gateway.fee")}
              value={money(gateway.feeCents)}
              hint={t("reports.gateway.feePercentHint")}
            />
            <Metric
              big
              label={t("reports.gateway.net")}
              value={money(gateway.netCents)}
            />
            <Metric
              label={t("reports.gateway.feePercent")}
              value={`${gateway.feePercent}%`}
              hint={t("reports.gateway.feePercentHint")}
            />
            {gateway.unreportedCount > 0 && (
              <Metric
                tone="attention"
                label={t("reports.gateway.unreported")}
                value={String(gateway.unreportedCount)}
                hint={t("reports.gateway.unreportedHint", {
                  count: gateway.unreportedCount,
                  value: money(gateway.unreportedGrossCents),
                })}
              />
            )}
            {gateway.unscheduledCount > 0 && (
              <Metric
                tone="attention"
                label={t("reports.gateway.unscheduled")}
                value={money(gateway.unscheduledNetCents)}
                hint={t("reports.gateway.unscheduledHint", {
                  charges: gateway.unscheduledCount,
                  value: money(gateway.unscheduledNetCents),
                })}
              />
            )}
          </div>

          <div className="rep-section-head rep-gateway-sub">
            <h3>{t("reports.gateway.byMethodTitle")}</h3>
            <p>{t("reports.gateway.byMethodDesc")}</p>
          </div>
          <Table
            columns={[
              t("reports.columns.method"),
              t("reports.columns.charges"),
              t("reports.columns.gross"),
              t("reports.columns.fee"),
              t("reports.columns.net"),
            ]}
            empty={t("reports.gateway.empty")}
            rows={gateway.byMethod.map((linha) => {
              /*
               * NENHUMA taxa informada nesta linha = celula vazia, nao R$ 0,00.
               * O servidor soma so o que o provedor informou, entao um metodo
               * inteiro sem conciliacao chega com `feeCents: 0` — imprimir esse
               * zero afirmaria "este metodo nao cobra taxa", que e exatamente a
               * conclusao errada sobre a linha que mais precisa de atencao.
               */
              const semNenhuma = linha.unreportedCount >= linha.count;
              const pendencia =
                linha.unreportedCount > 0
                  ? t("reports.gateway.unreportedHint", {
                      count: linha.unreportedCount,
                      value: money(linha.grossCents),
                    })
                  : undefined;
              return [
                methodLabel(t, linha.method),
                <span key="qtd" title={pendencia}>
                  {linha.unreportedCount > 0
                    ? `${linha.count} · ${linha.unreportedCount} ${naoInformado}`
                    : String(linha.count)}
                </span>,
                money(linha.grossCents),
                semNenhuma ? (
                  <em key="fee" className="rep-null" title={dicaNulo}>
                    {naoInformado}
                  </em>
                ) : (
                  money(linha.feeCents)
                ),
                semNenhuma ? (
                  <em key="net" className="rep-null" title={dicaNulo}>
                    {naoInformado}
                  </em>
                ) : (
                  money(linha.netCents)
                ),
              ];
            })}
          />

          <div className="rep-section-head rep-gateway-sub">
            <h3>{t("reports.gateway.settlementsTitle")}</h3>
            <p>{t("reports.gateway.settlementsDesc")}</p>
          </div>
          <Table
            columns={[
              t("reports.columns.settlementDate"),
              t("reports.columns.charges"),
              t("reports.columns.net"),
            ]}
            empty={t("reports.gateway.settlementsEmpty")}
            rows={gateway.expectedSettlements.map((dia) => [
              formatDate(`${dia.date}T00:00:00`),
              dia.unreportedCount > 0
                ? `${dia.count} · ${dia.unreportedCount} ${naoInformado}`
                : String(dia.count),
              dia.unreportedCount >= dia.count ? (
                <em key="net" className="rep-null" title={dicaNulo}>
                  {naoInformado}
                </em>
              ) : (
                money(dia.netCents)
              ),
            ])}
          />
        </>
      )}
    </section>
  );
}

/* --------------------------------------------------------- dinheiro preso */

/**
 * A FILA DE DINHEIRO PRESO — o mesmo componente nas DUAS telas que o exigem.
 *
 * Ele nasce na aba do gateway, mas quem resolve cobranca presa e o operador de
 * caixa, e as duas telas exigem chaves diferentes: Relatorios pede
 * `report.view` (`lib/section-access.js`), a rota pede `bill.payment.register`
 * (`payments.controller.ts`). Um caixa com a chave de receber dinheiro e sem a
 * de ler relatorio nao alcancaria esta fila em lugar nenhum — que e exatamente
 * a forma de defeito que esta onda veio corrigir.
 *
 * `quiet` e o que permite montar o mesmo componente no Caixa sem poluir: la ele
 * so aparece quando HA dinheiro preso e quem olha pode ve-lo. Na aba do gateway
 * ele fala sempre, inclusive para dizer "nada preso" — porque ali a pergunta
 * foi feita de proposito, e silencio nao e resposta.
 */
export function StuckChargesSection({
  token,
  quiet = false,
}: {
  token: string | null;
  quiet?: boolean;
}) {
  const { t } = useTranslation();
  const { can, user } = usePermissions();
  const online = useOnlineStatus();
  const scopeKey = `${user?.id}:${user?.tenantId}:${user?.branchId}:${user?.supportSession?.id ?? "direct"}`;
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [terminalReviewId, setTerminalReviewId] = useState<string | null>(null);
  /*
   * A ROTA EXIGE `bill.payment.register`, e os relatorios exigem `report.view`:
   * um perfil de leitura chega aqui sem poder ler as cobrancas. Perguntar antes
   * de chamar troca um 403 vermelho por uma frase que diz QUAL chave falta.
   */
  const podeVer = can("bill.payment.register");
  const [kind, setKind] = useState<ChargeAttentionKind | null>(() =>
    stuckKindFromSearch(window.location.search),
  );
  const [chargeFocado] = useState<string | null>(() =>
    stuckChargeIdFromSearch(window.location.search),
  );
  // Uma vez so, na montagem: a URL nao muda debaixo desta tela (trocar de aba
  // reescreve o caminho, e o `popstate` remonta o painel), e reler a cada
  // render faria o aviso de foco piscar junto com o refetch de 30 s.
  const veioDeAlerta = useRef(
    stuckKindFromSearch(window.location.search) !== null ||
      stuckChargeIdFromSearch(window.location.search) !== null,
  ).current;

  const query = useQuery({
    queryKey: ["payment-charges-attention", scopeKey, kind, STUCK_PAGE_LIMIT],
    queryFn: () =>
      api.payments.chargesNeedingAttention(token as string, {
        kind: kind ?? undefined,
        limit: STUCK_PAGE_LIMIT,
      }),
    enabled: Boolean(token) && podeVer,
    refetchInterval: STUCK_REFRESH_MS,
    refetchIntervalInBackground: false,
    /*
     * A FICHA ESCOLHIDA NAO PODE APAGAR O PAINEL.
     *
     * A classe entra na chave da consulta, entao escolher uma ficha cria uma
     * consulta NOVA, que nasce `pending`. No Caixa, onde este painel e `quiet`,
     * `pending` significa `return null`: o painel inteiro sumia da tela no
     * clique e voltava um instante depois — inclusive as fichas, e o dedo do
     * operador ficava sobre um espaco vazio. Medido no navegador: apos o
     * clique, `.rep-stuck` era outro no do DOM.
     *
     * A resposta anterior fica no lugar ate a nova chegar. Nada e inventado: e
     * a ultima leitura de verdade, e o resumo por classe (que ignora o filtro)
     * continua igual nas duas.
     */
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === scopeKey
        ? keepPreviousData(previousData)
        : undefined,
  });

  function canReview(
    permission:
      "bill.payment.register" | "bill.payment.reverse" = "bill.payment.reverse",
  ) {
    return (
      Boolean(token) &&
      podeVer &&
      can(permission) &&
      !user?.supportSession &&
      online &&
      navigator.onLine &&
      query.isSuccess &&
      !query.isPlaceholderData &&
      query.dataUpdatedAt > 0 &&
      isRemoteAuthorityKnown(
        deriveRemoteDataState({
          signals: [query],
          hasData: query.data !== undefined,
          isEmpty: false,
          online,
          staleAfterMs: STUCK_AUTHORITY_MS,
        }),
      )
    );
  }
  const reviewCharge = query.data?.data.find(
    (charge) => charge.id === reviewId,
  );
  useEffect(() => setReviewId(null), [scopeKey]);
  const contagens = query.data?.summary.byKind;
  const linhas = useMemo(() => query.data?.data ?? [], [query.data]);

  // A linha que o alerta apontou precisa ficar VISIVEL, e nao so existir na
  // pagina: quem clicou no aviso veio atras de uma cobranca especifica.
  const linhaFocada = useRef<HTMLTableRowElement | null>(null);
  useEffect(() => {
    if (!chargeFocado || linhas.length === 0) return;
    linhaFocada.current?.scrollIntoView({ block: "center" });
  }, [chargeFocado, linhas]);

  if (!podeVer) {
    if (quiet) return null;
    return (
      <section className="rep-stuck">
        <StuckHeader t={t} />
        <div className="cust-muted">{t("reports.stuck.noPermission")}</div>
      </section>
    );
  }

  /*
   * NO CAIXA, SILENCIO E BOA NOTICIA — e so depois da resposta chegar.
   *
   * Enquanto a consulta nao respondeu nao ha o que mostrar; um bloco vazio
   * piscando no meio do fechamento seria ruido. O que o silencio NUNCA cobre e
   * a falha: `isError` continua desenhando, porque "nao consegui olhar" e o
   * oposto de "nao ha nada".
   *
   * O corte usa o RESUMO, e nao o total da pagina: o resumo ignora o filtro, e
   * cortar pelo total faria o painel sumir debaixo do dedo de quem acabou de
   * escolher uma classe zerada.
   */
  const nadaPreso =
    contagens !== undefined &&
    Object.values(contagens).every((total) => total === 0);
  if (quiet && (query.isPending || (query.isSuccess && nadaPreso))) return null;

  return (
    <section className="rep-stuck">
      <StuckHeader t={t} />

      {veioDeAlerta && (
        <p className="rep-stuck-focus">
          {t("reports.stuck.focus")}
          <a href={stuckChargeHref(null)}>{t("reports.stuck.clearFocus")}</a>
        </p>
      )}

      {/*
       * CINCO FICHAS, UMA EXPLICACAO — 08/09/2026.
       *
       * Cada ficha trazia o "por que" E o "o que fazer" ao mesmo tempo: cinco
       * cartoes com dois paragrafos cada, dez blocos de texto juridico antes de
       * qualquer numero, e isso e a PRIMEIRA coisa da tela de Caixa. Foi assim
       * que ela foi reportada ("mais simples no sentido de entender o que ta
       * acontecendo").
       *
       * A ficha passa a dizer so o que uma ficha diz: quantas e de que tipo. A
       * explicacao continua inteira, palavra por palavra — mas embaixo, e
       * respondendo a ficha ESCOLHIDA. Quem esta com uma devolucao morta na mao
       * le sobre devolucao morta, nao sobre as outras quatro.
       */}
      <div className="rep-stuck-filters">
        {/*
         * "Tudo" NAO tem numero, e a ausencia e a parte honesta: o resumo por
         * classe nao se soma (uma cobranca pode estar em duas) e o servidor so
         * manda o total do conjunto PEDIDO. Somar as quatro fichas daria um
         * numero maior que a verdade. O total do conjunto inteiro aparece por
         * extenso embaixo, e so quando ele e o conjunto que esta sendo pedido.
         */}
        <button
          type="button"
          className={`rep-stuck-card is-all${kind === null ? " is-active" : ""}`}
          onClick={() => setKind(null)}
          aria-pressed={kind === null}
        >
          <strong>{t("reports.stuck.all")}</strong>
        </button>
        {CHARGE_ATTENTION_KINDS.map((classe) => {
          const total = contagens?.[classe];
          return (
            <button
              key={classe}
              type="button"
              className={[
                "rep-stuck-card",
                `tone-${KIND_TONE[classe]}`,
                kind === classe ? "is-active" : "",
                total === 0 ? "is-clear" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => setKind(classe)}
              aria-pressed={kind === classe}
            >
              <span className="rep-stuck-count">
                {total === undefined ? "—" : total}
              </span>
              <strong>{t(`reports.stuck.kind.${classe}`)}</strong>
            </button>
          );
        })}
      </div>

      {/*
       * A explicacao do estado escolhido. Em "Tudo" nao ha um estado para
       * explicar, e o que serve ali e o aviso de que as contagens NAO SE SOMAM:
       * uma cobranca com estorno interrompido cuja devolucao tambem morreu
       * aparece em duas, e sem isso alguem soma os quatro numeros e vai
       * procurar a diferenca que nao existe.
       */}
      <div className="rep-stuck-why" aria-live="polite">
        {kind === null ? (
          <>
            {/*
             * `isPlaceholderData` marca a resposta ANTERIOR, que ainda esta na
             * tela enquanto a nova viaja. O total dela e o total de OUTRO
             * conjunto — voltar de uma classe para "Tudo" anunciaria por um
             * instante o total daquela classe como se fosse o de tudo. Numero
             * de conjunto so sai quando e o conjunto que foi pedido.
             */}
            {query.isSuccess && !query.isPlaceholderData && (
              <p className="rep-stuck-lead">
                {t("reports.stuck.summaryCount", { count: query.data.total })}
              </p>
            )}
            <p className="rep-stuck-note">{t("reports.stuck.summaryHint")}</p>
          </>
        ) : (
          <>
            <p>{t(`reports.stuck.why.${kind}`)}</p>
            <p className="rep-stuck-do">{t(`reports.stuck.action.${kind}`)}</p>
          </>
        )}
      </div>

      {reviewCharge && (
        <StuckRefundReview
          key={`${scopeKey}:${reviewCharge.id}:${reviewCharge.refundIntent?.id}`}
          token={token}
          scopeKey={scopeKey}
          charge={reviewCharge}
          canReview={canReview}
          reloadCharge={async () => {
            const fresh = await query.refetch({ throwOnError: true });
            if (
              !fresh.isSuccess ||
              fresh.isPlaceholderData ||
              fresh.dataUpdatedAt <= 0
            )
              return undefined;
            return fresh.data?.data.find((charge) => charge.id === reviewId);
          }}
          onClose={() => setReviewId(null)}
        />
      )}
      {terminalReviewId &&
        query.data?.data.some((charge) => charge.id === terminalReviewId) && (
          <TerminalChargeReview
            key={`${scopeKey}:${terminalReviewId}`}
            token={token}
            scopeKey={scopeKey}
            charge={query.data.data.find(
              (charge) => charge.id === terminalReviewId,
            )!}
            canReview={() => canReview("bill.payment.register")}
            canRefund={() => canReview("bill.payment.reverse")}
            onClose={() => setTerminalReviewId(null)}
          />
        )}
      {query.isSuccess && !canReview() && can("bill.payment.reverse") && (
        <p className="rep-stuck-note">
          {t(
            user?.supportSession
              ? "billing.providerRefund.review.directSessionRequired"
              : "billing.providerRefund.review.refreshRequired",
          )}{" "}
          {!user?.supportSession && (
            <button
              type="button"
              className="ds-btn ds-btn-secondary ds-btn-sm"
              disabled={!online || query.isFetching}
              onClick={() => void query.refetch()}
            >
              {t("alerts.control.refresh")}
            </button>
          )}
        </p>
      )}

      {query.isPending && (
        <div className="cust-muted">{t("reports.stuck.loading")}</div>
      )}

      {query.isError && (
        <div className="rep-stuck-error">
          <AlertTriangle size={15} />
          <span>{t("reports.stuck.error")}</span>
          <button
            type="button"
            className="ds-btn ds-btn-secondary ds-btn-sm"
            onClick={() => void query.refetch()}
          >
            <RefreshCcw size={13} />
            {t("common.retry")}
          </button>
        </div>
      )}

      {query.isSuccess && (
        <>
          <Table
            columns={[
              t("reports.columns.stuckKind"),
              t("reports.columns.value"),
              t("reports.columns.fee"),
              t("reports.columns.net"),
              t("reports.columns.settlementDate"),
              t("reports.columns.provider"),
              t("reports.columns.card"),
              t("reports.columns.linkedTo"),
              t("reports.columns.refund"),
              t("reports.columns.updatedAt"),
              t("reports.columns.reason"),
            ]}
            /*
             * "Nada preso" e a resposta do conjunto INTEIRO. Com uma classe
             * escolhida, a lista vazia diz apenas que aquela classe esta
             * limpa — e as outras podem estar cheias. A frase de conjunto ali
             * seria falsa, e falsa sobre dinheiro.
             */
            empty={t(
              kind === null ? "reports.stuck.empty" : "reports.stuck.emptyKind",
            )}
            rowKey={(indice) => linhas[indice]?.id ?? String(indice)}
            rowClassName={(indice) =>
              linhas[indice]?.id === chargeFocado ? "is-focused" : ""
            }
            rowRef={(indice) =>
              linhas[indice]?.id === chargeFocado ? linhaFocada : undefined
            }
            rows={linhas.map((cobranca) =>
              stuckRow(
                t,
                cobranca,
                cobranca.refundIntent?.status === "DEAD_LETTER" &&
                  can("bill.payment.reverse") ? (
                  <button
                    type="button"
                    className="ds-btn ds-btn-secondary ds-btn-sm"
                    disabled={!canReview() || !cobranca.refundIntent.id}
                    onClick={() => setReviewId(cobranca.id)}
                  >
                    {t(
                      cobranca.refundIntent.id
                        ? "billing.providerRefund.review.action"
                        : "billing.providerRefund.review.refreshRequired",
                    )}
                  </button>
                ) : cobranca.attention === "TERMINAL_REVIEW" ||
                  cobranca.attention === "TERMINAL_LATE_PAYMENT" ? (
                  <button
                    type="button"
                    className="ds-btn ds-btn-secondary ds-btn-sm"
                    disabled={!canReview("bill.payment.register")}
                    onClick={() => setTerminalReviewId(cobranca.id)}
                  >
                    {t("reports.terminalReview.open")}
                  </button>
                ) : null,
              ),
            )}
          />
          {query.data.total > linhas.length && (
            <p className="rep-stuck-note">
              {t("reports.stuck.more", {
                count: query.data.total - linhas.length,
              })}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function StuckHeader({ t }: { t: Translator }) {
  return (
    <header className="rep-section-head">
      <h3>
        <AlertTriangle size={15} /> {t("reports.stuck.title")}
      </h3>
      <p>{t("reports.stuck.desc")}</p>
    </header>
  );
}

/** Uma cobranca presa em colunas — cada celula responde uma pergunta. */
function stuckRow(
  t: Translator,
  cobranca: ChargeNeedingAttention,
  reviewAction?: React.ReactNode,
): React.ReactNode[] {
  const naoInformado = t("reports.gateway.notInformed");
  const dicaNulo = t("reports.gateway.notInformedHint");
  const nulo = (key: string) => (
    <em key={key} className="rep-null" title={dicaNulo}>
      {naoInformado}
    </em>
  );

  return [
    <span
      key="kind"
      className={`rep-stuck-pill tone-${KIND_TONE[cobranca.attention]}`}
      title={t(`reports.stuck.why.${cobranca.attention}`)}
    >
      {t(`reports.stuck.kind.${cobranca.attention}`)}
      {/*
        A DISPUTA TEM DOIS MOMENTOS e o rotulo precisa dizer qual: aberta
        (ainda da para responder no provedor) ou consumada (o dinheiro ja
        saiu). O status cru do provedor vai no `title`, para quem for citar
        ao suporte dele.
      */}
      {cobranca.attention === "DISPUTE" && (
        <small
          className="rep-stuck-ref"
          title={cobranca.disputeDetail ?? undefined}
        >
          {t(
            cobranca.status === "CHARGED_BACK"
              ? "reports.stuck.dispute.consumed"
              : "reports.stuck.dispute.open",
          )}
        </small>
      )}
    </span>,
    money(cobranca.amountCents),
    cobranca.feeCents === null ? nulo("fee") : money(cobranca.feeCents),
    cobranca.netCents === null ? nulo("net") : money(cobranca.netCents),
    cobranca.settlementDate === null
      ? nulo("settlement")
      : formatDate(cobranca.settlementDate),
    <span key="provider" title={cobranca.providerChargeId ?? undefined}>
      {cobranca.provider}
      {cobranca.providerChargeId ? (
        <small className="rep-stuck-ref">{cobranca.providerChargeId}</small>
      ) : (
        <small className="rep-stuck-ref">
          {t("reports.stuck.noProviderId")}
        </small>
      )}
    </span>,
    cardLabel(cobranca),
    linkLabel(t, cobranca),
    <div key="refund-review">
      {refundLabel(t, cobranca)}
      {reviewAction}
    </div>,
    formatDateTime(cobranca.updatedAt),
    <span key="reason" className="rep-stuck-reason">
      {cobranca.settleError ?? t("reports.stuck.noReason")}
    </span>,
  ];
}

/** Bandeira e final do cartao. Traco quando o trilho nao e de cartao. */
function cardLabel(cobranca: ChargeNeedingAttention): string {
  if (!cobranca.cardBrand && !cobranca.cardLast4) return "—";
  const partes = [cobranca.cardBrand, cobranca.cardLast4]
    .filter(Boolean)
    .join(" ****");
  return cobranca.installments && cobranca.installments > 1
    ? `${partes} ${cobranca.installments}x`
    : partes;
}

/**
 * CONTRA O QUE ESTA COBRANCA APONTA. A invariante e do banco
 * (`PaymentCharge_exactly_one_target`): exatamente um preenchido. O pre-pago do
 * link publico nasce apontando para o TICKET porque conta ainda nao existe.
 */
function linkLabel(t: Translator, cobranca: ChargeNeedingAttention): string {
  if (cobranca.billSplitId) return t("reports.stuck.linked.split");
  if (cobranca.billId) return t("reports.stuck.linked.bill");
  if (cobranca.publicOrderTicketId) return t("reports.stuck.linked.ticket");
  return t("reports.stuck.linked.none");
}

/** O journal da devolucao em uma celula: estado, tentativas e o que falhou. */
function refundLabel(
  t: Translator,
  cobranca: ChargeNeedingAttention,
): React.ReactNode {
  const estorno = cobranca.refundIntent;
  if (!estorno) return t("reports.stuck.refund.none");
  const estado = t(`reports.stuck.refund.status.${estorno.status}`);
  const detalhes = [
    estorno.outcome
      ? t(`reports.stuck.refund.outcome.${estorno.outcome}`)
      : null,
    estorno.providerRefundedCents !== null
      ? t("reports.stuck.refund.providerRefunded", {
          value: money(estorno.providerRefundedCents),
        })
      : null,
    estorno.lastErrorCode
      ? t("reports.stuck.refund.lastError", { code: estorno.lastErrorCode })
      : null,
    estorno.deadLetteredAt
      ? t("reports.stuck.refund.deadLetteredAt", {
          when: formatDateTime(estorno.deadLetteredAt),
        })
      : estorno.nextAttemptAt
        ? t("reports.stuck.refund.nextAttempt", {
            when: formatDateTime(estorno.nextAttemptAt),
          })
        : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <span key="refund" title={detalhes || undefined}>
      {t("reports.stuck.refund.attempts", {
        status: estado,
        count: estorno.attempts,
      })}
    </span>
  );
}

/* --------------------------------------------------------------- shared */

function Metric({
  label,
  value,
  hint,
  big,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  big?: boolean;
  tone?: "ok" | "attention" | "danger";
}) {
  return (
    <div
      className={["rep-metric", big ? "is-big" : "", tone ? `is-${tone}` : ""]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="rep-metric-top">
        <span>{label}</span>
      </div>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

/**
 * A tabela do painel. Nao reusa a de `ReportsCenter` porque esta precisa
 * marcar UMA linha — a que o alerta apontou — e rolar ate ela.
 */
function Table({
  columns,
  rows,
  empty,
  rowKey,
  rowClassName,
  rowRef,
}: {
  columns: string[];
  rows: React.ReactNode[][];
  empty: string;
  rowKey?: (index: number) => string;
  rowClassName?: (index: number) => string;
  rowRef?: (
    index: number,
  ) => React.RefObject<HTMLTableRowElement | null> | undefined;
}) {
  const { t } = useTranslation();
  if (rows.length === 0)
    return <div className="cust-muted">{empty || t("reports.empty")}</div>;
  return (
    <div className="rep-table-wrap">
      <table className="rep-table">
        <thead>
          <tr>
            {columns.map((coluna) => (
              <th key={coluna}>{coluna}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((linha, indice) => (
            <tr
              key={rowKey ? rowKey(indice) : indice}
              className={rowClassName?.(indice)}
              ref={rowRef?.(indice)}
            >
              {linha.map((celula, coluna) => (
                <td key={coluna}>{celula}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function money(cents: number): string {
  return formatCurrency(cents);
}

/**
 * O rotulo do metodo, com as origens de CARTAO separadas — maquininha do
 * sistema (credito e debito, que liquidam em prazos diferentes), maquininha de
 * outra adquirente e cartao do link sao tres extratos distintos.
 */
const METHOD_KEY: Record<string, string> = {
  CASH: "reports.methods.cash",
  CREDIT_MACHINE: "reports.methods.credit",
  DEBIT_MACHINE: "reports.methods.debit",
  PIX_EXTERNAL: "reports.methods.pix",
  PIX_ONLINE: "reports.methods.pixOnline",
  CARD_ONLINE: "reports.methods.cardOnline",
  CARD_TERMINAL_CREDIT: "reports.methods.cardTerminalCredit",
  CARD_TERMINAL_DEBIT: "reports.methods.cardTerminalDebit",
  VOUCHER: "reports.methods.voucher",
  COURTESY: "reports.methods.courtesy",
  CHANNEL_PREPAID: "reports.methods.channelPrepaid",
  PENDING: "reports.methods.pending",
};

function methodLabel(t: Translator, method: string): string {
  const chave = METHOD_KEY[method];
  return chave ? t(chave) : method;
}
