import { Component } from "react";
import type { ReactNode } from "react";
import { AlertTriangle, ChevronLeft, RotateCcw } from "lucide-react";
import { retryRejectedLazy } from "../../../lib/retryable-lazy";

/*
 * A BARREIRA LOCAL DOS AJUSTES (revisao do #526). O pedaco preguicoso pode
 * nao chegar (sem rede, aba velha depois de uma publicacao): o erro fica
 * aqui, no lugar do painel, com "Tentar de novo" e "Voltar ao cardapio". O
 * modal segue criando pedido sem os Ajustes; nada sobe para a rota.
 *
 * Comentario sem acento (catraca de i18n).
 */
type Props = {
  children: ReactNode;
  t: (key: string) => string;
  onBack: () => void;
  /**
   * A mesma barreira para a montagem preguicosa (Quadro e Builder): os textos
   * e o prefixo dos ids dela. Sem eles, os dos Ajustes.
   */
  texts?: { failed: string; back: string; retry: string };
  idPrefix?: string;
  /** Depois do "Tentar de novo", quando o conteudo voltou (o foco inicial dele). */
  onRetry?: () => void;
};

const AJUSTES_TEXTS = { failed: "novoPedido.adjust.loadFailed", back: "novoPedido.adjust.back", retry: "novoPedido.adjust.loadRetry" };

export class AjustesBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };
  private failure: unknown = null;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.failure = error;
  }

  // A barreira apareceu: o foco vai ao "Tentar de novo" (nunca fica no body).
  // O erro na 1a montagem (o pedaco que nunca chegou) passa pelo DidMount; o
  // erro depois (a montagem ja aberta) pelo DidUpdate.
  componentDidMount() {
    if (this.state.failed) this.focusRetry();
  }

  componentDidUpdate(_: Props, previous: { failed: boolean }) {
    if (!previous.failed && this.state.failed) this.focusRetry();
  }

  private focusRetry() {
    const id = `${this.props.idPrefix ?? "aj-fail"}-retry`;
    requestAnimationFrame(() => document.getElementById(id)?.focus({ preventScroll: true }));
  }

  private retry = () => {
    retryRejectedLazy(this.failure);
    this.failure = null;
    this.setState({ failed: false }, () => this.props.onRetry?.());
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const { t, onBack } = this.props;
    const texts = this.props.texts ?? AJUSTES_TEXTS;
    const id = this.props.idPrefix ?? "aj-fail";
    return (
      <div className="np-empty aj-fail" role="alert">
        <p className="np-msg" data-tone="danger">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t(texts.failed)}</span>
        </p>
        <div className="aj-acts aj-left">
          <button type="button" className="np-btn" data-v="ghost" id={`${id}-back`} onClick={onBack}>
            <ChevronLeft size={16} aria-hidden="true" />
            {t(texts.back)}
          </button>
          <button type="button" className="np-btn" data-v="primary" id={`${id}-retry`} onClick={this.retry}>
            <RotateCcw size={16} aria-hidden="true" />
            {t(texts.retry)}
          </button>
        </div>
      </div>
    );
  }
}
