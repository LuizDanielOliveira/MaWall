/**
 * DETALHE SIMPLES DE UM AVISO: o destino de "Ver pedido", "Ver produto" e
 * "Ver aviso" nesta fatia (pedido, produto e a fila chegam depois). Diz o
 * que e, desde quando, e que abrir direto daqui vem na proxima etapa.
 */
import { memo } from "react";
import { clockAt } from "../../../lib/dono-time";
import { useHome } from "../../data/queries";
import { EmptyState, Sheet } from "../../ui";
import { useApp, useRoute } from "../../shell/context";
import { t } from "../texts";

export const NoticeSheet = memo(function NoticeSheet() {
  const { nav, region } = useApp();
  const route = useRoute();
  const open = route.folha === "aviso";
  const home = useHome();
  const need = open ? home.data?.need.top.find((item) => item.id === route.aviso) : undefined;
  return (
    <Sheet open={open} onClose={nav.close} title={need ? need.title : t("notice.title")} lead={need?.detail || undefined}>
      {need ? (
        <div className="dn-notice">
          <p className="dn-notice__since">{t("notice.since", { time: clockAt(need.since, region) })}</p>
          <p className="dn-notice__later" data-dn-message="">
            {t("notice.later")}
          </p>
        </div>
      ) : (
        <EmptyState icon="check" title={t("notice.gone")} />
      )}
    </Sheet>
  );
});
