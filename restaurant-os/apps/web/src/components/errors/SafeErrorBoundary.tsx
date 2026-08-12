import { Component, type ErrorInfo, type ReactNode } from "react";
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

function releaseLabel(diagnostic?: ClientErrorDiagnostic | null): string {
  if (!diagnostic || diagnostic.releaseSha === "local") return "build local";
  return diagnostic.releaseSha.slice(0, 12);
}

export function SafeFailureScreen({
  diagnostic,
  onRetry,
  contactHref = "/app/help",
  bootstrap = false,
}: SafeFailureScreenProps) {
  return (
    <main className="ros-safe-error" role="alert" data-bootstrap={bootstrap}>
      <section className="ros-safe-error__card">
        <p className="ros-safe-error__eyebrow">Restaurant OS · modo seguro</p>
        <h1>Esta tela encontrou uma falha</h1>
        <p>
          O conteúdo foi interrompido antes de executar novas ações. A sessão e
          os dados já digitados não foram apagados.
        </p>
        <div className="ros-safe-error__actions">
          <button type="button" onClick={onRetry}>
            Tentar novamente
          </button>
          <a href={contactHref}>Abrir ajuda e suporte</a>
        </div>
        <dl className="ros-safe-error__reference">
          <div>
            <dt>Versão</dt>
            <dd>{releaseLabel(diagnostic)}</dd>
          </div>
          <div>
            <dt>Referência</dt>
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

  private retry = () => this.setState(INITIAL_STATE);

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
