import {
  AlertTriangle,
  CloudOff,
  LoaderCircle,
  Lock,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  createRetryGate,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import { formatDateTime } from "../../ui/formatters";
import "./remote-data-boundary.css";

function formatUpdatedAt(value: number): string | null {
  if (!value || !Number.isFinite(value)) return null;
  return formatDateTime(value);
}

/*
 * CADA RAMO E UM NO PROPRIO, NUNCA O MESMO <div> REAPROVEITADO.
 *
 * Os ramos abaixo devolvem um `<div>` na mesma posicao. Sem `key`, o React
 * reaproveita o no e so troca a classe: o quadro de "Carregando" (padding,
 * altura minima, borda, sombra) VIRA a raiz do conteudo. Com movimento
 * reduzido isso nao e inocente. `foundations.css`, `design-100.css`,
 * `operations-shell-v2.css` e `commerce-v2.css` poem
 * `transition-duration: 0.01ms !important` em todo `*`, e com
 * `transition-property` no valor inicial (`all`) cada troca de classe vira
 * uma transicao de 0,01 ms de padding, altura minima e companhia. Quando um
 * quadro e pintado no comeco dela, o conteudo nasce dentro do padding do
 * quadro de carregamento e salta para o lugar no quadro seguinte. (O modo
 * deterministico do portao, `transition-duration: 0s !important` em `*`,
 * perde para essas regras por especificidade: o portao ve o mesmo quadro.)
 *
 * Na Conta, `.bil-stage > .remote-data-boundary` e uma caixa de verdade: o
 * recibo inteiro nascia 26 x 22 px para dentro (o padding de
 * `.bil-stage > .remote-data-state`) e saltava. Eram 0,16 de CLS num quadro
 * so, e o portao do navegador reprovava `/app/billing` em uma execucao a
 * cada ~13 (0,18 a 0,22 contra o teto de 0,1), conforme o quadro caisse.
 *
 * Com uma chave por ramo, trocar de estado troca o NO. Elemento novo nao tem
 * estilo anterior, entao nao ha transicao e nada se desloca. O conteudo tem
 * uma chave so para pronto, vazio e velho: a reconsulta em segundo plano
 * continua sem remontar os filhos.
 */
const BRANCH_KEY = {
  loading: "remote-data-loading",
  forbidden: "remote-data-forbidden",
  terminal: "remote-data-terminal",
  content: "remote-data-content",
} as const;

export function RemoteDataBoundary({
  state,
  updatedAt = 0,
  onRetry,
  surface,
  empty,
  blockInteractionWhenStale = false,
  children,
}: {
  state: RemoteDataState;
  updatedAt?: number;
  onRetry?: () => Promise<unknown> | unknown;
  surface?: string;
  empty?: ReactNode;
  blockInteractionWhenStale?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const gate = useRef(createRetryGate());
  const [retrying, setRetrying] = useState(false);
  const timestamp = formatUpdatedAt(updatedAt);
  const stale = state === "stale-refetch" || state === "offline-stale";

  async function retry() {
    if (!onRetry || gate.current.pending()) return;
    setRetrying(true);
    try {
      await gate.current.run(onRetry);
    } finally {
      setRetrying(false);
    }
  }

  const retryButton = onRetry ? (
    <button type="button" disabled={retrying} onClick={() => void retry()}>
      <RefreshCw
        size={15}
        aria-hidden="true"
        className={retrying ? "is-spinning" : undefined}
      />
      {retrying ? t("remoteData.retrying") : t("common.retry")}
    </button>
  ) : null;

  if (state === "initial-loading") {
    return (
      <div
        key={BRANCH_KEY.loading}
        className="remote-data-state is-initial"
        data-remote-state={state}
        role="status"
        aria-live="polite"
        aria-busy="true"
      >
        <LoaderCircle className="is-spinning" size={21} aria-hidden="true" />
        <div>
          <strong>{t("remoteData.loading")}</strong>
          <span>{t("remoteData.loadingBody")}</span>
        </div>
      </div>
    );
  }

  // Permissao negada: cadeado, texto proprio e NENHUM botao de repetir — um
  // 403 nao muda ao clicar, e o botao so ensinava o operador a insistir. Nunca
  // usa a classe/texto de vazio: falta de acesso nao e "nada por aqui".
  if (state === "forbidden") {
    return (
      <div
        key={BRANCH_KEY.forbidden}
        className="remote-data-state is-terminal is-forbidden"
        data-remote-state={state}
        role="alert"
        data-surface={surface}
      >
        <Lock size={23} aria-hidden="true" />
        <div>
          <strong>{t("remoteData.forbidden")}</strong>
          <span>{t("remoteData.forbiddenBody")}</span>
        </div>
      </div>
    );
  }

  if (state === "failed" || state === "unavailable") {
    return (
      <div
        key={BRANCH_KEY.terminal}
        className={`remote-data-state is-terminal is-${state}`}
        data-remote-state={state}
        role="alert"
        data-surface={surface}
      >
        {state === "unavailable" ? (
          <CloudOff size={23} aria-hidden="true" />
        ) : (
          <AlertTriangle size={23} aria-hidden="true" />
        )}
        <div>
          <strong>
            {state === "unavailable"
              ? t("remoteData.unavailable")
              : t("remoteData.failed")}
          </strong>
          <span>
            {state === "unavailable"
              ? t("remoteData.unavailableBody")
              : t("remoteData.failedBody")}
          </span>
        </div>
        {retryButton}
      </div>
    );
  }

  return (
    <div
      key={BRANCH_KEY.content}
      className={`remote-data-boundary state-${state}`}
      data-remote-state={state}
      data-surface={surface}
    >
      {stale && (
        <div
          className={`remote-data-state is-stale is-${state}`}
          role={state === "offline-stale" ? "alert" : "status"}
          aria-live={state === "offline-stale" ? "assertive" : "polite"}
        >
          {state === "offline-stale" ? (
            <WifiOff size={19} aria-hidden="true" />
          ) : (
            <RefreshCw size={19} aria-hidden="true" />
          )}
          <div>
            <strong>
              {state === "offline-stale"
                ? t("remoteData.offlineStale")
                : t("remoteData.staleRefetch")}
            </strong>
            <span>
              {timestamp
                ? t("remoteData.lastUpdated", { timestamp })
                : t("remoteData.lastUpdatedUnknown")}
              {blockInteractionWhenStale
                ? ` ${t("remoteData.authorityBlocked")}`
                : ""}
            </span>
          </div>
          {retryButton}
        </div>
      )}
      <div
        className="remote-data-content"
        inert={stale && blockInteractionWhenStale ? true : undefined}
        aria-disabled={stale && blockInteractionWhenStale ? "true" : undefined}
      >
        {state === "ready-empty" && empty !== undefined ? empty : children}
      </div>
    </div>
  );
}
