import { useTranslation } from "react-i18next";
import type { OrderOrigin } from "../../lib/api";

/**
 * Selo da origem COMERCIAL do pedido: iFood, Loja online ou Casa.
 *
 * O pedido da CASA passou a ter selo tambem (11/09/2026). Antes ele era o unico
 * sem marca, e a ausencia tinha de ser lida como "entao e da casa" — uma
 * deducao por omissao, que so funciona para quem ja conhece a tela. Com os tres
 * selos, a linha de Pedidos e a da Cozinha dizem a mesma palavra para a mesma
 * coisa, que e a regra "as duas telas falam a mesma lingua".
 *
 * A cor nunca sai daqui: quem pinta e `--ros-origin-*`, por `data-origin`. Hex
 * em TSX nao flipa no tema escuro, ignora o accent da filial e reprova a
 * catraca de adocao de tokens.
 */
export function OrderOriginBadge({
  origin,
  originRef,
}: {
  origin?: OrderOrigin | null;
  originRef?: string | null;
}) {
  const { t } = useTranslation();
  if (!origin) return null;

  const label =
    origin === "IFOOD"
      ? t("orders.origin.ifood")
      : origin === "NINETYNINE_FOOD"
        ? t("orders.origin.ninetyNineFood")
        : origin === "PUBLIC_LINK"
          ? t("orders.origin.storefront")
          : t("orders.origin.house");

  const tone =
    origin === "IFOOD"
      ? "ifood"
      : origin === "NINETYNINE_FOOD"
        ? "ninetynine"
        : origin === "PUBLIC_LINK"
          ? "link"
          : "house";

  return (
    <i
      className={`order-origin-badge is-${origin.toLowerCase().replaceAll("_", "-")}`}
      data-origin={tone}
      // A referencia externa e o que o operador usa para achar o pedido no
      // painel do parceiro quando o cliente liga reclamando.
      title={originRef ? `${label} · ${originRef}` : label}
    >
      <span className="order-origin-dot" aria-hidden="true" />
      {label}
    </i>
  );
}
