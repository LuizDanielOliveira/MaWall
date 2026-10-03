import { useTranslation } from "react-i18next";
import { CalendarX } from "lucide-react";
import { PanelNote } from "../panel-kit";

/*
 * Avancado › Pedidos agendados: INDISPONIVEL NA LOJA (decisao do dono de
 * 02/10/2026, D-R3-2). A loja publica deixou de oferecer horario marcado e a
 * chave saiu daqui: com ela, 15 de 16 filiais mostravam "Ligado" (o padrao do
 * cadastro) sem o cliente ver agendamento nenhum. O servidor continua aceitando
 * `scheduledFor` e os agendados que ja chegaram seguem na fila, em Agendados —
 * e e isso que o painel diz, uma vez.
 */
export function AgendadosPanel() {
  const { t } = useTranslation();
  return (
    <div className="sfx-pbody">
      <PanelNote icon={<CalendarX size={16} />}>
        <p>{t("storefrontV5.ops.agendados.unavailable")}</p>
      </PanelNote>
    </div>
  );
}
