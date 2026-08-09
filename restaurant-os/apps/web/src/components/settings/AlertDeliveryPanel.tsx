import { BellOff, BellRing, Loader2, ShieldAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/auth-context";
import {
  consultarEstado,
  desligarAviso,
  ligarAviso,
  type EstadoDoAvisoExterno,
} from "../../lib/alert-push";

/**
 * O botao que faz o alerta sair da tela.
 *
 * O QUE ELE RESOLVE. O sistema detecta comanda atrasada, estoque negativo e
 * caixa que nao bate — e mostra tudo na Central Operacional. Se ninguem estiver
 * com a tela aberta as 21h de sabado, o alerta fica sozinho ate segunda. Aqui o
 * dono liga o aviso no proprio aparelho.
 *
 * CADA ESTADO TEM UM TEXTO PROPRIO, e isso nao e capricho: "nao deu certo" e
 * inutil quando as causas sao um navegador que nao suporta, um servidor sem
 * chave e uma permissao que a pessoa negou meses atras e esqueceu. Cada uma tem
 * uma saida diferente, e so a primeira depende de mim.
 */
export function AlertDeliveryPanel() {
  const { t } = useTranslation();
  const { token } = useAuth();
  const [estado, setEstado] = useState<EstadoDoAvisoExterno | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    if (!token) return;
    let vivo = true;
    void consultarEstado(token)
      .then((atual) => {
        if (vivo) setEstado(atual);
      })
      .catch(() => {
        if (vivo) setEstado("NAO_SUPORTADO");
      });
    return () => {
      vivo = false;
    };
  }, [token]);

  const alternar = useCallback(async () => {
    if (!token || ocupado) return;
    setOcupado(true);
    try {
      const proximo =
        estado === "LIGADO" ? await desligarAviso(token) : await ligarAviso(token);
      setEstado(proximo);
    } catch {
      // Recarrega do zero em vez de assumir o pior: uma falha de rede no meio
      // pode ter deixado o aparelho inscrito, e mostrar "desligado" faria o dono
      // clicar de novo e criar uma segunda inscricao.
      setEstado(await consultarEstado(token).catch(() => "DESLIGADO" as const));
    } finally {
      setOcupado(false);
    }
  }, [token, estado, ocupado]);

  if (estado === null) {
    return (
      <section className="set-panel">
        <Loader2 size={16} className="set-spin" aria-hidden="true" />
      </section>
    );
  }

  const ligado = estado === "LIGADO";
  const podeAlternar = estado === "LIGADO" || estado === "DESLIGADO";

  return (
    <section className="set-panel">
      <header>
        <h2>{t("settings.alertDelivery.title")}</h2>
        <p>{t("settings.alertDelivery.subtitle")}</p>
      </header>

      <div className="set-alert-delivery" data-state={estado}>
        {estado === "NAO_SUPORTADO" && (
          <p className="set-note" role="status">
            <ShieldAlert size={15} aria-hidden="true" />
            {t("settings.alertDelivery.unsupported")}
          </p>
        )}

        {estado === "SERVIDOR_SEM_CHAVE" && (
          <p className="set-note" role="status">
            <ShieldAlert size={15} aria-hidden="true" />
            {t("settings.alertDelivery.serverMissingKey")}
          </p>
        )}

        {estado === "PERMISSAO_NEGADA" && (
          <p className="set-note" role="status">
            <BellOff size={15} aria-hidden="true" />
            {t("settings.alertDelivery.permissionDenied")}
          </p>
        )}

        {podeAlternar && (
          <>
            <p className="set-note" role="status">
              {ligado
                ? t("settings.alertDelivery.on")
                : t("settings.alertDelivery.off")}
            </p>
            <button
              type="button"
              className={ligado ? "set-btn" : "set-btn is-primary"}
              onClick={() => void alternar()}
              disabled={ocupado}
            >
              {ocupado ? (
                <Loader2 size={15} className="set-spin" aria-hidden="true" />
              ) : ligado ? (
                <BellOff size={15} aria-hidden="true" />
              ) : (
                <BellRing size={15} aria-hidden="true" />
              )}
              {ligado
                ? t("settings.alertDelivery.disable")
                : t("settings.alertDelivery.enable")}
            </button>
          </>
        )}

        <p className="set-hint">{t("settings.alertDelivery.scopeHint")}</p>
      </div>
    </section>
  );
}
