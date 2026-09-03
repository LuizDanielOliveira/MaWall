import { AlertTriangle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { salonActionErrorCopy } from "./salon-action-error";

/**
 * Falha de uma ESCRITA do salao (aplicar/descartar sugestao da Sinapse).
 *
 * Ate 02/09/2026 a falha de aplicar era pintada com `.salon-card-empty` —
 * 12,5px cinza, sem role e sem icone: literalmente o estilo de "nenhum item".
 * Uma escrita que falhou parecia uma lista vazia. Descartar que falhava nao
 * dizia nada. Daqui em diante: erro NUNCA usa a classe de vazio, tem
 * role="alert" e icone, e a frase vem de `salonActionErrorCopy`.
 */
export function SalonActionAlert({
  error,
  fallbackKey,
}: {
  error: unknown;
  /** Chave i18n usada quando o erro nao traz frase propria do servidor. */
  fallbackKey: string;
}) {
  const { t } = useTranslation();
  const copy = salonActionErrorCopy(error, fallbackKey);
  return (
    <div className="salon-action-alert" role="alert">
      <AlertTriangle size={14} aria-hidden="true" />
      <span>{"key" in copy ? t(copy.key) : copy.text}</span>
    </div>
  );
}
