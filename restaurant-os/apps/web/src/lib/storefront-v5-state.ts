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
  | "publicacao"
  | "capacidade";
export type StorefrontChecklistItem = {
  id: string;
  section: StorefrontSectionId;
  configured: boolean | null;
  required: boolean;
};

/** Progresso de cadastro; nunca e uma certificacao operacional ou de pagamento. */
export function storefrontChecklist(
  data: StorefrontConfig,
  hours: StorefrontOpeningHours | undefined,
  published: StorefrontPublishedState | undefined,
  configured?: { loyalty?: boolean; welcome?: boolean; catalog?: boolean },
): StorefrontChecklistItem[] {
  return [
    {
      id: "address",
      section: "visao",
      configured: Boolean(data.slug),
      required: true,
    },
    {
      id: "service",
      section: "atendimento",
      configured:
        data.acceptsPickup || data.acceptsDelivery || data.acceptsTable,
      required: true,
    },
    {
      id: "catalog",
      section: "vitrine",
      configured: configured?.catalog ?? null,
      required: true,
    },
    {
      id: "logo",
      section: "aparencia",
      configured: Boolean(data.logoUrl),
      required: false,
    },
    {
      id: "cover",
      section: "aparencia",
      configured: Boolean(data.coverUrl),
      required: false,
    },
    {
      id: "hours",
      section: "atendimento",
      configured: hours ? hours.windows.length > 0 : null,
      required: false,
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
      required: true,
    },
    {
      id: "delivery",
      section: "atendimento",
      configured: data.acceptsDelivery,
      required: false,
    },
    {
      id: "table",
      section: "mesas",
      configured: data.acceptsTable && data.activeTableQrCount > 0,
      required: false,
    },
    {
      id: "welcome",
      section: "cupons",
      configured:
        configured?.welcome ?? (published?.welcomeCoupon ? true : null),
      required: false,
    },
    {
      id: "reviews",
      section: "avaliacoes",
      configured: data.reviewsEnabled,
      required: false,
    },
    {
      id: "loyalty",
      section: "clube",
      configured:
        configured?.loyalty ?? (published?.capabilities.loyalty ? true : null),
      required: false,
    },
    {
      id: "login",
      section: "contas",
      configured: data.customerLoginEnabled,
      required: false,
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
