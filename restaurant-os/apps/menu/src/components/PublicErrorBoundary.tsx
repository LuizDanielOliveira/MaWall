import { Component, type ErrorInfo, type ReactNode } from "react";
import {
  reportClientError,
  type ClientErrorDiagnostic,
} from "../client-error-telemetry";
import { isChunkLoadFailure, releaseIsStale, retryFailedLazyImports } from "../state/lazy-recovery";

type Props = {
  children: ReactNode;
  surface: string;
  resetKey?: string;
  contactPhone?: string | null;
};

type State = {
  failed: boolean;
  diagnostic: ClientErrorDiagnostic | null;
  /** A falha foi BUSCAR a tela (rede ou deploy), e nao desenha-la. */
  chunk: boolean;
};

const INITIAL_STATE: State = { failed: false, diagnostic: null, chunk: false };

function phoneHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const normalized = phone.replace(/[^+0-9]/g, "");
  return normalized.length >= 8 ? `tel:${normalized}` : null;
}

/*
 * A TELA SEGURA DEPOIS DE UMA FALHA (revisao de UX da R1, M7 e m10).
 *
 * Falha de BUSCA de pedaco (`chunk`) so chega aqui DEPOIS da recuperacao
 * automatica (`recoverableLazy`: a recarga unica da versao nova, ou a nova
 * tentativa com outra URL). As saidas sao "Recarregar" e "Voltar ao cardapio"
 * (uma navegacao inteira, que ja traz os pedacos novos: o cardapio esta na
 * entrada e sempre abre, e a sacola esta guardada no aparelho). "Tentar
 * novamente" so fica quando a loja publicada NAO mudou (`releaseIsStale`): ai
 * a falha pode ter sido a rede, e a nova tentativa no lugar guarda as escolhas
 * do fechamento, que vivem so na memoria. Com versao nova, ela so repetiria o
 * pedaco que o deploy apagou.
 *
 * No envio do pedido (o CAPTCHA, `public-captcha`) nao ha "Voltar": a pagina
 * nova retoma o comando gravado e o envia uma vez — e e o que a frase diz, em
 * vez de "antes de reenviar qualquer pedido".
 *
 * O `role="alert"` embrulha so o titulo e a frase: os botoes e a linha da
 * versao nao precisam ser lidos em voz alta a cada falha.
 */
export function PublicFailureScreen({
  diagnostic,
  onRetry,
  contactPhone,
  chunk = false,
  surface,
  stale = releaseIsStale(),
}: {
  diagnostic?: ClientErrorDiagnostic | null;
  onRetry: () => void;
  contactPhone?: string | null;
  chunk?: boolean;
  surface?: string;
  /** A loja publicada e outra (padrao: o que a recuperacao descobriu). */
  stale?: boolean;
}) {
  const contact = phoneHref(contactPhone);
  const release =
    diagnostic?.releaseSha && diagnostic.releaseSha !== "local"
      ? diagnostic.releaseSha.slice(0, 12)
      : "build local";
  const sending = chunk && surface === "public-captcha";
  const menu = chunk && !sending ? globalThis.location?.pathname.match(/^\/pedir\/[^/]+/)?.[0] : undefined;
  return (
    <main id="conteudo-principal" className="shop shop-error-boundary">
      <section className="shop-wrap shop-state">
        <div role="alert">
          <h2 className="shop-state__title">{sending ? "Atualizamos a loja" : chunk ? "Não conseguimos abrir esta etapa" : "Esta tela encontrou uma falha"}</h2>
          <p className="shop-state__body">
            {sending
              ? "Toque em Recarregar para continuar o pedido. Ele é enviado uma vez só."
              : chunk
                ? "A loja pode ter sido atualizada agora há pouco, ou a conexão oscilou. Sua sacola continua guardada."
                : "Seu pedido e os dados já preenchidos continuam guardados. Tente abrir esta etapa de novo antes de reenviar qualquer pedido."}
          </p>
        </div>
        <div className="shop-error-boundary__actions">
          {chunk ? <button type="button" className="shop-btn shop-btn--primary" onClick={() => location.reload()}>Recarregar</button> : null}
          {chunk && stale ? null : (
            <button type="button" className={chunk ? "shop-btn shop-btn--ghost" : "shop-btn shop-btn--primary"} onClick={onRetry}>
              Tentar novamente
            </button>
          )}
          {menu ? <a href={menu}>Voltar ao cardápio</a> : null}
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

  static getDerivedStateFromError(error?: unknown): State {
    return { failed: true, diagnostic: null, chunk: isChunkLoadFailure(error) };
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
          chunk={this.state.chunk}
          surface={this.props.surface}
        />
      );
    }
    return this.props.children;
  }
}
