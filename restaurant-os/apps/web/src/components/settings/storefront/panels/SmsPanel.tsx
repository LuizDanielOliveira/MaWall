import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { StorefrontNumberField } from "../../storefront-v5-fields";
import { useStorefrontEngine } from "../engine-context";

/*
 * Avancado › Codigos por SMS (X12): o teto de codigos por hora, GUARDADO para
 * o dia em que houver provedor. Configurar nao liga o SMS — o provedor e a
 * liberacao da plataforma decidem; hoje a conta do cliente entra com telefone
 * e senha, e a frase diz isso em vez de prometer um codigo que nao chega.
 */
export function SmsPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody">
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.ops.sms.off")}</span>
      </p>
      <StorefrontNumberField
        {...engine.blockProps}
        field="otpHourlyCap"
        min={1}
        max={500}
        unit={t("storefrontV5.ops.sms.perHour")}
        hint={t("storefrontV5.ops.sms.hint")}
      />
    </div>
  );
}
