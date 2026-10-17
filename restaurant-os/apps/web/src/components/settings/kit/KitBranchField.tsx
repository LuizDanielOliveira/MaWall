import { useTranslation } from "react-i18next";
import type { BranchSettings } from "../../../lib/api";
import type { SettingField } from "../settings.config";
import type { BranchSettingsEngine } from "./branch-settings-engine";
import { KitChoiceField, type KitConfirmCopy } from "./kit-fields";
import { KitNumberField, KitToggleField } from "./kit-inputs";

/*
 * UM CAMPO DE `settings.config` DESENHADO PELO KIT E LIGADO AO MOTOR.
 *
 * As secoes de Configuracoes ja declaram os seus campos (chave, tipo, limites,
 * rotulo, ajuda, aviso). Uma aba do kit nao repete nada disso: entrega o
 * campo declarado e o motor, e esta peca escolhe o controle (interruptor,
 * numero ou cartoes de escolha), mostra o valor gravado, grava no toque,
 * mostra o estado no campo e reenvia o que foi PEDIDO no "Tentar de novo".
 * O que o servidor recusaria (numero fora do limite, regra cruzada) e barrado
 * pelo motor antes do PATCH e aparece aqui, no campo.
 *
 * So le o TIPO de `settings.config` (import de tipo): o modulo continua no
 * chunk de Configuracoes, que ja o carrega.
 */
export function KitBranchField({
  field,
  engine,
  confirm,
}: {
  field: SettingField;
  engine: BranchSettingsEngine;
  /** Pergunta no proprio cartao antes de gravar (so para campo de escolha). */
  confirm?: (from: string | null, to: string) => KitConfirmCopy | null;
}) {
  const { t } = useTranslation();
  const key = field.key;
  const data = engine.data;
  if (!data) return null;
  const value = data[key];
  const common = {
    field: key,
    label: t(field.labelKey),
    description: t(field.descriptionKey),
    warning: field.warningKey ? t(field.warningKey) : undefined,
    disabled: !engine.editable,
    busy: engine.saving,
    status: engine.fields[key],
    onRetry: () => void engine.retry(key),
  };
  const commit = (next: unknown) =>
    void engine.commit({ [key]: next } as Partial<BranchSettings>);
  if (field.type === "toggle")
    return (
      <KitToggleField {...common} checked={value === true} onChange={commit} />
    );
  if (field.type === "number")
    return (
      <KitNumberField
        {...common}
        value={typeof value === "number" ? value : null}
        min={field.min}
        max={field.max}
        unit={field.unit}
        onCommit={commit}
      />
    );
  if (field.type === "select")
    return (
      <KitChoiceField
        {...common}
        value={typeof value === "string" ? value : null}
        onPick={commit}
        confirm={confirm}
        options={(field.options ?? []).map((option) => ({
          value: option.value,
          title: t(option.labelKey),
        }))}
      />
    );
  // "text" nao existe em nenhum grupo de `settings.config` hoje; quando
  // existir, ganha a sua peca em vez de um <input> improvisado aqui.
  return null;
}
