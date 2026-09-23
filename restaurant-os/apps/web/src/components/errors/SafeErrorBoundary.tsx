import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  reportClientError,
  type ClientErrorDiagnostic,
} from "../../lib/client-error-telemetry";
import {
  isStaleBundleError,
  recoverFromStaleBundle,
} from "../../lib/stale-bundle-recovery";
import { retryRejectedLazy } from "../../lib/retryable-lazy";
import "./safe-error-boundary.css";

type SafeFailureScreenProps = {
  diagnostic?: ClientErrorDiagnostic | null;
  onRetry: () => void;
  contactHref?: string;
  bootstrap?: boolean;
  /** Falha de carregamento de modulo cuja recarga ja foi gasta. */
  staleBundleExhausted?: boolean;
};

function releaseLabel(
  diagnostic: ClientErrorDiagnostic | null | undefined,
  localBuild: string,
): string {
  if (!diagnostic || diagnostic.releaseSha === "local") return localBuild;
  return diagnostic.releaseSha.slice(0, 12);
}

export function SafeFailureScreen({
  diagnostic,
  onRetry,
  contactHref = "/app/help",
  bootstrap = false,
  staleBundleExhausted = false,
}: SafeFailureScreenProps) {
  const { t } = useTranslation();
  return (
    <main className="ros-safe-error" role="alert" data-bootstrap={bootstrap}>
      <section className="ros-safe-error__card">
        <p className="ros-safe-error__eyebrow">
          {t("safeError.eyebrow", {
            defaultValue: "Restaurant OS · safe mode",
          })}
        </p>
        <h1>
          {t("safeError.title", {
            defaultValue: "This screen encountered a failure",
          })}
        </h1>
        <p>
          {staleBundleExhausted
            ? // A recarga ja foi tentada e a rota continua morta. Repetir o
              // mesmo botao seria prometer uma recuperacao que nao existe.
              t("safeError.staleBundleBody", {
                defaultValue:
                  "The app was updated while this tab was open and this screen no longer loads. Close the app and open it again.",
              })
            : t("safeError.body", {
                defaultValue:
                  "The screen stopped before running new actions. Server-confirmed data remains preserved; review local drafts after trying again.",
              })}
        </p>
        <div className="ros-safe-error__actions">
          <button type="button" onClick={onRetry}>
            {t("safeError.retry", { defaultValue: "Try again" })}
          </button>
          <a href={contactHref}>
            {t("safeError.help", { defaultValue: "Open help and support" })}
          </a>
        </div>
        <dl className="ros-safe-error__reference">
          <div>
            <dt>{t("safeError.version", { defaultValue: "Version" })}</dt>
            <dd>
              {releaseLabel(
                diagnostic,
                t("safeError.localBuild", { defaultValue: "local build" }),
              )}
            </dd>
          </div>
          <div>
            <dt>{t("safeError.reference", { defaultValue: "Reference" })}</dt>
            <dd>{diagnostic?.fingerprint ?? "bootstrap"}</dd>
          </div>
        </dl>
      </section>
    </main>
  );
}

type SafeErrorBoundaryProps = {
  children: ReactNode;
  surface: string;
  resetKey?: string;
  contactHref?: string;
  bootstrap?: boolean;
  onRetry?: () => void;
};

type SafeErrorBoundaryState = {
  failed: boolean;
  diagnostic: ClientErrorDiagnostic | null;
  /** A falha capturada foi de carregamento de modulo (bundle velho). */
  staleBundle: boolean;
  /** A recarga de recuperacao ja foi gasta para esta superficie. */
  staleBundleExhausted: boolean;
};

const INITIAL_STATE: SafeErrorBoundaryState = {
  failed: false,
  diagnostic: null,
  staleBundle: false,
  staleBundleExhausted: false,
};

export class SafeErrorBoundary extends Component<
  SafeErrorBoundaryProps,
  SafeErrorBoundaryState
> {
  state: SafeErrorBoundaryState = INITIAL_STATE;
  private failure: unknown;

  static getDerivedStateFromError(
    error: unknown,
  ): Partial<SafeErrorBoundaryState> {
    return { failed: true, diagnostic: null, staleBundle: isStaleBundleError(error) };
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    this.failure = error;
    this.setState({
      failed: true,
      staleBundle: isStaleBundleError(error),
      diagnostic: reportClientError(error, this.props.surface),
    });
  }

  componentDidUpdate(previous: SafeErrorBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      retryRejectedLazy(this.failure);
      this.failure = undefined;
      this.setState(INITIAL_STATE);
    }
  }

  private retry = () => {
    // Bundle velho depois de um deploy: refazer o MESMO loader e comprovadamente
    // inutil (o module map devolve o registro que ja falhou, sem requisicao
    // nova). A recuperacao real e recarregar; quando o orcamento de recarga
    // acaba, a tela passa a dizer a verdade em vez de repetir o botao.
    if (this.state.staleBundle) {
      if (recoverFromStaleBundle(this.props.surface)) return;
      this.setState({ staleBundleExhausted: true });
      return;
    }
    retryRejectedLazy(this.failure);
    this.failure = undefined;
    if (this.props.onRetry) {
      this.props.onRetry();
      return;
    }
    this.setState(INITIAL_STATE);
  };

  render() {
    if (this.state.failed) {
      return (
        <SafeFailureScreen
          diagnostic={this.state.diagnostic}
          onRetry={this.retry}
          contactHref={this.props.contactHref}
          bootstrap={this.props.bootstrap}
          staleBundleExhausted={this.state.staleBundleExhausted}
        />
      );
    }
    return this.props.children;
  }
}
