import { Printer, TriangleAlert, Unlink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getDesktopBridge } from "../../lib/desktop-bridge";
import {
  PRINTER_ROLES,
  forgetPrinterRoute,
  formatPrinterIdentity,
  readGrantedPrinterIdentities,
  readPrinterRoutes,
  thermalPrintingSupported,
  type PrinterRole,
} from "../../lib/thermal-printer";
import "./printer-routes-panel.css";
import { NativePrinterRoutesPanel } from "./NativePrinterRoutesPanel";

/** O rotulo de cada papel, estatico: chave de i18n nao se monta em runtime. */
const ROLE_LABEL_KEY: Record<PrinterRole, string> = {
  kitchen: "settings.printers.roleKitchen",
  bar: "settings.printers.roleBar",
  cashier: "settings.printers.roleCashier",
};

/**
 * AS IMPRESSORAS DESTE TERMINAL — onde o operador VE e DESFAZ os vinculos.
 *
 * `forgetPrinterRoute` existia, estava exportada e testada, e nao tinha um
 * unico chamador de tela: na pratica quem escolhesse a impressora errada uma
 * vez ficava preso a ela, porque uma porta pareada-mas-errada casa sempre com
 * a identidade guardada. A previa de impressao ganhou um "trocar impressora",
 * mas aquilo e uma saida de EMERGENCIA — exige um documento aberto e que a
 * folha ja tenha saido no lugar errado. Montar o terminal antes do servico, ou
 * trocar a termica da cozinha, precisa de um lugar para olhar e ajustar sem
 * imprimir nada. Este e o lugar, ao lado das chaves que dizem QUAIS documentos
 * a filial imprime.
 *
 * POR QUE ELE E DO APARELHO, E NAO DA FILIAL. A autorizacao de porta serial do
 * WebSerial pertence ao navegador daquele terminal: nao viaja entre aparelhos
 * e nao pode ser concedida remotamente. Por isso este painel nao salva nada no
 * servidor e nao depende de `branch.manage` — quem esta na frente do terminal
 * e quem pode, e quem consegue, dizer qual porta e a da cozinha.
 *
 * O QUE ELE NAO PROMETE. `SerialPort.getInfo()` expoe MODELO
 * (`usbVendorId`/`usbProductId`), nunca numero de serie. Com duas termicas
 * iguais o pareamento gravado nao distingue nada, e o painel DIZ isso em vez
 * de exibir um vinculo que a proxima impressao nao consegue cumprir.
 */
export function PrinterRoutesPanel() {
  const { t } = useTranslation();
  const desktop = getDesktopBridge();
  return (
    <>
      <section
        className="printer-routes"
        aria-label={t("settings.printers.connectivityTitle")}
      >
        <strong>{t("settings.printers.connectivityTitle")}</strong>
        <p>{t("settings.printers.connectivityDescription")}</p>
        <p className="printer-routes-note">
          {t("settings.printers.connectivityNetwork")}
        </p>
        <p className="printer-routes-note">
          {t("settings.printers.connectivityBluetooth")}
        </p>
        <p className="printer-routes-note">
          {t("settings.printers.connectivityBrowser")}
        </p>
      </section>
      {desktop ? (
        <NativePrinterRoutesPanel bridge={desktop} />
      ) : (
        <BrowserPrinterRoutesPanel />
      )}
    </>
  );
}

function BrowserPrinterRoutesPanel() {
  const { t } = useTranslation();
  /** {papel -> identidade formatada}; papel ausente = nao pareado. */
  const [routes, setRoutes] = useState<Partial<Record<PrinterRole, string>>>(
    {},
  );
  /** Quantas portas autorizadas respondem por cada identidade de modelo. */
  const [matchesByIdentity, setMatchesByIdentity] = useState<
    Record<string, number>
  >({});
  const suportado = thermalPrintingSupported();

  const recarregar = useCallback(() => {
    const mapa = readPrinterRoutes();
    const rotulos: Partial<Record<PrinterRole, string>> = {};
    for (const role of PRINTER_ROLES) {
      const rotulo = formatPrinterIdentity(mapa[role]);
      if (rotulo) rotulos[role] = rotulo;
    }
    setRoutes(rotulos);
    if (!suportado) return;
    void readGrantedPrinterIdentities().then((identidades) => {
      const contagem: Record<string, number> = {};
      for (const identidade of identidades) {
        const chave = formatPrinterIdentity(identidade);
        if (!chave) continue;
        contagem[chave] = (contagem[chave] ?? 0) + 1;
      }
      setMatchesByIdentity(contagem);
    });
  }, [suportado]);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  function esquecer(role: PrinterRole) {
    forgetPrinterRoute(role);
    recarregar();
  }

  return (
    <section
      className="printer-routes"
      aria-label={t("settings.printers.title")}
    >
      <div className="printer-routes-head">
        <Printer size={16} />
        <div>
          <strong>{t("settings.printers.title")}</strong>
          <p>{t("settings.printers.description")}</p>
        </div>
      </div>

      {!suportado && (
        <p className="printer-routes-note" role="status">
          {t("settings.printers.unsupported")}
        </p>
      )}

      <ul className="printer-routes-list">
        {PRINTER_ROLES.map((role) => {
          const identidade = routes[role];
          const iguais = identidade ? (matchesByIdentity[identidade] ?? 0) : 0;
          return (
            <li key={role} className="printer-routes-row">
              <div className="printer-routes-role">
                <strong>{t(ROLE_LABEL_KEY[role])}</strong>
                <span className="printer-routes-identity">
                  {identidade ?? t("settings.printers.unpaired")}
                </span>
                {iguais > 1 && (
                  <span className="printer-routes-ambiguous">
                    <TriangleAlert size={13} />
                    {t("settings.printers.ambiguous", { count: iguais })}
                  </span>
                )}
              </div>
              {identidade && (
                <button
                  type="button"
                  className="printer-routes-forget"
                  onClick={() => esquecer(role)}
                >
                  <Unlink size={14} />
                  {t("settings.printers.forget")}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <p className="printer-routes-note">{t("settings.printers.forgetHint")}</p>
    </section>
  );
}
