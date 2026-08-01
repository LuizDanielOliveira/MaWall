import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  ShieldCheck,
  UserRoundCog,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { api, type IntegrationReadinessItem } from "../../lib/api";
import { usePermissions } from "../../auth/permissions";

/**
 * PRONTIDAO PARA PRODUCAO.
 *
 * Esta e a tela que o dono abre no dia da virada. Cada linha responde tres
 * perguntas e nada mais: em que pe esta, QUEM resolve (nos ou ele, no Portal
 * do iFood) e qual e o passo exato.
 *
 * Duas regras que este arquivo existe para nao quebrar:
 *
 *  1. NENHUM texto de checklist mora aqui. O backend manda `key`; o texto vem
 *     do catalogo i18n por essa chave, nas duas linguas. Hardcode aqui faria a
 *     tela mentir em ingles e travar toda correcao de texto num deploy do
 *     front. `defaultValue` usa o texto que o backend mandou — assim um item
 *     NOVO do servidor aparece legivel em vez de sumir.
 *  2. `UNKNOWN` nunca conta como pronto. O placar soma READY e so READY; o
 *     resto e trabalho, inclusive o que nao da para provar daqui.
 */

const STATUS_ICON = {
  READY: CheckCircle2,
  BLOCKED: XCircle,
  ACTION_REQUIRED: AlertTriangle,
  UNKNOWN: CircleHelp,
} as const;

const STATUS_TONE = {
  READY: "is-ready",
  BLOCKED: "is-blocked",
  ACTION_REQUIRED: "is-action",
  UNKNOWN: "is-unknown",
} as const;

/**
 * Evidencia do servidor -> linhas `chave: valor`.
 *
 * Nao interpreta nem traduz: o valor e o que o backend mediu, e reescrever
 * aqui criaria uma segunda verdade. Valor nulo/objeto aninhado sai como JSON
 * em vez de virar `[object Object]`, e nada e inventado quando falta.
 */
function evidenceLines(evidence: IntegrationReadinessItem["evidence"]) {
  if (!evidence || typeof evidence !== "object") return [];
  return Object.entries(evidence).map(
    ([key, value]) =>
      `${key}: ${
        typeof value === "string" || typeof value === "number"
          ? value
          : JSON.stringify(value)
      }`,
  );
}

function ReadinessRow({ item }: { item: IntegrationReadinessItem }) {
  const { t } = useTranslation();
  const Icon = STATUS_ICON[item.status] ?? CircleHelp;
  const tone = STATUS_TONE[item.status] ?? "is-unknown";
  const title = t(`integrations.center.readiness.items.${item.key}.title`, {
    defaultValue: item.title,
  });
  const detail = t(`integrations.center.readiness.items.${item.key}.detail`, {
    defaultValue: item.detail,
  });
  return (
    <li className={`integration-readiness-item ${tone}`}>
      <Icon size={16} aria-hidden="true" />
      <div>
        <div className="integration-readiness-line">
          <strong>{title}</strong>
          <span className={`integration-readiness-chip ${tone}`}>
            {t(`integrations.center.readiness.status.${item.status}`)}
          </span>
          <span
            className={`integration-readiness-owner is-${item.owner.toLowerCase()}`}
          >
            {item.owner === "MERCHANT" ? (
              <UserRoundCog size={11} aria-hidden="true" />
            ) : (
              <ShieldCheck size={11} aria-hidden="true" />
            )}
            {t(`integrations.center.readiness.owner.${item.owner}`)}
          </span>
        </div>
        <p>{detail}</p>
        {/* `evidence` e o DADO que sustenta o status, como o servidor o
            calculou: `{lastSuccessfulSyncAt, ageMs}`, `{open: 3}`,
            `{productsWithoutMapping: 12}`. E um objeto — a tela achata em
            `chave: valor` em vez de descartar. Sem isto o operador nao
            distinguia uma parada de 6 minutos de uma de 6 dias. Objeto vazio
            nao vira um "—" fantasma. */}
        {evidenceLines(item.evidence).map((line) => (
          <code className="integration-readiness-evidence" key={line}>
            {line}
          </code>
        ))}
      </div>
    </li>
  );
}

export function IntegrationReadinessPanel({ token }: { token: string }) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const canView = can("settings.view");

  const readiness = useQuery({
    queryKey: ["integrations", "readiness"],
    queryFn: () => api.integrationReadiness(token),
    enabled: Boolean(token) && canView,
  });

  if (!canView) return null;

  const data = readiness.data ?? null;
  const items = data?.items ?? [];
  // Placar do servidor e a fonte; a contagem local so existe como rede de
  // seguranca se um payload antigo nao trouxer os totais. READY e o UNICO
  // status que conta — UNKNOWN nao e meio pronto.
  const readyCount =
    typeof data?.readyCount === "number"
      ? data.readyCount
      : items.filter((item) => item.status === "READY").length;
  const totalCount =
    typeof data?.totalCount === "number" ? data.totalCount : items.length;

  return (
    <section
      className="integration-subpanel integration-readiness"
      aria-labelledby="integration-readiness-title"
    >
      <header>
        <ShieldCheck size={16} aria-hidden="true" />
        <div>
          <strong id="integration-readiness-title">
            {t("integrations.center.readiness.title")}
          </strong>
          <span>{t("integrations.center.readiness.subtitle")}</span>
        </div>
        <span className="integration-readiness-score">
          {t("integrations.center.readiness.score", {
            ready: readyCount,
            total: totalCount,
          })}
        </span>
      </header>

      {readiness.isLoading ? (
        <p role="status">{t("integrations.center.readiness.loading")}</p>
      ) : readiness.isError ? (
        <div className="integration-readiness-error" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{t("integrations.center.readiness.loadError")}</span>
          <button
            type="button"
            className="cust-ghost"
            onClick={() => void readiness.refetch()}
          >
            {t("integrations.center.retry")}
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="integration-readiness-empty">
          {t("integrations.center.readiness.empty")}
        </p>
      ) : (
        <ul className="integration-readiness-list">
          {items.map((item) => (
            <ReadinessRow key={item.key} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}
