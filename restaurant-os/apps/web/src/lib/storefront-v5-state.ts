import type {
  StorefrontConfig,
  StorefrontConfigInput,
  StorefrontOpeningHours,
  StorefrontPublishedState,
} from "./api";

export type StorefrontSectionId =
  | "visao"
  | "aparencia"
  | "vitrine"
  | "clube"
  | "avaliacoes"
  | "cupons"
  | "mesas"
  | "contas"
  | "atendimento"
  | "acompanhamento"
  | "pagamento"
  | "capacidade";
export type StorefrontChecklistItem = {
  id: string;
  section: StorefrontSectionId;
  configured: boolean | null;
};

/** Progresso de cadastro; nunca e uma certificacao operacional ou de pagamento. */
export function storefrontChecklist(
  data: StorefrontConfig,
  hours: StorefrontOpeningHours | undefined,
  published: StorefrontPublishedState | undefined,
  configured?: { loyalty?: boolean; welcome?: boolean },
): StorefrontChecklistItem[] {
  return [
    { id: "logo", section: "aparencia", configured: Boolean(data.logoUrl) },
    { id: "cover", section: "aparencia", configured: Boolean(data.coverUrl) },
    {
      id: "hours",
      section: "atendimento",
      configured: hours ? hours.windows.length > 0 : null,
    },
    {
      id: "payment",
      section: "pagamento",
      configured:
        data.acceptsCashOnDelivery ||
        data.acceptsCardOnDelivery ||
        data.acceptsDebitOnDelivery ||
        data.acceptsPixOnDelivery ||
        data.acceptsVoucher ||
        data.acceptsOnlineCard ||
        data.onlinePixMode !== "DISABLED",
    },
    {
      id: "delivery",
      section: "atendimento",
      configured: data.acceptsDelivery,
    },
    {
      id: "table",
      section: "mesas",
      configured: data.acceptsTable && data.activeTableQrCount > 0,
    },
    {
      id: "welcome",
      section: "cupons",
      configured:
        configured?.welcome ?? (published?.welcomeCoupon ? true : null),
    },
    { id: "reviews", section: "avaliacoes", configured: data.reviewsEnabled },
    {
      id: "loyalty",
      section: "clube",
      configured:
        configured?.loyalty ?? (published?.capabilities.loyalty ? true : null),
    },
    {
      id: "login",
      section: "capacidade",
      configured: data.customerLoginEnabled,
    },
  ];
}

/** O nome da rede exige tenant.manage; um payload misto seria recusado inteiro. */
export function writableStorefrontPatch(
  patch: Partial<StorefrontConfigInput>,
  canManageNetwork: boolean,
): Partial<StorefrontConfigInput> {
  const result = { ...patch };
  if (!canManageNetwork) delete result.networkName;
  return result;
}

/** Uma resposta lenta nao apaga a edicao posterior do mesmo campo. */
export function acknowledgeStorefrontDraft(
  draft: Partial<StorefrontConfigInput>,
  savedPatch: Partial<StorefrontConfigInput>,
): Partial<StorefrontConfigInput> {
  const result = { ...draft };
  for (const key of Object.keys(
    savedPatch,
  ) as (keyof StorefrontConfigInput)[]) {
    if (JSON.stringify(result[key]) === JSON.stringify(savedPatch[key]))
      delete result[key];
  }
  return result;
}
