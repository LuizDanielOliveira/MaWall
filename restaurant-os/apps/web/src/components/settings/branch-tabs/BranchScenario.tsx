import {
  ArrowRight,
  Check,
  Clock3,
  Package,
  Printer,
  ReceiptText,
  ShieldCheck,
  Table2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { BranchSettings } from "../../../lib/api";
import type { SettingsDraft } from "../../../lib/settings-draft-session";
import { useBranchTab } from "./branch-context";
import { taskFields } from "./branch-model";
import { formatCurrency } from "../../../ui/formatters";

const highlights: Record<string, readonly (keyof BranchSettings)[]> = {
  financial: ["serviceFeePercent", "defaultDiscountLimitPercent"],
  cash: [
    "requireOpenCashRegisterForPayments",
    "blockCashCloseWithPendingBills",
  ],
  stock: ["blockSaleWithoutStock", "lowStockAlertEnabled"],
  orders: ["blockBillRequestWithPendingProduction", "requireCancelReason"],
  production: ["lateOrderThresholdMinutes", "criticalOrderThresholdMinutes"],
  reservations: [
    "defaultReservationDurationMinutes",
    "reservationArrivalToleranceMinutes",
  ],
  tables: ["occupiedTableAlertMinutes", "dirtyTableAlertMinutes"],
  map: ["showTableTimers", "floorMapGridSize"],
  print: ["printKitchenTickets", "printCustomerBill"],
  security: ["enableOperationalAlerts", "sessionTimeoutMinutes"],
};

/** Illustrations only: values are read from the branch; no operational outcome
 * or transaction is inferred from a preference. Drafts remain explicitly named. */
export function BranchScenario({
  compact = false,
  draft = {},
}: {
  compact?: boolean;
  draft?: SettingsDraft;
}) {
  const { t, i18n } = useTranslation();
  const { props, engine, tasks } = useBranchTab();
  if (!engine.data) return null;
  const values = compact ? { ...engine.data, ...draft } : engine.data;
  const dirty = compact && Object.keys(draft).length > 0;
  const fields = tasks.flatMap((task) => taskFields(props.group, task));
  const group = props.group.id;
  const visible = (highlights[group] ?? []).flatMap((key) => {
    const field = fields.find((item) => item.key === key);
    if (!field) return [];
    const value = values[key];
    const option = field.options?.find((item) => item.value === value);
    const label =
      field.type === "toggle"
        ? t(`settings.branches.common.${value === true ? "on" : "off"}`)
        : option
          ? t(option.labelKey)
          : `${typeof value === "number" ? value.toLocaleString(i18n.language) : (value ?? t("settings.branches.common.empty"))}${field.unit ? ` ${field.unit}` : ""}`;
    return [{ key, label, title: t(field.labelKey), on: value === true }];
  });
  const map = group === "map" || group === "tables";
  const ticket = group === "financial" || group === "print";
  return (
    <div
      className={`gbr-scenario gbr-scenario--${group}${compact ? " gbr-scenario--compact" : ""}`}
    >
      <div className="gbr-scenario__caption">
        {ticket ? (
          <ReceiptText size={16} aria-hidden="true" />
        ) : map ? (
          <Table2 size={16} aria-hidden="true" />
        ) : group === "security" ? (
          <ShieldCheck size={16} aria-hidden="true" />
        ) : (
          <Clock3 size={16} aria-hidden="true" />
        )}
        <span>{t(`settings.branches.common.scenario.${group}`)}</span>
      </div>
      {dirty && (
        <p className="skit-pill skit-pill--warn">
          {t("settings.branches.common.previewDraft")}
        </p>
      )}
      {group === "financial" ? (
        <div className="gbr-receipt">
          <header>
            <ReceiptText size={18} />
            <strong>
              {t("settings.branches.common.scenario.exampleBill")}
            </strong>
            <span>01</span>
          </header>
          <div>
            <span>{t("settings.branches.common.scenario.items")}</span>
            <b>{formatCurrency(10000)}</b>
          </div>
          <div>
            <span>
              {t("settings.branches.common.scenario.service", {
                percent: values.serviceFeePercent,
              })}
            </span>
            <b>
              {formatCurrency(
                Math.round(Number(values.serviceFeePercent ?? 0) * 100),
              )}
            </b>
          </div>
          <footer>
            <strong>{t("settings.branches.common.scenario.total")}</strong>
            <strong>
              {formatCurrency(
                10000 + Math.round(Number(values.serviceFeePercent ?? 0) * 100),
              )}
            </strong>
          </footer>
        </div>
      ) : group === "production" || group === "reservations" ? (
        <div className="gbr-time-window">
          <div className="gbr-time-window__clock">
            <Clock3 size={28} />
            <strong>
              {group === "production"
                ? values.lateOrderThresholdMinutes
                : values.defaultReservationDurationMinutes}
              <small> min</small>
            </strong>
          </div>
          <div className="gbr-time-window__track">
            <span />
            <span />
            <span />
          </div>
          <div className="gbr-time-window__labels">
            <span>
              {t(`settings.branches.common.scenario.steps.${group}.0`)}
            </span>
            <span>
              {t(`settings.branches.common.scenario.steps.${group}.1`)}
            </span>
            <span>
              {t(`settings.branches.common.scenario.steps.${group}.2`)}
            </span>
          </div>
        </div>
      ) : group === "stock" ? (
        <div className="gbr-stock-shelf" aria-hidden="true">
          {[3, 2, 1].map((count) => (
            <div key={count}>
              {Array.from({ length: count }, (_, index) => (
                <Package key={index} size={30} />
              ))}
              <span />
            </div>
          ))}
        </div>
      ) : group === "security" ? (
        <div className="gbr-shield">
          <ShieldCheck size={52} />
          <div>
            <strong>
              {t("settings.branches.common.scenario.steps.security.1")}
            </strong>
            <span>{t("settings.branches.security.summary")}</span>
          </div>
        </div>
      ) : group === "print" ? (
        <div className="gbr-print-sample" aria-hidden="true">
          <Printer size={40} />
          <div>
            <span />
            <span />
            <span />
            <span />
          </div>
          <Printer size={28} />
        </div>
      ) : map ? (
        <div className="gbr-scenario__floor" aria-hidden="true">
          {[1, 2, 3, 4, 5, 6].map((number) => (
            <span
              key={number}
              className={
                number === 2
                  ? "is-occupied"
                  : number === 5
                    ? "is-attention"
                    : ""
              }
            >
              <Table2 size={24} />
              <small>{number.toString().padStart(2, "0")}</small>
              {values.showTableTimers && <small>12 min</small>}
            </span>
          ))}
        </div>
      ) : (
        <div
          className={`gbr-scenario__flow${ticket ? " gbr-scenario__flow--ticket" : ""}`}
          aria-hidden="true"
        >
          {[0, 1, 2].map((index) => (
            <div key={index}>
              <span className="gbr-scenario__step">{index + 1}</span>
              <span>
                {t(`settings.branches.common.scenario.steps.${group}.${index}`)}
              </span>
              {index < 2 && <ArrowRight size={14} />}
            </div>
          ))}
        </div>
      )}
      <dl className="gbr-scenario__metrics">
        {visible.map((item) => (
          <div key={item.key}>
            <dt>{item.title}</dt>
            <dd>
              {item.on && <Check size={15} aria-hidden="true" />}
              {item.label}
            </dd>
          </div>
        ))}
      </dl>
      <p className="gbr-scenario__disclaimer">
        {t("settings.branches.common.scenario.disclaimer")}
      </p>
    </div>
  );
}
