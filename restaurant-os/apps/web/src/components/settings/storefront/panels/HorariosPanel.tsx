import { useTranslation } from "react-i18next";
import { Clock } from "lucide-react";
import {
  StorefrontHoursBlock,
  StorefrontPauseBlock,
} from "../../StorefrontHoursBlock";
import { useExceptionDraft, useWeekDraft } from "../../storefront-hours-state";
import { useStorefrontEngine } from "../engine-context";
import { usePanelChrome, usePanelTab } from "../panel-chrome";
import { PanelTab } from "../panel-kit";
import { storeStatus } from "../signals";
import { statusText } from "../status-text";
import { useSignalInputs } from "../use-signals";

/*
 * Pedidos e entrega › Horarios (D9-D11).
 *
 * Semana: a linha do tempo 0-24 h com edicao no lugar e "Salvar semana" no
 * rodape (o DTO troca a semana INTEIRA). Datas especiais: "Adicionar data"
 * no rodape. Pausa: a MESMA do Inicio, gesto imediato. Os dois rascunhos
 * moram AQUI, no painel, porque e o painel que desenha o rodape — e o rodape
 * muda com a aba.
 *
 * Sem faixa cadastrada a loja publica abre e fecha junto com o CAIXA — o
 * aviso de grade vazia do bloco e a unica frase que conta isso ao dono.
 */
export function HorariosPanel() {
  const { t, i18n } = useTranslation();
  const engine = useStorefrontEngine();
  const { tab } = usePanelTab();
  const inputs = useSignalInputs();
  const access = {
    token: engine.token,
    canManage: engine.canManage,
    branchId: engine.branchId,
  };
  const week = useWeekDraft(access);
  const exceptions = useExceptionDraft(access);
  usePanelChrome({
    footer:
      tab === "pausa"
        ? { mode: "simple" }
        : tab === "datas"
          ? {
              mode: "draft",
              label: t("storefrontV5.ops.horarios.addDate"),
              dirty: exceptions.dirty,
              saving: exceptions.saving,
              error: exceptions.error,
              savedAt: exceptions.savedAt,
              onSave: exceptions.save,
              onDiscard: exceptions.discard,
            }
          : {
              mode: "draft",
              label: t("storefrontV5.ops.horarios.saveWeek"),
              dirty: week.dirty,
              saving: week.saving,
              error: week.error,
              savedAt: week.savedAt,
              onSave: week.save,
              onDiscard: week.discard,
            },
  });
  const status = storeStatus(inputs);
  const head = (
    <span className={`sfx-pill sfx-pill--${status.tone}`}>
      <Clock size={14} aria-hidden="true" />
      {statusText(t, i18n.language, status, inputs.now)}
    </span>
  );
  return (
    <div className="sfx-pbody">
      <PanelTab tab="semana">
        <StorefrontHoursBlock
          token={engine.token}
          canManage={engine.canManage}
          branchId={engine.branchId}
          part="week"
          week={week}
          head={head}
          now={inputs.now}
        />
      </PanelTab>
      <PanelTab tab="datas">
        <StorefrontHoursBlock
          token={engine.token}
          canManage={engine.canManage}
          branchId={engine.branchId}
          part="exceptions"
          exceptionDraft={exceptions}
        />
      </PanelTab>
      <PanelTab tab="pausa">
        <StorefrontPauseBlock
          token={engine.token}
          canManage={engine.canManage}
          branchId={engine.branchId}
        />
      </PanelTab>
    </div>
  );
}
