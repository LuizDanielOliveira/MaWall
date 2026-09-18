import type {
  CourierPayReason,
  CourierPayReasonCode,
  CourierPayTotal,
  DeliveryCourier,
} from "../../lib/api";

export declare const COURIER_PAY_REASON_KEYS: Readonly<
  Record<CourierPayReasonCode, string>
>;

/** A chave de catalogo deste motivo, ou `null` para codigo desconhecido. */
export function courierPayReasonKey(
  codigo: CourierPayReasonCode | string,
): string | null;

/** Ha motivo que a ficha do entregador resolve? Entao o aviso ganha acao. */
export function courierPayFixable(
  motivos: readonly CourierPayReason[] | null | undefined,
): boolean;

/**
 * O total como a TELA precisa dele.
 *
 * `cents: null` e a garantia central: com `estado: "nada"` nao existe numero a
 * imprimir, e o tipo obriga quem consome a tratar isso ANTES de chamar o
 * formatador de moeda. `estado: "parcial"` viaja junto do numero para a tela
 * marcar o valor como parcial em vez de total fechado.
 */
export type CourierPayViewState = {
  estado: "nada" | "parcial" | "completo";
  cents: number | null;
  calculadas: number;
  pendentes: number;
  motivos: readonly CourierPayReason[];
};

export function courierPayView(
  pay: CourierPayTotal | null | undefined,
): CourierPayViewState | null;

/** `true`, `false`, ou `null` quando o servidor nao disse. Nunca inventa. */
export function courierPayReady(
  courier:
    | (Partial<
        Pick<
          DeliveryCourier,
          | "payConfigured"
          | "payModel"
          | "payFixedCents"
          | "payPerKmCents"
          | "payPercentBps"
          | "payZoneCents"
        >
      > | null)
    | undefined,
): boolean | null;
