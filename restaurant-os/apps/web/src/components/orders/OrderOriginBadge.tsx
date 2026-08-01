import { useTranslation } from "react-i18next";
import type { OrderOrigin } from "../../lib/api";

/**
 * Selo da origem COMERCIAL do pedido.
 *
 * Nao aparece para `INTERNAL`: pedido do salao e a maioria esmagadora da
 * lista, e marcar todos eles com um selo "interno" so cria ruido em volta
 * exatamente do que importa destacar — o que veio de fora.
 */
export function OrderOriginBadge({
  origin,
  originRef,
}: {
  origin?: OrderOrigin | null;
  originRef?: string | null;
}) {
  const { t } = useTranslation();
  if (!origin || origin === "INTERNAL") return null;

  const label =
    origin === "IFOOD"
      ? t("orders.origin.ifood")
      : t("orders.origin.publicLink");

  return (
    <i
      className={`order-origin-badge is-${origin.toLowerCase().replace("_", "-")}`}
      // A referencia externa e o que o operador usa para achar o pedido no
      // painel do parceiro quando o cliente liga reclamando.
      title={originRef ? `${label} · ${originRef}` : label}
    >
      {label}
    </i>
  );
}
