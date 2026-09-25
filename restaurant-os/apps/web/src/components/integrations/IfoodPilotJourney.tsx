import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, Clock3 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { api, type IntegrationConnection } from "../../lib/api";
import {
  ifoodPilotJourney,
  type IfoodPilotStep,
} from "../../lib/ifood-pilot-journey";
import { formatDateTime } from "../../ui/formatters";

const PREFIX = "integrations.center.onboarding";

/**
 * PASSO A PASSO DO PILOTO, NO CARTAO DA CONEXAO (25/09/2026).
 *
 * Seis passos, cada um com quem faz e o estado lido do sistema
 * (`ifoodPilotJourney`). A barra de cima conta os passos feitos. Nada aqui
 * afirma "recebendo pedidos" sem uma leitura recente do iFood.
 *
 * Autoridade e vinculos so sao lidos com `canReadPilot` (o mesmo gate da tela
 * de preparo), pelas MESMAS chaves de cache dela: quem abre o preparo nao
 * paga uma segunda leitura. Sem esse acesso, os dois passos dizem onde isso
 * se faz, sem inventar estado.
 */
export function IfoodPilotJourney({
  token,
  connection,
  check,
  canReadPilot,
  ordersPilot,
}: {
  token: string;
  connection: IntegrationConnection;
  check?: { ok: boolean; revision: number; code?: string | null } | null;
  canReadPilot: boolean;
  ordersPilot: boolean;
}) {
  const { t } = useTranslation();
  const live =
    connection.status === "ACTIVE" || connection.status === "DEGRADED";
  const authority = useQuery({
    queryKey: ["integrations", connection.publicId, "authority"],
    queryFn: () => api.fetchIntegrationAuthority(token, connection.publicId),
    staleTime: 60_000,
    enabled: canReadPilot,
  });
  const links = useQuery({
    queryKey: ["integrations", connection.publicId, "product-links", ""],
    queryFn: () => api.integrationProductLinks(token, connection.publicId, ""),
    staleTime: 15_000,
    refetchInterval: live ? 30_000 : false,
    enabled: canReadPilot,
  });
  const journey = ifoodPilotJourney({
    connection,
    check,
    authority: canReadPilot ? authority.data : undefined,
    links: canReadPilot ? links.data : undefined,
  });
  const count = t(`${PREFIX}.journey.count`, {
    done: journey.done,
    total: journey.total,
  });

  return (
    <section className="ifood-journey" aria-label={t(`${PREFIX}.progressAria`)}>
      <header className="ifood-journey-head">
        <span className="ifood-eyebrow">{t(`${PREFIX}.journey.title`)}</span>
        <strong>{count}</strong>
      </header>
      <div
        className="ifood-journey-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={journey.total}
        aria-valuenow={journey.done}
        aria-valuetext={count}
      >
        {journey.steps.map((step) => (
          <span key={step.key} className={`is-${step.state}`} />
        ))}
      </div>
      <ol className="ifood-journey-steps">
        {journey.steps.map((step, index) => (
          <li key={step.key} className={`is-${step.state}`}>
            <span className="ifood-journey-mark">
              {step.state === "done" ? (
                <Check size={15} aria-hidden="true" />
              ) : step.state === "blocked" ? (
                <AlertTriangle size={15} aria-hidden="true" />
              ) : step.state === "waiting" ? (
                <Clock3 size={15} aria-hidden="true" />
              ) : (
                index + 1
              )}
            </span>
            <div>
              <strong>{stepTitle(step, t)}</strong>
              <small>{stepHint(step, t, ordersPilot)}</small>
              {step.state !== "done" && (
                <em className="ifood-journey-owner">
                  {t(`${PREFIX}.journey.owner.${step.owner}`)}
                </em>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function stepTitle(step: IfoodPilotStep, t: TFunction): string {
  switch (step.key) {
    case "store":
      return t(`${PREFIX}.savedStep`);
    case "authorization":
      return t(`${PREFIX}.accessStep`);
    case "orders":
      return t(`${PREFIX}.ordersStep`);
    default:
      return t(`${PREFIX}.journey.${step.key}.title`);
  }
}

function stepHint(
  step: IfoodPilotStep,
  t: TFunction,
  ordersPilot: boolean,
): string {
  const at = (value?: string | null) =>
    value ? formatDateTime(value) : t(`${PREFIX}.journey.never`);
  // Sem leitura deste perfil: diz onde se faz, e se o piloto nem esta ligado.
  const elsewhere = t(
    ordersPilot ? `${PREFIX}.journey.elsewhere` : `${PREFIX}.journey.pilotOff`,
  );
  switch (step.key) {
    case "store":
      return step.state === "done"
        ? t(`${PREFIX}.savedHint`)
        : t(`${PREFIX}.journey.store.missing`);
    case "authorization":
      if (step.state === "done") {
        if (step.detail.via === "session") return t(`${PREFIX}.accessChecked`);
        if (step.detail.via === "live")
          return t(`${PREFIX}.journey.authorization.live`);
        return t(`${PREFIX}.journey.authorization.stored`, {
          time: at(step.detail.at),
        });
      }
      if (step.state === "blocked") {
        if (step.detail.code === "IFOOD_MERCHANT_NOT_OWNED")
          return t(`${PREFIX}.journey.authorization.notOwned`);
        if (step.detail.code === "IFOOD_MERCHANT_PROBE_FAILED")
          return t(`${PREFIX}.journey.authorization.probeFailed`);
        return t(`${PREFIX}.journey.authorization.failed`, {
          code: step.detail.code,
        });
      }
      return t(`${PREFIX}.journey.authorization.pending`);
    case "authority":
      if (step.state === "done")
        return t(
          step.detail.kitchen
            ? `${PREFIX}.journey.authority.done`
            : `${PREFIX}.journey.authority.doneNoKitchen`,
        );
      if (step.state === "blocked")
        return t(`${PREFIX}.journey.authority.blocked`);
      if (step.state === "unknown") return elsewhere;
      return t(`${PREFIX}.journey.authority.pending`);
    case "menu":
      if (step.state === "blocked")
        return t(`${PREFIX}.journey.menu.held`, { count: step.detail.held });
      if (step.state === "done")
        return typeof step.detail.total === "number"
          ? t(`${PREFIX}.journey.menu.done`, {
              linked: step.detail.linked,
              total: step.detail.total,
            })
          : t(`${PREFIX}.journey.menu.linked`, { count: step.detail.linked });
      if (step.state === "unknown") return elsewhere;
      return t(`${PREFIX}.journey.menu.pending`);
    case "release":
      return t(`${PREFIX}.journey.release.${step.state}`);
    case "orders":
      if (step.state === "done")
        return t(`${PREFIX}.journey.orders.done`, { time: at(step.detail.at) });
      if (step.state === "waiting")
        return step.detail.at
          ? t(`${PREFIX}.journey.orders.stale`, { time: at(step.detail.at) })
          : t(`${PREFIX}.journey.orders.waiting`);
      if (step.state === "blocked")
        return t(
          step.detail.code === "PAUSED"
            ? `${PREFIX}.journey.orders.paused`
            : `${PREFIX}.journey.orders.degraded`,
        );
      return t(`${PREFIX}.ordersHint`);
  }
}
