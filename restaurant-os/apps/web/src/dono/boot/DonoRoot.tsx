/**
 * A RAIZ DO APP DO DONO: a casca, ou o portao de login quando a sessao acabou
 * DE VERDADE (`session.onLost`, so por 401 do refresh). Erro de rede nunca
 * chega aqui: a casca segue com a copia do aparelho e a faixa "sem conexao".
 */
import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { DonoApp } from "../shell/Shell";
import { onLanguageChange } from "../i18n";
import { loadLoginGate } from "./load-login-gate";
import { session, sessionLost } from "./session";
import { tBoot } from "./texts";
import "./root.css";

const LoginGate = lazy(loadLoginGate);

/** Sem rede o pedaco do login nao chega: frase e "Tentar de novo", nunca tela branca. */
class GateBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="dn-gatefail">
        <p className="dn-gatefail__text">{tBoot("loginUnavailable")}</p>
        <button
          type="button"
          className="dn-gatefail__retry"
          onClick={() => window.location.reload()}
        >
          {tBoot("retry")}
        </button>
      </main>
    );
  }
}

export function DonoRoot() {
  const [lost, setLost] = useState(sessionLost);
  const [, setLanguageRevision] = useState(0);
  useEffect(() => {
    const unsubscribe = session.onLost(() => setLost(true));
    // A sessao pode ter acabado entre o render e esta inscricao.
    if (sessionLost()) setLost(true);
    return unsubscribe;
  }, []);
  useEffect(
    () => onLanguageChange(() => setLanguageRevision((revision) => revision + 1)),
    [],
  );
  if (lost) {
    return (
      <GateBoundary>
        <Suspense fallback={null}>
          <LoginGate />
        </Suspense>
      </GateBoundary>
    );
  }
  return <DonoApp />;
}
