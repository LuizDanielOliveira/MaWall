import { KeyRound, LogOut, MailCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, ApiError } from "../lib/api";
import { Button } from "../ui/components";
import { useAuth } from "./auth-context";
import "./must-change-password.css";

/**
 * O LACO QUE A CAIXA "EXIGIR TROCA NO PRIMEIRO ACESSO" NAO FECHAVA.
 *
 * Quando o operador da plataforma define a senha de um cliente com a caixa
 * marcada, o servidor grava a credencial como PROVISORIA: ela vale 72 horas e
 * depois `AuthService.login` a recusa com a MESMA resposta de senha errada. Do
 * lado de ca, ate agora, nada acontecia — o titular entrava, trabalhava, e tres
 * dias depois a senha simplesmente parava de funcionar sem que nenhuma tela
 * tivesse dito uma palavra. Ele concluiria que a conta quebrou.
 *
 * Esta tela e a unica coisa entre aquele silencio e o prejuizo. Ela nao existe
 * para punir: existe para que o prazo NUNCA seja uma surpresa.
 *
 * POR QUE ELA BLOQUEIA. "Exigir troca no primeiro acesso" e uma decisao que
 * alguem tomou explicitamente, e uma faixa dispensavel a transformaria em
 * sugestao. O bloqueio tambem e o que o servidor ja pratica com o prazo: aqui
 * ele so vira visivel antes de doer.
 *
 * POR QUE ELA NAO E UMA ARMADILHA. Sair sempre funciona, e e a primeira coisa
 * que a tela oferece depois da acao principal. Ninguem fica preso numa conta.
 *
 * POR QUE O CAMINHO E O LINK, E NAO UM CAMPO DE SENHA AQUI. Nao existe rota
 * autenticada de troca da propria senha neste servidor — o unico caminho que
 * EXISTE e o link de uso unico (`POST /auth/password-reset/request`, publica,
 * com resposta uniforme). Desenhar um campo aqui exigiria inventar uma rota, e
 * o botao daria 404 em producao: exatamente a mentira que esta campanha inteira
 * esta desfazendo. Quando a rota autenticada existir, ela entra aqui e o texto
 * muda junto.
 */
export function MustChangePasswordGate() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">(
    "idle",
  );
  const [failure, setFailure] = useState<string | null>(null);

  async function requestLink() {
    if (!user?.email) return;
    setState("sending");
    setFailure(null);
    try {
      await api.requestPasswordReset(user.email);
      /*
       * A rota responde de forma UNIFORME de proposito (nao revela se o e-mail
       * existe), entao "enviado" aqui e honesto so como "o pedido foi aceito".
       * O texto abaixo diz isso com todas as letras em vez de prometer um
       * e-mail que pode nao ter saido.
       */
      setState("sent");
    } catch (error) {
      setState("failed");
      setFailure(
        error instanceof ApiError
          ? error.message
          : t("auth.mustChange.requestFailed"),
      );
    }
  }

  return (
    <main
      id="main-content"
      className="ros-must-change"
      data-ui-version="2"
      aria-labelledby="ros-must-change-title"
    >
      <div className="ros-must-change-card">
        <span className="ros-must-change-mark" aria-hidden="true">
          <KeyRound size={26} />
        </span>
        <h1 id="ros-must-change-title">{t("auth.mustChange.title")}</h1>
        <p>{t("auth.mustChange.body", { email: user?.email ?? "" })}</p>
        {/*
          O PRAZO E A INFORMACAO QUE EVITA O PREJUIZO, entao ele nao fica num
          rodape em cinza claro. Nao ha contagem regressiva porque o servidor
          manda um booleano, nao o instante da emissao: inventar "faltam 41
          horas" seria numero fabricado numa tela sobre credencial.
        */}
        <p className="ros-must-change-deadline">
          {t("auth.mustChange.deadline")}
        </p>

        {state === "sent" ? (
          <div className="ros-must-change-sent" role="status">
            <MailCheck size={18} aria-hidden="true" />
            <span>{t("auth.mustChange.sent", { email: user?.email ?? "" })}</span>
          </div>
        ) : (
          <Button
            variant="primary"
            size="lg"
            block
            icon={<KeyRound size={16} />}
            disabled={state === "sending"}
            onClick={() => void requestLink()}
          >
            {state === "sending"
              ? t("auth.mustChange.sending")
              : t("auth.mustChange.requestLink")}
          </Button>
        )}

        {state === "failed" && failure && (
          <p className="ros-must-change-failed" role="alert">
            {failure}
          </p>
        )}

        {/* A saida existe sempre, e vem depois da acao principal. */}
        <Button
          variant="ghost"
          size="md"
          block
          icon={<LogOut size={15} />}
          onClick={logout}
        >
          {t("auth.mustChange.signOut")}
        </Button>
      </div>
    </main>
  );
}
