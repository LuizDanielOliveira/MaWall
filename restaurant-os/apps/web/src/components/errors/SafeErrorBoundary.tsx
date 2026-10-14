import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  reportClientError,
  type ClientErrorDiagnostic,
} from "../../lib/client-error-telemetry";
import {
  isStaleBundleError,
  recoverFromStaleBundle,
  type BundleRecoveryResult,
} from "../../lib/stale-bundle-recovery";
import { retryRejectedLazy } from "../../lib/retryable-lazy";
import { SupportDiagnosticPanel } from "./SupportDiagnosticPanel";
import "./safe-error-boundary.css";

type SafeFailureScreenProps = {
  diagnostic?: ClientErrorDiagnostic | null;
  onRetry: () => void;
  contactHref?: string;
  bootstrap?: boolean;
  staleBundle?: boolean;
  recoveryStatus?: "idle" | "checking" | BundleRecoveryResult;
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
  staleBundle = false,
  recoveryStatus = "idle",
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
          {staleBundle
            ? t("safeError.staleBundleBody", {
                defaultValue:
                  "Some files for this screen could not be loaded. Reload the latest version to continue. Unsaved changes on this screen may need to be entered again.",
              })
            : t("safeError.body", {
                defaultValue:
                  "The screen stopped before running new actions. Server-confirmed data remains preserved; review local drafts after trying again.",
              })}
        </p>
        {recoveryStatus === "offline" && <p role="status">{t("safeError.offline", {
          defaultValue: "You are offline. Reconnect and try again; this tab has not been reloaded.",
        })}</p>}
        {recoveryStatus === "unavailable" && <p role="status">{t("safeError.updateUnavailable", {
          defaultValue: "The latest version is temporarily unavailable. Try again in a moment; this tab has not been reloaded.",
        })}</p>}
        <div className="ros-safe-error__actions">
          <button type="button" onClick={onRetry} disabled={recoveryStatus === "checking" || recoveryStatus === "navigating"}>
            {recoveryStatus === "checking" || recoveryStatus === "navigating"
              ? t("safeError.checkingUpdate", { defaultValue: "Checking the latest version…" })
              : staleBundle
                ? t("safeError.reloadLatest", { defaultValue: "Reload screen" })
                : t("safeError.retry", { defaultValue: "Try again" })}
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
        {diagnostic && <SupportDiagnosticPanel key={`${diagnostic.fingerprint}:${diagnostic.occurredAt}`} diagnostic={diagnostic} />}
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
  recoveryStatus: "idle" | "checking" | BundleRecoveryResult;
};

const INITIAL_STATE: SafeErrorBoundaryState = {
  failed: false,
  diagnostic: null,
  staleBundle: false,
  recoveryStatus: "idle",
};

/** Bootstrap failures use the same explicit recovery as lazy routes. */
export function BootstrapFailure({ error }: { error: unknown }): never {
  throw error;
}

export class SafeErrorBoundary extends Component<
  SafeErrorBoundaryProps,
  SafeErrorBoundaryState
> {
  state: SafeErrorBoundaryState = INITIAL_STATE;
  private failure: unknown;
  private recoveryAttempt = 0;
  private recovering = false;
  private recoveryController?: AbortController;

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
      this.recoveryAttempt += 1;
      this.recoveryController?.abort();
      this.recovering = false;
      retryRejectedLazy(this.failure);
      this.failure = undefined;
      this.setState(INITIAL_STATE);
    }
  }

  componentWillUnmount() {
    this.recoveryAttempt += 1;
    this.recoveryController?.abort();
  }

  private retry = async () => {
    // A failed module URL is memoized by the browser. Recovery needs a fresh
    // document, explicitly requested by the user, not the same rejected import.
    if (this.state.staleBundle) {
      if (this.recovering) return;
      this.recovering = true;
      const attempt = ++this.recoveryAttempt;
      this.recoveryController = new AbortController();
      this.setState({ recoveryStatus: "checking" });
      const result = await recoverFromStaleBundle(this.recoveryController.signal);
      if (attempt === this.recoveryAttempt) {
        this.recovering = false;
        this.setState({ recoveryStatus: result });
      }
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
          staleBundle={this.state.staleBundle}
          recoveryStatus={this.state.recoveryStatus}
        />
      );
    }
    return this.props.children;
  }
}
