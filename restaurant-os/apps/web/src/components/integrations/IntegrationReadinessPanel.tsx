import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleHelp,
  ShieldCheck,
  UserRoundCog,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { type IntegrationReadinessItem } from "../../lib/api";
import {
  useIntegrationReadiness,
  type ReadinessAction,
} from "../../lib/integration-readiness";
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
 *
 * HIERARQUIA (2026-08-06). Antes os 14 itens saiam numa lista chapada, todos
 * do mesmo tamanho, num painel la embaixo. O checklist estava CERTO — dizia
 * "recebimento de eventos BLOQUEADO" e "produtos sem mapeamento: 1" — e
 * mesmo assim custou horas descobrir isso, porque o dono lia o badge verde do
 * topo e parava ali. Agora o painel abre pelo PROXIMO bloqueio, com o botao
 * que o resolve, e o resto fica colapsado: quem quiser auditar os 14 abre;
 * quem quiser trabalhar ve um passo por vez.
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
 * Item -> acao no proprio painel de integracoes. Lista EXPLICITA: um item sem
 * entrada aqui simplesmente nao ganha botao, o que e melhor do que oferecer um
 * atalho que nao resolve aquele item.
 */
const ITEM_ACTION: Record<string, ReadinessAction> = {
  connection_active: "test",
  polling_recent: "sync",
};

/**
 * Item -> ancora do painel que resolve. Sao ids que ja existem no DOM desta
 * tela; se um deles sumir, `focusPanel` nao acha e o clique vira no-op em vez
 * de erro — mas o teste de contrato abaixo existe para isso nao passar batido.
 */
const ITEM_ANCHOR: Record<string, string> = {
  products_unmapped: "integration-issues",
  catalog_published: "catalog-publication-title",
  commission_configured: "integration-commission-title",
  webhook_public_url: "integration-webhook-url-title",
};

// Only generic instructions change in the diagnostic. State-specific details
// from the server keep priority, including new detail codes unknown to this UI.
const READ_ONLY_DETAIL_ITEMS = new Set([
  "connection_active",
  "catalog_published",
  "products_unmapped",
  "commission_configured",
  "orders_awaiting_reprocess",
  "widget_configured",
]);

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

/**
 * Leva o olho ate o painel que resolve o item.
 *
 * `scrollIntoView` sozinho move a pagina e deixa o teclado para tras; por isso
 * o alvo tambem recebe foco. `tabindex=-1` e o jeito padrao de focar um
 * container que nao e controle. Respeita `prefers-reduced-motion`: rolagem
 * suave em quem pediu para nao animar e desconforto, nao charme.
 */
function focusPanel(anchorId: string) {
  if (typeof document === "undefined") return;
  const anchor = document.getElementById(anchorId);
  if (!anchor) return;
  const target = (anchor.closest("section") ?? anchor) as HTMLElement;
  const reduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({
    behavior: reduced ? "auto" : "smooth",
    block: "start",
  });
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

function ReadinessRow({
  item,
  readOnly,
}: {
  item: IntegrationReadinessItem;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const Icon = STATUS_ICON[item.status] ?? CircleHelp;
  const tone = STATUS_TONE[item.status] ?? "is-unknown";
  const title = t(`integrations.center.readiness.items.${item.key}.title`, {
    defaultValue: item.title,
  });
  const detailKey = item.detailCode
    ? `integrations.center.readiness.items.${item.key}.details.${item.detailCode}`
    : readOnly && READ_ONLY_DETAIL_ITEMS.has(item.key)
      ? `integrations.center.readiness.items.${item.key}.readOnlyDetail`
      : `integrations.center.readiness.items.${item.key}.detail`;
  const detail = t(detailKey, {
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

/**
 * O bloco de cima: UM item, o que trava agora, com o caminho para resolver.
 */
function NextBlocker({
  item,
  onAction,
  busyAction,
  readOnly,
}: {
  item: IntegrationReadinessItem;
  onAction?: (action: ReadinessAction) => void;
  busyAction?: ReadinessAction | null;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  const tone = STATUS_TONE[item.status] ?? "is-unknown";
  const Icon = STATUS_ICON[item.status] ?? CircleHelp;
  const title = t(`integrations.center.readiness.items.${item.key}.title`, {
    defaultValue: item.title,
  });
  const detailKey = item.detailCode
    ? `integrations.center.readiness.items.${item.key}.details.${item.detailCode}`
    : readOnly && READ_ONLY_DETAIL_ITEMS.has(item.key)
      ? `integrations.center.readiness.items.${item.key}.readOnlyDetail`
      : `integrations.center.readiness.items.${item.key}.detail`;
  const detail = t(detailKey, {
    defaultValue: item.detail,
  });
  const action = readOnly ? undefined : ITEM_ACTION[item.key];
  const anchor = readOnly ? undefined : ITEM_ANCHOR[item.key];
  const running = Boolean(action && busyAction === action);

  return (
    <div className={`integration-readiness-next ${tone}`}>
      <span className="integration-readiness-next-label">
        {t(
          readOnly
            ? "integrations.center.readiness.readOnly.nextLabel"
            : "integrations.center.readiness.next.label",
        )}
      </span>
      <div className="integration-readiness-line">
        <Icon size={16} aria-hidden="true" />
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
      {evidenceLines(item.evidence).map((line) => (
        <code className="integration-readiness-evidence" key={line}>
          {line}
        </code>
      ))}
      <div className="integration-readiness-next-actions">
        {action && onAction ? (
          <button
            type="button"
            className="cust-primary"
            onClick={() => onAction(action)}
            disabled={running}
          >
            {running
              ? t("integrations.center.readiness.next.running")
              : t(`integrations.center.readiness.next.actions.${action}`)}
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        ) : anchor ? (
          <button
            type="button"
            className="cust-primary"
            onClick={() => focusPanel(anchor)}
          >
            {t("integrations.center.readiness.next.actions.goTo")}
            <ArrowRight size={13} aria-hidden="true" />
          </button>
        ) : null}
        {/* Item do lojista sem atalho no sistema: dizer ONDE se resolve vale
            mais do que um botao que nao existe. Homologacao e rotacao de
            segredo vivem no Portal do parceiro e nenhuma API devolve isso. */}
        {!ITEM_ACTION[item.key] &&
          !ITEM_ANCHOR[item.key] &&
          item.owner === "MERCHANT" && (
            <span className="integration-readiness-next-hint">
              {t("integrations.center.readiness.next.merchantHint")}
            </span>
          )}
      </div>
    </div>
  );
}

export function IntegrationReadinessPanel({
  token,
  onAction,
  busyAction,
  readOnly = false,
  connectionPublicId,
}: {
  token: string;
  /** Com marcas ha um iFood por loja: de qual delas este checklist fala. */
  connectionPublicId?: string;
  onAction?: (action: ReadinessAction) => void;
  busyAction?: ReadinessAction | null;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const canView = can("settings.view");
  const readiness = useIntegrationReadiness(token, true, connectionPublicId);

  if (!canView) return null;

  const { items, readyCount, totalCount, nextBlocker } = readiness;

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
          <span>
            {t(
              readOnly
                ? "integrations.center.readiness.readOnly.subtitle"
                : "integrations.center.readiness.subtitle",
            )}
          </span>
        </div>
        <span className="integration-readiness-score">
          {t(
            readOnly
              ? "integrations.center.readiness.readOnly.score"
              : "integrations.center.readiness.score",
            {
              ready: readyCount,
              total: totalCount,
            },
          )}
        </span>
      </header>

      {readOnly && (
        <p>{t("integrations.center.readiness.readOnly.scopeNote")}</p>
      )}

      {readiness.isLoading ? (
        <p role="status">{t("integrations.center.readiness.loading")}</p>
      ) : readiness.isError ? (
        <div className="integration-readiness-error" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{t("integrations.center.readiness.loadError")}</span>
          <button
            type="button"
            className="cust-ghost"
            onClick={readiness.refetch}
          >
            {t("integrations.center.retry")}
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="integration-readiness-empty">
          {t("integrations.center.readiness.empty")}
        </p>
      ) : (
        <>
          {nextBlocker ? (
            <NextBlocker
              item={nextBlocker}
              onAction={onAction}
              busyAction={busyAction}
              readOnly={readOnly}
            />
          ) : (
            <div className="integration-readiness-next is-ready">
              <CheckCircle2 size={16} aria-hidden="true" />
              <strong>
                {t(
                  readOnly
                    ? "integrations.center.readiness.readOnly.allReady"
                    : "integrations.center.readiness.next.allReady",
                )}
              </strong>
            </div>
          )}

          {/* O resto continua inteiro e auditavel, so que fechado. `<details>`
              e nativo: abre sem estado nosso, funciona com teclado e o
              navegador acha texto fechado no Ctrl+F. */}
          <details className="integration-readiness-rest">
            <summary>
              {t("integrations.center.readiness.list.toggle", {
                count: totalCount,
              })}
            </summary>
            <ul className="integration-readiness-list">
              {items.map((item) => (
                <ReadinessRow key={item.key} item={item} readOnly={readOnly} />
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
