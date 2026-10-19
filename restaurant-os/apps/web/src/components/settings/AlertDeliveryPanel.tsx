import {
  BellOff,
  BellRing,
  Loader2,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import { Button } from "../../ui/components/Button";
import "./personal-workspaces.css";
import {
  consultarEstado,
  desligarAviso,
  ligarAviso,
  type EstadoDoAvisoExterno,
  type FalhaDoAviso,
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
 *
 * NENHUM CLIQUE TERMINA EM SILENCIO (16/08/2026). A versao anterior tinha um
 * `catch` que, diante de qualquer erro, recarregava o estado do zero — e o
 * estado recarregado era "DESLIGADO", o MESMO texto que ja estava na tela. O
 * dono clicava, o erro acontecia, a tela nao mudava, e nao havia como ele nem eu
 * descobrirmos o que houve. Agora todo caminho de falha carrega um motivo e o
 * motivo aparece; o unico jeito de a tela ficar igual e o clique ter dado certo.
 */
export function AlertDeliveryPanel() {
  const { t } = useTranslation();
  const { token } = useAuth();
  const [estado, setEstado] = useState<EstadoDoAvisoExterno | null>(null);
  const [falha, setFalha] = useState<FalhaDoAviso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // O navegador esta com a bolha de permissao aberta esperando resposta. Sem
  // dizer isto, a espera aparece como um botao girando sem explicacao.
  const [pedindoPermissao, setPedindoPermissao] = useState(false);

  useEffect(() => {
    if (!token) return;
    let vivo = true;
    void consultarEstado(token)
      .then((atual) => {
        if (!vivo) return;
        setEstado(atual.estado);
        setFalha(atual.falha);
      })
      .catch((erro: unknown) => {
        if (!vivo) return;
        setEstado("DESLIGADO");
        setFalha({
          chave: "statusUnavailable",
          detalhe: erro instanceof Error ? erro.name : null,
        });
      });
    return () => {
      vivo = false;
    };
  }, [token]);

  const alternar = useCallback(async () => {
    if (!token || ocupado) return;
    setOcupado(true);
    setFalha(null);
    try {
      const proximo =
        estado === "LIGADO"
          ? await desligarAviso(token)
          : await ligarAviso(token, () => setPedindoPermissao(true));
      setEstado(proximo.estado);
      setFalha(proximo.falha);
    } catch (erro: unknown) {
      // Rede de seguranca: nada aqui pode terminar sem deixar rastro na tela.
      // O estado NAO e recarregado do zero de proposito — recarregar era
      // exatamente o que apagava a evidencia do erro.
      setFalha({
        chave: "unexpected",
        detalhe: erro instanceof Error ? erro.name : null,
      });
    } finally {
      setPedindoPermissao(false);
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
  /**
   * "Sem resposta" MANTEM o botao, e isso e o ponto: a saida dessa situacao e
   * clicar de novo e responder a bolha do navegador. Esconder o botao junto com
   * um texto que pede para clicar nele seria trocar um beco sem saida por outro.
   *
   * "Negada" NAO mantem: enquanto o site estiver bloqueado nas configuracoes do
   * navegador, clicar mil vezes nao muda nada — e um botao que nao pode
   * funcionar e a doenca que este arquivo inteiro esta curando.
   */
  const podeAlternar =
    estado === "LIGADO" ||
    estado === "DESLIGADO" ||
    estado === "PERMISSAO_SEM_RESPOSTA";
  const mostraResumo = estado === "LIGADO" || estado === "DESLIGADO";

  return (
    <section className="set-panel pws-alerts">
      <header>
        <h2>{t("settings.alertDelivery.title")}</h2>
        <p>{t("settings.alertDelivery.subtitle")}</p>
      </header>

      <div className="pws-alert-grid">
        <div className="set-alert-delivery pws-context" data-state={estado}>
          <div className="pws-alert-state">
            <span className="pws-eyebrow">
              {t("settings.personalWorkspace.device")}
            </span>
            <strong>
              {falha?.chave === "statusUnavailable"
                ? t("settings.personalWorkspace.unavailable")
                : t(`settings.personalWorkspace.alerts.states.${estado}`)}
            </strong>
          </div>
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

          {estado === "PERMISSAO_SEM_RESPOSTA" && (
            <p className="set-note" role="status">
              <BellOff size={15} aria-hidden="true" />
              {t("settings.alertDelivery.permissionUnanswered")}
            </p>
          )}

          {podeAlternar && (
            <>
              {mostraResumo && (
                <p className="set-note" role="status">
                  {ligado
                    ? t("settings.alertDelivery.on")
                    : t("settings.alertDelivery.off")}
                </p>
              )}
              <Button
                type="button"
                variant={ligado ? "secondary" : "primary"}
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
              </Button>
            </>
          )}

          {/*
          A espera pela bolha do navegador ganha voz. E o unico momento em que o
          botao fica girando por um motivo legitimo, e o motivo mora fora do app.
        */}
          {pedindoPermissao && (
            <p className="set-note" role="status">
              <BellRing size={15} aria-hidden="true" />
              {t("settings.alertDelivery.askingPermission")}
            </p>
          )}

          {/*
          `role="alert"` e nao `status`: isto interrompe de proposito. E a linha
          que faltava quando o dono clicava e a tela ficava igual.
        */}
          {falha && !pedindoPermissao && (
            <p className="set-error" role="alert">
              <TriangleAlert size={15} aria-hidden="true" />
              <span>
                {t(`settings.alertDelivery.failures.${falha.chave}`, {
                  defaultValue: t("settings.alertDelivery.failures.unexpected"),
                })}
                {falha.detalhe ? (
                  <em className="set-error-detail"> ({falha.detalhe})</em>
                ) : null}
              </span>
            </p>
          )}

          <p className="set-hint">{t("settings.alertDelivery.scopeHint")}</p>
        </div>
        <aside
          className="pws-context"
          aria-label={t("settings.personalWorkspace.alerts.journey")}
        >
          <span className="pws-eyebrow">
            {t("settings.personalWorkspace.example")}
          </span>
          <div className="pws-notification">
            <BellRing size={22} aria-hidden="true" />
            <strong>
              {t("settings.personalWorkspace.alerts.exampleTitle")}
            </strong>
            <p>{t("settings.personalWorkspace.alerts.exampleBody")}</p>
          </div>
          <p>{t("settings.personalWorkspace.alerts.exampleHint")}</p>
          <ol className="pws-access">
            <li>{t("settings.personalWorkspace.alerts.central")}</li>
            <li>{t("settings.personalWorkspace.alerts.browser")}</li>
          </ol>
        </aside>
      </div>
    </section>
  );
}
