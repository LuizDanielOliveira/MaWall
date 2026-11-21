/**
 * O DETALHE DE UM AVISO (pagina filha da folha): quando abriu, onde, os fatos
 * que o servidor da (`GET /operational-alerts/:id/context`, so os que vieram),
 * o que fazer, e "Estou cuidando".
 *
 * "Estou cuidando" (`PATCH /:id/acknowledge`, `alert.manage`):
 *  - a confirmacao aparece no PROPRIO botao ("Anotado"); depois o detalhe diz
 *    que voce assumiu e desde quando;
 *  - falha (403, 409, ja encerrado, rede) vira frase curta logo abaixo e o
 *    botao volta ao normal; a nova tentativa repete a MESMA `Idempotency-Key`
 *    (uma chave por intencao, `ownerIntentKey()` guardada no `useRef`);
 *  - sem `alert.manage`: so leitura, sem botao.
 *
 * Link direto para um aviso que ja nao esta aberto: diz que foi resolvido (com
 * a hora) ou que nao existe mais. Nunca tela vazia.
 *
 * "iFood da <marca> fechou" (`PARTNER_STORE_CLOSED`, F6): um cartao com a
 * marca (nome e logo, quando a lista de marcas esta no app), a situacao
 * (fechada x em pausa), ate quando (hora da FILIAL) e o motivo, so o que veio.
 * A acao honesta e "Ver em Lojas" (`settings.view`), que poe a lente na marca
 * do aviso quando da: reabrir e na aba Lojas, nunca daqui. E a linha do pe diz
 * a verdade do tempo: o aviso some sozinho em ate uns 5 minutos depois de
 * reabrir (a leitura no parceiro e espacada). A tela nunca o da por resolvido.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OperationalAlert } from "../../../lib/api";
import { ApiError } from "../../../lib/api-error";
import {
  acknowledgeFailure,
  acknowledgedLocally,
  alertAdvice,
  alertCare,
  alertClock,
  alertFacts,
  alertScopeName,
  isActiveAlert,
  partnerPauseUntil,
  partnerStoreAction,
  partnerStoreFacts,
  type OwnerAckFailure,
  type OwnerAlertFact,
} from "../../../lib/owner-alerts-model";
import { alertTone } from "../../../lib/owner-today-model";
import { alertsKeys } from "./alerts-api";
import { ownerApi, ownerIntentKey } from "../../owner-api";
import { OwnerIcon } from "../../ui/Icon";
import { BrandMark } from "../../ui/Marks";
import { Empty, ErrorRetry, Loading } from "../../ui/States";
import { useOwner } from "../../use-owner";
import { useAgeLabel } from "./use-age-label";
import { useAlertContext, type AlertsData } from "./use-alerts-data";

/** Quanto o "Anotado" fica no botao antes de virar a linha "voce esta cuidando". */
const DONE_MS = 1400;

const statusOf = (error: unknown) => (error instanceof ApiError ? error.status : 0);

export function AlertDetail({ id, data }: { id: string; data: AlertsData }) {
  const { t } = useTranslation();
  const { access, lens, region, user, money, count, openTab } = useOwner();
  const queryClient = useQueryClient();
  const ageLabel = useAgeLabel();

  const fromList = data.active.data?.find((alert) => alert.id === id) ?? null;
  const context = useAlertContext(id);

  // A lista ativa e a verdade do momento; o contexto completa (e conta o
  // aviso que ja saiu da lista: resolvido ou encerrado).
  const alert: OperationalAlert | null = fromList ?? context.data?.alert ?? null;

  const intent = useRef<string | null>(null);
  const [ack, setAck] = useState<"idle" | "saving" | "done">("idle");
  const [failure, setFailure] = useState<OwnerAckFailure | null>(null);
  useEffect(() => {
    if (ack !== "done") return;
    const timer = window.setTimeout(() => setAck("idle"), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [ack]);

  const missing = context.isError && statusOf(context.error) === 404 && !fromList;
  if (missing) {
    return (
      <Empty className="ow-card" height="7rem" icon="check">
        {t("owner.alerts.detail.missing")}
      </Empty>
    );
  }
  if (!alert) {
    if (context.isError) {
      return (
        <ErrorRetry className="ow-card" height="7rem" busy={context.isFetching} onRetry={() => void context.refetch()} />
      );
    }
    return <Loading height="7rem" lines={2} />;
  }

  const active = isActiveAlert(alert);
  const scope = alertScopeName(alert, lens.brands) ?? t("owner.alerts.house");
  const care = alertCare(alert, user.id, data.people.data);
  const advice = alertAdvice(context.data ?? null);
  const facts = context.data ? alertFacts(context.data.details) : [];
  const opened = alertClock(alert.createdAt, region);
  const age = ageLabel(alert.createdAt, data.now);
  const canAck = access.can.alertsManage && active && (alert.status !== "ACKNOWLEDGED" || ack !== "idle");

  // A loja do parceiro fechada (F6): o card proprio e a acao honesta.
  const partner = partnerStoreFacts(alert, lens.brands);
  const storesAction = partnerStoreAction({
    alert,
    canStores: access.can.stores,
    selectable: lens.selectable,
    lensBrandId: lens.brandId,
    lensOptionIds: lens.options.map((option) => option.id),
  });
  const channelName = partner ? t(`owner.alerts.partner.channel.${partner.channel ?? "none"}`) : "";
  const partnerName = partner
    ? (partner.brand?.name ?? (partner.mainStore ? t("owner.alerts.partner.house") : channelName))
    : "";
  const pauseUntil = partner?.pausedUntil ? partnerPauseUntil(partner.pausedUntil, region, data.now) : null;
  const goToStores = () => {
    // A aba Lojas mostra a marca da lente: com a marca do aviso, ela abre nele.
    if (storesAction.selectBrandId) lens.select(storesAction.selectBrandId);
    openTab("lojas");
  };

  const factValue = (fact: OwnerAlertFact) => {
    if (fact.kind === "minutes") return t("owner.alerts.detail.minutes", { count: Number(fact.value) });
    if (fact.kind === "money") return money(Number(fact.value));
    if (fact.kind === "count") return count(Number(fact.value));
    if (fact.kind === "clock") return alertClock(String(fact.value), region) ?? "";
    if (fact.kind === "stock") {
      const amount = new Intl.NumberFormat(region.locale, { maximumFractionDigits: 3 }).format(Number(fact.value));
      return fact.unit ? `${amount} ${fact.unit}` : amount;
    }
    return String(fact.value);
  };

  const acknowledge = async () => {
    if (ack !== "idle") return;
    // Uma chave por INTENCAO: a nova tentativa depois de uma falha repete esta.
    intent.current ??= ownerIntentKey();
    setFailure(null);
    setAck("saving");
    try {
      await ownerApi.acknowledgeAlert(id, { idempotencyKey: intent.current });
      intent.current = null;
      const at = Date.now();
      queryClient.setQueryData<OperationalAlert[]>(alertsKeys.active(), (list) =>
        list?.map((item) => (item.id === id ? acknowledgedLocally(item, user.id, at) : item)),
      );
      setAck("done");
    } catch (error) {
      setAck("idle");
      const kind = acknowledgeFailure(statusOf(error));
      setFailure(kind);
      // Ja encerrado ou mudou: a tela volta a verdade do servidor. A chave da
      // intencao NAO muda: "Estou cuidando" de novo e a mesma intencao.
      if (kind === "closed" || kind === "conflict") {
        void queryClient.invalidateQueries({ queryKey: alertsKeys.active(), exact: true });
        void queryClient.invalidateQueries({ queryKey: alertsKeys.context(id), exact: true });
      }
      return;
    }
    // Releia do servidor depois de escrever.
    void queryClient.invalidateQueries({ queryKey: alertsKeys.active(), exact: true });
    void queryClient.invalidateQueries({ queryKey: alertsKeys.context(id), exact: true });
  };

  let closedNote: string | null = null;
  if (!active) {
    const at = alertClock(alert.resolvedAt, region);
    closedNote =
      alert.status === "DISMISSED"
        ? t("owner.alerts.detail.dismissed")
        : at
          ? t("owner.alerts.detail.resolvedAt", { time: at })
          : t("owner.alerts.detail.resolved");
  }

  const careTime = care ? alertClock(care.at, region) : null;
  const careText = care
    ? care.mine
      ? t("owner.alerts.detail.careMine", { time: careTime ?? "" })
      : care.name
        ? t("owner.alerts.detail.careName", { name: care.name, time: careTime ?? "" })
        : t("owner.alerts.detail.careSomeone", { time: careTime ?? "" })
    : null;

  return (
    <div className="ow-alert-detail">
      {closedNote ? (
        <p className="ow-alert-detail__note ow-alert-detail__note--ok ow-in" data-ow-message="" role="status">
          <OwnerIcon name="check" />
          <span>{closedNote}</span>
        </p>
      ) : null}

      <dl className="ow-card ow-facts ow-in" aria-label={t("owner.alerts.detail.facts")}>
        <div className="ow-facts__row">
          <dt>{t("owner.alerts.detail.severity")}</dt>
          <dd>
            <span className={`ow-alert-pill ow-alert-pill--${alertTone(alert.severity)}`}>
              {t(`owner.alerts.severity.${alert.severity}`)}
            </span>
          </dd>
        </div>
        {opened ? (
          <div className="ow-facts__row">
            <dt>{t("owner.alerts.detail.opened")}</dt>
            <dd>{age ? t("owner.alerts.detail.openedValue", { age, time: opened }) : opened}</dd>
          </div>
        ) : null}
        {partner ? null : (
          <div className="ow-facts__row">
            <dt>{t("owner.alerts.detail.where")}</dt>
            <dd>{scope}</dd>
          </div>
        )}
        {facts.map((fact) => (
          <div key={fact.key} className="ow-facts__row">
            <dt>{t(`owner.alerts.detail.fact.${fact.key}`)}</dt>
            <dd>{factValue(fact)}</dd>
          </div>
        ))}
      </dl>

      {partner ? (
        <section className="ow-card ow-partner ow-in" aria-label={t("owner.alerts.partner.title")} data-ow-partner={partner.state ?? "unknown"}>
          <div className="ow-partner__head">
            <span className="ow-partner__mark">
              <BrandMark name={partnerName} logoUrl={partner.brand?.logoUrl ?? null} size={44} square />
              <span className="ow-partner__badge" aria-hidden="true">
                <OwnerIcon name="lojas" />
              </span>
            </span>
            <span className="ow-partner__name">
              <strong>{partnerName}</strong>
              {partnerName !== channelName ? <small>{channelName}</small> : null}
            </span>
          </div>
          <dl className="ow-partner__facts">
            <div className="ow-facts__row">
              <dt>{t("owner.alerts.partner.stateLabel")}</dt>
              <dd>
                <span className="ow-alert-pill ow-alert-pill--crit">
                  {t(`owner.alerts.partner.state.${partner.state ?? "unknown"}`)}
                </span>
              </dd>
            </div>
            {partner.state === "PAUSED" ? (
              <div className="ow-facts__row">
                <dt>{t("owner.alerts.partner.until")}</dt>
                <dd>
                  {pauseUntil
                    ? pauseUntil.sameDay
                      ? t("owner.alerts.partner.untilToday", { time: pauseUntil.time })
                      : t("owner.alerts.partner.untilOther", { date: pauseUntil.date, time: pauseUntil.time })
                    : t("owner.alerts.partner.untilNone")}
                </dd>
              </div>
            ) : null}
            {partner.reason ? (
              <div className="ow-facts__row ow-facts__row--long">
                <dt>{t("owner.alerts.partner.reason")}</dt>
                <dd>{partner.reason}</dd>
              </div>
            ) : null}
          </dl>
          {active && storesAction.show ? (
            <button
              type="button"
              className="ow-btn-soft ow-partner__go"
              aria-label={t("owner.alerts.partner.openLabel", { name: partnerName })}
              onClick={goToStores}
            >
              <OwnerIcon name="lojas" />
              <span>{t("owner.alerts.partner.open")}</span>
            </button>
          ) : active ? (
            <p className="ow-partner__where" data-ow-message="">
              {partner.channel
                ? t("owner.alerts.partner.reopenWhere", { channel: channelName })
                : t("owner.alerts.partner.reopenWhereAny")}
            </p>
          ) : null}
        </section>
      ) : null}

      {active && advice.text ? (
        <section className="ow-card ow-advice ow-in">
          <h3>{t("owner.alerts.detail.advice")}</h3>
          <p>{advice.text}</p>
        </section>
      ) : null}

      {active && careText && ack === "idle" ? (
        <p className="ow-alert-detail__note ow-alert-detail__note--ok ow-in" data-ow-message="" role="status">
          <OwnerIcon name="check" />
          <span>{careText}</span>
        </p>
      ) : null}

      {canAck ? (
        <div className="ow-ack">
          <button
            type="button"
            className={ack === "done" ? "ow-ack__btn ow-ack__btn--done" : "ow-ack__btn"}
            onClick={() => void acknowledge()}
            // Sem `disabled`: o "Anotado" e a confirmacao, nao um botao apagado.
            aria-disabled={ack !== "idle" || undefined}
            aria-busy={ack === "saving" || undefined}
          >
            {ack === "done" ? <OwnerIcon name="check" /> : null}
            {ack === "saving" ? <OwnerIcon name="retry" className="ow-icon--spin" /> : null}
            <span>
              {ack === "done"
                ? t("owner.alerts.detail.acked")
                : ack === "saving"
                  ? t("owner.alerts.detail.acking")
                  : t("owner.alerts.detail.ack")}
            </span>
          </button>
          {failure ? (
            <p className="ow-ack__error" data-ow-message="" role="alert">
              {t(`owner.alerts.detail.error.${failure}`)}
            </p>
          ) : null}
        </div>
      ) : null}

      {active ? (
        <p className="ow-alert-detail__fine" data-ow-message="">
          {advice.causeGone
            ? t("owner.alerts.detail.causeGone")
            : partner
              ? t("owner.alerts.partner.delay")
              : t("owner.alerts.detail.autoClose")}
        </p>
      ) : null}
    </div>
  );
}
