/*
 * OS AJUSTES NO CORPO DO ENVIO (`POST /orders/direct` e `POST /delivery`),
 * pelo contrato do servidor (`design-ajustes/contrato.md`, 10/11/2026).
 *
 * Os nomes moram SO aqui. O corpo entra na identidade do envio (chave de
 * idempotencia): o mesmo rascunho com os mesmos ajustes da a mesma chave. Os
 * tokens de aprovacao ficam FORA da identidade, como no servidor (contrato
 * 2 e 7.4): o gerente aprovar de novo depois dos 300 s nunca cria outro pedido.
 *
 * Comentario sem acento (catraca de i18n).
 */
import { discountCentsOf, type Adjustments, type DiscountAdj, type Reason, type ReasonCode, type ServiceAdj } from "./adjust";

/** Os recursos que o servidor anuncia em `GET /orders/intake-context`. */
export const ADJUST_FEATURE = Object.freeze({
  discount: "order-discount",
  fee: "delivery-fee-override",
  service: "bill-service-adjust",
  surcharge: "order-surcharge",
  approval: "manager-approval",
});

export type AdjustFeatures = { discount: boolean; fee: boolean; service: boolean; surcharge: boolean; approval: boolean };

export const NO_ADJUST_FEATURES: AdjustFeatures = Object.freeze({
  discount: false,
  fee: false,
  service: false,
  surcharge: false,
  approval: false,
});

export function adjustFeaturesOf(features: readonly string[]): AdjustFeatures {
  return {
    discount: features.includes(ADJUST_FEATURE.discount),
    fee: features.includes(ADJUST_FEATURE.fee),
    service: features.includes(ADJUST_FEATURE.service),
    surcharge: features.includes(ADJUST_FEATURE.surcharge),
    approval: features.includes(ADJUST_FEATURE.approval),
  };
}

/** O motivo no enum do servidor (`AdjustmentReason`). */
export type ReasonBody = "CORTESIA" | "ERRO_DA_CASA" | "CLIENTE_FREQUENTE" | "OUTRO";

const REASON_BODY: Record<ReasonCode, ReasonBody> = {
  courtesy: "CORTESIA",
  houseError: "ERRO_DA_CASA",
  frequent: "CLIENTE_FREQUENTE",
  other: "OUTRO",
};

export function reasonBody(reason: Reason): { reason: ReasonBody; note?: string } {
  const code = reason.code ?? "other";
  const note = reason.other.trim();
  return { reason: REASON_BODY[code], ...(code === "other" && note ? { note } : {}) };
}

/** As acoes de aprovacao do contrato (1). */
export { APPROVAL_ACTION } from "../../../components/manager-approval/approval-codes";

export type AdjustmentFields = {
  discountCents?: number;
  discountPercentTenths?: number;
  discountReason?: ReasonBody;
  discountNote?: string;
  approvalToken?: string;
  surcharges?: Array<{ name: string; amountCents: number }>;
  /** So em `POST /delivery`. */
  deliveryFeeOverrideCents?: number;
  deliveryFeeOverrideReason?: ReasonBody;
  deliveryFeeOverrideNote?: string;
  deliveryFeeApprovalToken?: string;
};

/**
 * Os campos que vao no corpo: so o que o servidor anunciou e o canal aceita.
 * O desconto em % leva o valor que a tela mostrou (`discountCents`) e os
 * decimos: o servidor recalcula e recusa se divergir.
 */
export function adjustmentFields(input: {
  adjust: Adjustments | null | undefined;
  channel: "balcao" | "retirada" | "entrega";
  itemsCents: number;
  quotedFeeCents: number | null;
  features: AdjustFeatures;
}): AdjustmentFields {
  const adjust = input.adjust;
  const out: AdjustmentFields = {};
  if (!adjust) return out;
  const discount = adjust.discount;
  if (discount && input.features.discount) {
    const cents = discountCentsOf(discount, input.itemsCents);
    const reason = reasonBody(discount.reason);
    out.discountCents = cents;
    if (discount.mode === "pct") out.discountPercentTenths = discount.value;
    out.discountReason = reason.reason;
    if (reason.note) out.discountNote = reason.note;
    // O proprio logado confirma pelo step-up dele (token vazio): nada vai no corpo.
    if (discount.approval?.token) out.approvalToken = discount.approval.token;
  }
  if (adjust.surcharge && input.features.surcharge) {
    out.surcharges = [{ name: adjust.surcharge.label.trim(), amountCents: adjust.surcharge.cents }];
  }
  if (adjust.fee && input.channel === "entrega" && input.features.fee && input.quotedFeeCents !== null) {
    const reason = reasonBody(adjust.fee.reason);
    out.deliveryFeeOverrideCents = adjust.fee.feeCents;
    out.deliveryFeeOverrideReason = reason.reason;
    if (reason.note) out.deliveryFeeOverrideNote = reason.note;
    if (adjust.fee.approval?.token) out.deliveryFeeApprovalToken = adjust.fee.approval.token;
  }
  return out;
}

/** A forma canonica para a identidade do envio: sem os tokens (contrato 2 e 7.4). */
export function canonicalAdjustments(fields: AdjustmentFields): unknown[] {
  const any =
    fields.discountCents !== undefined || fields.surcharges !== undefined || fields.deliveryFeeOverrideCents !== undefined;
  if (!any) return [];
  return [
    [
      fields.discountCents ?? null,
      fields.discountPercentTenths ?? null,
      fields.discountReason ?? null,
      fields.discountNote ?? null,
      (fields.surcharges ?? []).map((item) => [item.name, item.amountCents]),
      fields.deliveryFeeOverrideCents ?? null,
      fields.deliveryFeeOverrideReason ?? null,
      fields.deliveryFeeOverrideNote ?? null,
    ],
  ];
}

/** O corpo do `PATCH /bills/:id/service` (contrato 3): o % exato, o motivo e o comprovante. */
export function serviceBody(adj: ServiceAdj): { servicePercent: number | null; reason?: ReasonBody; note?: string; approvalToken?: string } {
  // Voltar ao da casa: `null`, sem motivo nem aprovacao (contrato 3).
  if (adj.mode === "house") return { servicePercent: null };
  const reason = reasonBody(adj.reason);
  return {
    servicePercent: adj.mode === "none" ? 0 : adj.pct,
    reason: reason.reason,
    ...(reason.note ? { note: reason.note } : {}),
    ...(adj.mode === "custom" && adj.approval?.token ? { approvalToken: adj.approval.token } : {}),
  };
}

/**
 * O corpo do `PATCH /bills/:id/discount` (contrato 4): o desconto em centavos
 * sobre a conta de AGORA (o % ja calculado), o motivo e o comprovante.
 */
export function billDiscountBody(adj: DiscountAdj, cents: number): { discountCents: number; reason: ReasonBody; note?: string; approvalToken?: string } {
  const reason = reasonBody(adj.reason);
  return {
    discountCents: cents,
    reason: reason.reason,
    ...(reason.note ? { note: reason.note } : {}),
    ...(adj.approval?.token ? { approvalToken: adj.approval.token } : {}),
  };
}
