import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  reportClientError,
  type ClientErrorDiagnostic,
} from "../../lib/client-error-telemetry";
import "./safe-error-boundary.css";

type SafeFailureScreenProps = {
  diagnostic?: ClientErrorDiagnostic | null;
  onRetry: () => void;
  contactHref?: string;
  bootstrap?: boolean;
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
          {t("safeError.body", {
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
};

const INITIAL_STATE: SafeErrorBoundaryState = {
  failed: false,
  diagnostic: null,
};

export class SafeErrorBoundary extends Component<
  SafeErrorBoundaryProps,
  SafeErrorBoundaryState
> {
  state: SafeErrorBoundaryState = INITIAL_STATE;

  static getDerivedStateFromError(): SafeErrorBoundaryState {
    return { failed: true, diagnostic: null };
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    this.setState({
      failed: true,
      diagnostic: reportClientError(error, this.props.surface),
    });
  }

  componentDidUpdate(previous: SafeErrorBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState(INITIAL_STATE);
    }
  }

  private retry = () => {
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
        />
      );
    }
    return this.props.children;
  }
}
