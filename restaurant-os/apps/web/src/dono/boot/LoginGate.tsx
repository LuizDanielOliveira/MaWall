/**
 * PORTAO DE LOGIN DO APP DO DONO (pedaco preguicoso).
 *
 * So existe quando a sessao acabou DE VERDADE (refresh com 401). Monta a tela
 * de entrada do proprio painel (`AuthProvider` + `LoginPage`) com o minimo que
 * ela pede: o cliente de consultas, o i18next do painel com a parte `authV5`
 * e uma folha global pequena. Nada disso entra no pacote de entrada do dono.
 *
 * "Manter conectado" nasce MARCADO: no app instalado no iPhone, a sessao que
 * morre ao fechar o app e o defeito que o dono relatou. A `LoginPage` decide o
 * valor inicial pela conta lembrada; aqui, sem conta lembrada, o portao marca
 * a caixa uma vez depois de montar (o mesmo clique de quem usa a tela).
 *
 * Carregado por `load-login-gate.ts`, que espera o texto da tela antes do
 * primeiro render.
 *
 * Ao entrar, o portao guarda a validade do acesso e RECARREGA a entrada: o app
 * nasce de novo pelo caminho normal (leituras cedo, cache, casca).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useRef, useState, type RefObject } from "react";
import { AuthProvider } from "../../auth/auth-context";
import { LoginPage } from "../../auth/LoginPage";
import { readRememberedAccount } from "../../auth/remembered-account";
import { useAuth } from "../../auth/use-auth";
import { rememberAccessIssuedNow } from "./session";
import "./login-gate.css";

const RELOAD_GUARD_KEY = "dono:gate-reloads";

/** No maximo duas recargas por login em 30 s: nunca um laco de recarga. */
function mayReload(): boolean {
  try {
    const now = Date.now();
    const recent = (JSON.parse(window.sessionStorage.getItem(RELOAD_GUARD_KEY) ?? "[]") as number[])
      .filter((at) => typeof at === "number" && 30_000 > now - at);
    if (recent.length >= 2) return false;
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, JSON.stringify([...recent, now]));
  } catch {
    /* Sem armazenamento: recarrega mesmo assim. */
  }
  return true;
}

function ReloadWhenSignedIn() {
  const { token, user } = useAuth();
  useEffect(() => {
    if (!token || !user) return;
    rememberAccessIssuedNow();
    if (mayReload()) window.location.replace(window.location.href);
  }, [token, user]);
  return null;
}

function KeepSignedInByDefault({ container }: { container: RefObject<HTMLDivElement | null> }) {
  // O formulario nasce desabilitado enquanto o `AuthProvider` confere a sessao
  // (`loading`): clicar numa caixa desabilitada nao faz nada. Marca uma vez,
  // no primeiro quadro em que a caixa esta livre.
  const { loading } = useAuth();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || loading) return;
    const box = container.current?.querySelector<HTMLInputElement>('input[name="remember"]');
    if (!box || box.disabled) return;
    done.current = true;
    if (!readRememberedAccount() && !box.checked) box.click();
  }, [container, loading]);
  return null;
}

export default function DonoLoginGate() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 0 } } }));
  const container = useRef<HTMLDivElement | null>(null);
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <div className="dn-login-gate" ref={container}>
          <LoginPage />
          <KeepSignedInByDefault container={container} />
          <ReloadWhenSignedIn />
        </div>
      </AuthProvider>
    </QueryClientProvider>
  );
}
