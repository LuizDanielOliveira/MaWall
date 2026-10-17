import { useQuery } from "@tanstack/react-query";
import { type CardMachineReceiptView } from "../../lib/api";
import { cardMachineApi } from "../../lib/card-machine-api";

/*
 * Os rotulos e a disponibilidade da maquininha nao integrada (Point Mini NFC
 * 2), fora do arquivo do componente: `react-refresh/only-export-components`
 * (regra bloqueante do lint) reprova exportar o que nao e componente junto
 * com ele. O historico de pagamentos da mesa le daqui sem carregar a faixa.
 */

const AVAILABILITY_KEY = ["card-machine", "availability"] as const;

/** A filial tem conta do Mercado Pago ativa? Sem ela, a busca nem aparece. */
export function useCardMachineAvailability(
  token: string | null | undefined,
): boolean {
  const query = useQuery({
    queryKey: AVAILABILITY_KEY,
    queryFn: () => cardMachineApi.cardMachineAvailability(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
    retry: false,
  });
  return query.data?.available === true;
}

/** "debmaster" e "master" sao a mesma bandeira para quem esta no balcao. */
export function cardBrandLabel(brand: string | null): string {
  if (!brand) return "";
  const plain = brand.replace(/^deb/i, "");
  if (/^master$/i.test(plain)) return "Mastercard";
  if (/^amex$/i.test(plain)) return "Amex";
  return plain.charAt(0).toUpperCase() + plain.slice(1).toLowerCase();
}

export type Translate = (
  key: string,
  values?: Record<string, unknown>,
) => string;

/** A linha do historico: "Elo •••• 1234 · aut. 123456". */
export function cardMachineReceiptLabel(
  receipt: CardMachineReceiptView,
  t: Translate,
): string | null {
  if (!receipt.cardLast4) return null;
  const brand =
    cardBrandLabel(receipt.cardBrand) ||
    t(`cardMachine.type.${receipt.cardType}`);
  return receipt.authorizationCode
    ? t("cardMachine.receipt", {
        brand,
        last4: receipt.cardLast4,
        auth: receipt.authorizationCode,
      })
    : t("cardMachine.receiptNoAuth", { brand, last4: receipt.cardLast4 });
}
