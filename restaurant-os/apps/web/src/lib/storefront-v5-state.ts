import type {
  StorefrontConfig,
  StorefrontConfigInput,
  StorefrontOpeningHours,
} from "./api";
import {
  STOREFRONT_PAYMENT_METHODS,
  type StorefrontPaymentMethod,
  type StorefrontPaymentState,
} from "./storefront-payment-status";

/*
 * OS 8 ESSENCIAIS — a unica coisa que conta como "pronta para vender"
 * (SPEC §5, reescrita na R2).
 *
 * O checklist anterior contava 13 itens, separava "obrigatorio" de "opcional"
 * e dizia "4 de 4" com logo e capa vazios (relatorio de 01/10/2026, m37). A
 * lista nova tem SO o que impede ou estraga a primeira venda, e cada item e
 * verdade medida:
 *  - logo e capa vazios NAO contam como feitos;
 *  - "um pagamento" exige o selo `active` com a loja no ar (o que o cliente
 *    ve), e antes de ir ao ar basta um ligado que nao esteja esperando
 *    liberacao;
 *  - leitura que nao chegou e `null`: nem feito, nem falta.
 * Telefone, frase e "sobre" ajudam, mas nao impedem a loja de vender — e por
 * isso nao estao aqui.
 */
export type StorefrontEssentialId =
  | "endereco"
  | "logo"
  | "capa"
  | "horarios"
  | "recebe"
  | "cardapio"
  | "pagamento"
  | "noar";

export type StorefrontEssential = {
  id: StorefrontEssentialId;
  done: boolean | null;
};

export function storefrontEssentials(input: {
  data: StorefrontConfig;
  hours: StorefrontOpeningHours | undefined;
  /** Produtos ativos; `undefined` = sem permissao ou sem leitura. */
  catalogCount: number | undefined;
  paymentStates: Record<StorefrontPaymentMethod, StorefrontPaymentState>;
}): StorefrontEssential[] {
  const { data, hours, catalogCount, paymentStates } = input;
  // Com marcas no ar, endereco, logo e capa sao os de cada marca.
  const brandStores = (data.brandStoreCount ?? 0) > 0;
  const live = (Boolean(data.slug) || brandStores) && data.enabled;
  const states = STOREFRONT_PAYMENT_METHODS.map(
    (method) => paymentStates[method],
  );
  const payment = live
    ? states.includes("active")
      ? true
      : states.includes("unverified")
        ? null
        : false
    : states.some((state) => state !== "off" && state !== "pending");
  return [
    { id: "endereco", done: Boolean(data.slug) || brandStores },
    { id: "logo", done: Boolean(data.logoUrl) || brandStores },
    { id: "capa", done: Boolean(data.coverUrl) || brandStores },
    { id: "horarios", done: hours ? hours.windows.length > 0 : null },
    {
      id: "recebe",
      done: data.acceptsPickup || data.acceptsDelivery || data.acceptsTable,
    },
    {
      id: "cardapio",
      done: catalogCount === undefined ? null : catalogCount > 0,
    },
    { id: "pagamento", done: payment },
    { id: "noar", done: live },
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
