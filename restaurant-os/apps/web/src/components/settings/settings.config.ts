import type { BranchSettings } from "../../lib/api";

// Config declarativa das regras da filial. Nada de texto avaliado em tempo de
// import: os campos carregam apenas CHAVES de i18n, traduzidas no render
// (SettingsCenter) via t().
export type SettingField = {
  key: keyof BranchSettings;
  labelKey: string;
  descriptionKey: string;
  type: "toggle" | "number" | "select" | "text";
  min?: number;
  max?: number;
  unit?: string;
  options?: { value: string; labelKey: string }[];
  /**
   * `select` desenhado como cartoes de escolha (um radiogroup). O cartao
   * mostra o rotulo da opcao; a dica, quando existe, vem de quem desenha.
   */
  presentation?: "cards";
  warningKey?: string;
  /** Salvar este campo abre uma confirmacao com a consequencia escrita. */
  confirm?: "currency";
};

export type SettingGroupId =
  | "general"
  | "financial"
  | "cash"
  | "stock"
  | "orders"
  | "production"
  | "reservations"
  | "tables"
  | "map"
  | "print"
  | "security";

export type SettingGroup = {
  id: SettingGroupId;
  rows: SettingField[];
};

const FIELDS = "settings.config.fields";
const WARNINGS = "settings.config.warnings";

function field(
  key: keyof BranchSettings,
  rest: Omit<SettingField, "key" | "labelKey" | "descriptionKey">,
): SettingField {
  return {
    key,
    labelKey: `${FIELDS}.${key}.label`,
    descriptionKey: `${FIELDS}.${key}.description`,
    ...rest,
  };
}

function option(key: keyof BranchSettings, value: string, optionKey: string) {
  return { value, labelKey: `${FIELDS}.${key}.options.${optionKey}` };
}

/** Opcoes cuja chave no catalogo e o proprio valor (a rota mora no teto). */
function choices(key: keyof BranchSettings, ...values: string[]) {
  return values.map((value) => option(key, value, value));
}

export const settingGroups: SettingGroup[] = [
  {
    id: "general",
    rows: [
      field("timezone", {
        type: "select",
        options: [
          option("timezone", "America/Sao_Paulo", "saoPaulo"),
          option("timezone", "America/Manaus", "manaus"),
          option("timezone", "America/Rio_Branco", "rioBranco"),
        ],
      }),
      field("currency", {
        type: "select",
        // Trocar a moeda nao converte preco nenhum no servidor
        // (`settings.service.ts` so grava a moeda na Branch). O aviso na linha
        // e a confirmacao antes de salvar (`confirm: "currency"`) existem
        // porque o campo era um <select> e um clique.
        warningKey: `${WARNINGS}.currency`,
        confirm: "currency",
        options: [
          option("currency", "BRL", "brl"),
          option("currency", "USD", "usd"),
          option("currency", "EUR", "eur"),
        ],
      }),
      field("locale", {
        type: "select",
        options: [
          option("locale", "pt-BR", "ptBR"),
          option("locale", "en-US", "enUS"),
        ],
      }),
    ],
  },
  {
    id: "financial",
    rows: [
      field("serviceFeePercent", { type: "number", min: 0, max: 100, unit: "%" }),
      field("allowDiscounts", { type: "toggle" }),
      field("defaultDiscountLimitPercent", {
        type: "number",
        min: 0,
        max: 100,
        unit: "%",
      }),
      field("requireDiscountReason", { type: "toggle" }),
      field("allowCourtesy", {
        type: "toggle",
        warningKey: `${WARNINGS}.financial`,
      }),
      field("requireCourtesyReason", { type: "toggle" }),
      field("allowPartialPayments", { type: "toggle" }),
      field("allowOverpayment", { type: "toggle" }),
    ],
  },
  {
    id: "cash",
    rows: [
      field("requireOpenCashRegisterForPayments", { type: "toggle" }),
      field("blockCashCloseWithPendingBills", { type: "toggle" }),
      field("requireCloseNoteOnCashDifference", { type: "toggle" }),
      field("allowCashRegisterReopen", {
        type: "toggle",
        warningKey: `${WARNINGS}.admin`,
      }),
    ],
  },
  {
    id: "stock",
    rows: [
      field("allowNegativeStock", { type: "toggle" }),
      field("blockSaleWithoutStock", {
        type: "toggle",
        warningKey: `${WARNINGS}.recipes`,
      }),
      field("autoMarkProductUnavailableWithoutStock", { type: "toggle" }),
      field("lowStockAlertEnabled", { type: "toggle" }),
      field("stockConsumptionTiming", {
        type: "select",
        options: [
          option("stockConsumptionTiming", "ON_ORDER_SENT", "onOrderSent"),
          option("stockConsumptionTiming", "ON_ITEM_READY", "onItemReady"),
          option("stockConsumptionTiming", "ON_ITEM_DELIVERED", "onItemDelivered"),
          option("stockConsumptionTiming", "ON_BILL_CLOSED", "onBillClosed"),
        ],
      }),
    ],
  },
  {
    id: "orders",
    rows: [
      field("blockBillRequestWithPendingProduction", { type: "toggle" }),
      field("allowNewOrdersAfterBillRequested", { type: "toggle" }),
      field("allowCancelSentOrderBeforePreparation", { type: "toggle" }),
      field("requireCancelReason", { type: "toggle" }),
    ],
  },
  {
    id: "production",
    rows: [
      field("lateOrderThresholdMinutes", {
        type: "number",
        min: 1,
        max: 240,
        unit: "min",
      }),
      field("criticalOrderThresholdMinutes", {
        type: "number",
        min: 1,
        max: 360,
        unit: "min",
      }),
      field("allowDirectReadyFromOpen", { type: "toggle" }),
      field("showDeliveredTicketsInKds", { type: "toggle" }),
      // Pronto pelo tempo (15/11/2026). A primeira opcao e o padrao do banco.
      field("readyAuthority", {
        type: "select",
        presentation: "cards",
        options: choices("readyAuthority", "KITCHEN_SCREEN", "TIME_CONFIRM"),
      }),
      field("readyClockCounter", { type: "toggle" }),
      field("readyOverdueAlert", {
        type: "select",
        options: choices(
          "readyOverdueAlert",
          "AT_DEADLINE",
          "AFTER_5",
          "AFTER_10",
          "OFF",
        ),
      }),
    ],
  },
  {
    id: "reservations",
    rows: [
      field("allowReservationWithoutCustomer", { type: "toggle" }),
      field("defaultReservationDurationMinutes", {
        type: "number",
        min: 15,
        max: 480,
        unit: "min",
      }),
      field("reservationArrivalToleranceMinutes", {
        type: "number",
        min: 0,
        max: 240,
        unit: "min",
      }),
      field("reservationNoShowAfterMinutes", {
        type: "number",
        min: 0,
        max: 480,
        unit: "min",
      }),
      field("blockReservationConflict", { type: "toggle" }),
      field("allowReservationWithoutTable", { type: "toggle" }),
    ],
  },
  {
    id: "tables",
    rows: [
      field("requireCleanBeforeNewSession", { type: "toggle" }),
      field("autoSetTableDirtyAfterSessionClose", { type: "toggle" }),
      field("occupiedTableAlertMinutes", {
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      }),
      field("waitingPaymentAlertMinutes", {
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      }),
      field("dirtyTableAlertMinutes", {
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      }),
    ],
  },
  {
    id: "map",
    rows: [
      field("showTableTimers", { type: "toggle" }),
      field("showReservationBadgesOnMap", { type: "toggle" }),
      field("showCustomerNameOnOccupiedTable", {
        type: "toggle",
        warningKey: `${WARNINGS}.privacy`,
      }),
      field("floorMapSnapToGrid", { type: "toggle" }),
      field("floorMapGridSize", { type: "number", min: 8, max: 80, unit: "px" }),
    ],
  },
  {
    id: "print",
    rows: [
      field("printKitchenTickets", { type: "toggle" }),
      field("printBarTickets", { type: "toggle" }),
      field("printCustomerBill", { type: "toggle" }),
      field("autoPrintKitchenOnOrderSent", { type: "toggle" }),
      field("autoPrintBarOnOrderSent", { type: "toggle" }),
      field("autoPrintTicketCopies", { type: "number", min: 1, max: 5 }),
      field("autoPrintCourierCopies", { type: "number", min: 0, max: 5 }),
    ],
  },
  {
    id: "security",
    rows: [
      field("enableOperationalAlerts", { type: "toggle" }),
      field("enableSoundAlerts", { type: "toggle" }),
      field("enableBrowserNotifications", { type: "toggle" }),
      field("requireStrongPassword", { type: "toggle" }),
      field("sessionTimeoutMinutes", {
        type: "number",
        min: 0,
        max: 1440,
        unit: "min",
      }),
    ],
  },
];
