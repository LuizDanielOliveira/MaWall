import { Component, type ErrorInfo, type ReactNode } from "react";
import {
  reportClientError,
  type ClientErrorDiagnostic,
} from "../client-error-telemetry";
import { retryFailedLazyImports } from "../state/lazy-recovery";

type Props = {
  children: ReactNode;
  surface: string;
  resetKey?: string;
  contactPhone?: string | null;
};

type State = {
  failed: boolean;
  diagnostic: ClientErrorDiagnostic | null;
};

const INITIAL_STATE: State = { failed: false, diagnostic: null };

function phoneHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const normalized = phone.replace(/[^+0-9]/g, "");
  return normalized.length >= 8 ? `tel:${normalized}` : null;
}

export function PublicFailureScreen({
  diagnostic,
  onRetry,
  contactPhone,
}: {
  diagnostic?: ClientErrorDiagnostic | null;
  onRetry: () => void;
  contactPhone?: string | null;
}) {
  const contact = phoneHref(contactPhone);
  const release =
    diagnostic?.releaseSha && diagnostic.releaseSha !== "local"
      ? diagnostic.releaseSha.slice(0, 12)
      : "build local";
  return (
    <main
      id="conteudo-principal"
      className="shop shop-error-boundary"
      role="alert"
    >
      <section className="shop-wrap shop-state">
        <p className="shop-state__title">Esta tela encontrou uma falha</p>
        <p className="shop-state__body">
          Seu pedido e os dados já preenchidos continuam guardados. Tente abrir
          esta etapa de novo antes de reenviar qualquer pedido.
        </p>
        <div className="shop-error-boundary__actions">
          <button
            type="button"
            className="shop-btn shop-btn--primary"
            onClick={onRetry}
          >
            Tentar novamente
          </button>
          {contact ? <a href={contact}>Falar com o restaurante</a> : null}
        </div>
        <p className="shop-error-boundary__reference">
          Versão {release} · referência {diagnostic?.fingerprint ?? "bootstrap"}
        </p>
      </section>
    </main>
  );
}

export class PublicErrorBoundary extends Component<Props, State> {
  state: State = INITIAL_STATE;

  static getDerivedStateFromError(): State {
    return { failed: true, diagnostic: null };
  }

  componentDidCatch(error: unknown, _info: ErrorInfo) {
    this.setState({
      failed: true,
      diagnostic: reportClientError(error, this.props.surface),
    });
  }

  componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState(INITIAL_STATE);
    }
  }

  private retry = () => {
    retryFailedLazyImports();
    this.setState(INITIAL_STATE);
  };

  render() {
    if (this.state.failed) {
      return (
        <PublicFailureScreen
          diagnostic={this.state.diagnostic}
          onRetry={this.retry}
          contactPhone={this.props.contactPhone}
        />
      );
    }
    return this.props.children;
  }
}
