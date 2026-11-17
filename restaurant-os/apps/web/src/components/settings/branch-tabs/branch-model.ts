import type { BranchSettings } from "../../../lib/api";
import type {
  SettingsEditSession,
  SettingsDraft,
} from "../../../lib/settings-draft-session";
import type {
  SettingField,
  SettingGroup,
  SettingGroupId,
} from "../settings.config";

export type BranchGroupId = Exclude<SettingGroupId, "general">;
export type BranchTask = {
  id: string;
  fields: readonly (keyof BranchSettings)[];
};

/** Cada chave antiga aparece uma vez. Pares com regras cruzadas ficam juntos. */
export const BRANCH_TASKS = {
  financial: [
    { id: "service", fields: ["serviceFeePercent"] },
    {
      id: "discounts",
      fields: [
        "allowDiscounts",
        "defaultDiscountLimitPercent",
        "requireDiscountReason",
      ],
    },
    { id: "courtesy", fields: ["allowCourtesy", "requireCourtesyReason"] },
    { id: "payments", fields: ["allowPartialPayments", "allowOverpayment"] },
  ],
  cash: [
    { id: "opening", fields: ["requireOpenCashRegisterForPayments"] },
    {
      id: "closing",
      fields: [
        "blockCashCloseWithPendingBills",
        "requireCloseNoteOnCashDifference",
      ],
    },
    { id: "reopening", fields: ["allowCashRegisterReopen"] },
  ],
  stock: [
    {
      id: "availability",
      fields: [
        "allowNegativeStock",
        "blockSaleWithoutStock",
        "autoMarkProductUnavailableWithoutStock",
      ],
    },
    { id: "alerts", fields: ["lowStockAlertEnabled"] },
    { id: "consumption", fields: ["stockConsumptionTiming"] },
  ],
  orders: [
    {
      id: "bill",
      fields: [
        "blockBillRequestWithPendingProduction",
        "allowNewOrdersAfterBillRequested",
      ],
    },
    {
      id: "cancellation",
      fields: ["allowCancelSentOrderBeforePreparation", "requireCancelReason"],
    },
  ],
  production: [
    {
      id: "deadlines",
      fields: ["lateOrderThresholdMinutes", "criticalOrderThresholdMinutes"],
    },
    {
      // Pronto pelo tempo: o tempo de preparo mora na Loja e so e lido aqui.
      id: "ready",
      fields: ["readyAuthority", "readyClockCounter", "readyOverdueAlert"],
    },
    {
      id: "flow",
      fields: ["allowDirectReadyFromOpen", "showDeliveredTicketsInKds"],
    },
  ],
  reservations: [
    {
      id: "identification",
      fields: [
        "allowReservationWithoutCustomer",
        "allowReservationWithoutTable",
      ],
    },
    {
      id: "timing",
      fields: [
        "defaultReservationDurationMinutes",
        "reservationArrivalToleranceMinutes",
        "reservationNoShowAfterMinutes",
      ],
    },
    { id: "conflicts", fields: ["blockReservationConflict"] },
  ],
  tables: [
    {
      id: "turnover",
      fields: [
        "requireCleanBeforeNewSession",
        "autoSetTableDirtyAfterSessionClose",
      ],
    },
    {
      id: "timers",
      fields: [
        "occupiedTableAlertMinutes",
        "waitingPaymentAlertMinutes",
        "dirtyTableAlertMinutes",
      ],
    },
  ],
  map: [
    {
      id: "visibility",
      fields: [
        "showTableTimers",
        "showReservationBadgesOnMap",
        "showCustomerNameOnOccupiedTable",
      ],
    },
    { id: "grid", fields: ["floorMapSnapToGrid", "floorMapGridSize"] },
  ],
  print: [
    {
      id: "kitchen",
      fields: ["printKitchenTickets", "autoPrintKitchenOnOrderSent"],
    },
    { id: "bar", fields: ["printBarTickets", "autoPrintBarOnOrderSent"] },
    {
      id: "copies",
      fields: ["autoPrintTicketCopies", "autoPrintCourierCopies"],
    },
    { id: "bill", fields: ["printCustomerBill"] },
  ],
  security: [
    {
      id: "alerts",
      fields: [
        "enableOperationalAlerts",
        "enableSoundAlerts",
        "enableBrowserNotifications",
      ],
    },
    {
      id: "access",
      fields: ["requireStrongPassword", "sessionTimeoutMinutes"],
    },
  ],
} as const satisfies Record<BranchGroupId, readonly BranchTask[]>;

export function tasksFor(group: SettingGroup): readonly BranchTask[] {
  return group.id === "general" ? [] : BRANCH_TASKS[group.id];
}

export function taskFields(
  group: SettingGroup,
  task: BranchTask,
): SettingField[] {
  return task.fields
    .map((key) => group.rows.find((field) => field.key === key))
    .filter((field): field is SettingField => Boolean(field));
}

export function taskDraft(
  session: SettingsEditSession | null,
  task: BranchTask,
): SettingsDraft {
  if (!session) return {};
  return Object.fromEntries(
    task.fields
      .filter(
        (key) =>
          Object.hasOwn(session.draft, key) &&
          !Object.is(session.draft[key], session.baseline[key]),
      )
      .map((key) => [key, session.draft[key]]),
  ) as SettingsDraft;
}

/** Descartar uma tarefa nunca apaga o rascunho de outra tarefa ou secao. */
export function discardTask(
  session: SettingsEditSession | null,
  task: BranchTask,
): SettingsEditSession | null {
  if (!session) return null;
  const draft = Object.fromEntries(
    Object.entries(session.draft).filter(
      ([key]) => !task.fields.includes(key as keyof BranchSettings),
    ),
  ) as SettingsDraft;
  return Object.keys(draft).length ? { ...session, draft } : null;
}

/** A releitura nao substitui o valor digitado nem o retrato inicial da edicao. */
export function editTaskField(
  session: SettingsEditSession | null,
  data: BranchSettings,
  key: keyof BranchSettings,
  value: unknown,
): SettingsEditSession {
  return {
    baseline: session?.baseline ?? data,
    draft: { ...session?.draft, [key]: value },
  };
}

export function taskConflicts(
  session: SettingsEditSession | null,
  data: BranchSettings,
  task: BranchTask,
): (keyof BranchSettings)[] {
  if (!session) return [];
  return task.fields.filter(
    (key) =>
      Object.hasOwn(taskDraft(session, task), key) &&
      !Object.is(session.baseline[key], data[key]),
  );
}
