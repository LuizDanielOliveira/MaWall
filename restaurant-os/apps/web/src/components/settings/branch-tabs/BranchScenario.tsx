import {
  Component,
  Suspense,
  useId,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { SettingsDraft } from "../../../lib/settings-draft-session";
import {
  retryableLazyComponent,
  retryRejectedLazy,
} from "../../../lib/retryable-lazy";
import type { SettingField } from "../settings.config";
import { useBranchTab } from "./branch-context";
import type { BranchReadyExtrasProps } from "./BranchReadyExtras";
import { formatCurrency } from "../../../ui/formatters";
import "./branch-scenarios.css";

/*
 * O PRONTO DO PEDIDO CHEGA POR IMPORT() (15/11/2026). A rota de Configuracoes
 * mora a poucos bytes do teto: as notas, as partes do celular, a cena viva e o
 * texto delas (`settingsReady`) vivem no pedaco de `BranchReadyExtras`. Cada
 * pedaco tem a propria espera (nada) e a propria barreira: se o pedaco nao
 * chegar, a tarefa continua salvando os 3 campos; so o tempo e a cena dizem
 * que faltou, com "Tentar novamente".
 */
const BranchReadyExtras = retryableLazyComponent<BranchReadyExtrasProps>(
  () => import("./BranchReadyExtras"),
);

class ReadyBoundary extends Component<
  { children: ReactNode; loud: boolean; t: TFunction; onRetry?: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  private failure: unknown = null;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.failure = error;
  }

  private retry = () => {
    retryRejectedLazy(this.failure);
    this.failure = null;
    this.setState({ failed: false });
    this.props.onRetry?.();
  };

  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.loud) return null;
    const { t } = this.props;
    return (
      <p className="bex-invalid gbr-ready-fail" role="alert">
        {t("common.loadFailed")}{" "}
        <button type="button" className="gbr-ready-link" onClick={this.retry}>
          {t("common.retry")}
        </button>
      </p>
    );
  }
}

/** Um pedaco do Pronto do pedido, com espera e barreira locais. */
export function ReadyPiece({
  onRetry,
  ...props
}: BranchReadyExtrasProps & { onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <ReadyBoundary
      loud={props.slot === "time" || props.slot === "scene"}
      t={t}
      onRetry={onRetry}
    >
      <Suspense fallback={null}>
        <BranchReadyExtras {...props} />
      </Suspense>
    </ReadyBoundary>
  );
}

type Values = Readonly<Record<string, unknown>>;
type SceneProps = {
  values: Values;
  task: string;
  t: TFunction;
  fields: SettingField[];
};
const key = (name: string) => `settings.branchExamples.${name}`;

/** A blank, missing or invalid draft never quietly becomes a zero amount. */
function readNumber(
  values: Values,
  fields: SettingField[],
  name: string,
): number | null {
  const raw = values[name];
  if (
    (typeof raw !== "string" && typeof raw !== "number") ||
    String(raw).trim() === ""
  )
    return null;
  const number = Number(raw);
  const field = fields.find((item) => item.key === name);
  const fractionAllowed = name === "serviceFeePercent" || name === "defaultDiscountLimitPercent";
  if (
    !Number.isFinite(number) ||
    (!fractionAllowed && !Number.isInteger(number)) ||
    (field?.min !== undefined && number < field.min) ||
    (field?.max !== undefined && number > field.max)
  )
    return null;
  return number;
}

function Invalid({
  names,
  fields,
  t,
}: {
  names: string[];
  fields: SettingField[];
  t: TFunction;
}) {
  return (
    <p className="bex-invalid" role="status">
      {t(key("check"))}{" "}
      {names
        .map((name) =>
          t(fields.find((field) => field.key === name)?.labelKey ?? name),
        )
        .join(" · ")}
    </p>
  );
}

function EffectRule({
  values,
  name,
  on,
  off,
  t,
}: {
  values: Values;
  name: string;
  on: string;
  off: string;
  t: TFunction;
}) {
  const value = values[name];
  return (
    <li
      className="bex-rule"
      data-enabled={typeof value === "boolean" ? String(value) : "unknown"}
    >
      <span className="bex-rule__mark" aria-hidden="true" />
      <span>
        {typeof value === "boolean"
          ? t(key(value ? on : off))
          : t(key("check"))}
      </span>
    </li>
  );
}

function AmountLine({
  label,
  children,
  total = false,
}: {
  label: string;
  children: ReactNode;
  total?: boolean;
}) {
  return (
    <div className={total ? "bex-money bex-money--total" : "bex-money"}>
      <span>{label}</span>
      <strong>{children}</strong>
    </div>
  );
}

function ExampleRange({
  label,
  value,
  max,
  min = 0,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  min?: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="bex-control">
      <label htmlFor={id}>
        <span>{label}</span>
        <output htmlFor={id}>
          {value} {unit}
        </output>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

function FinancialScene({ values, fields, task, t }: SceneProps) {
  const [requested, setRequested] = useState(15);
  const [paid, setPaid] = useState(60);
  const rule = (name: string, on: string, off: string) => (
    <EffectRule
      key={name}
      values={values}
      name={name}
      on={on}
      off={off}
      t={t}
    />
  );
  const base = 10000;
  if (task === "discounts") {
    const limit = readNumber(values, fields, "defaultDiscountLimitPercent");
    if (limit === null)
      return (
        <Invalid
          names={["defaultDiscountLimitPercent"]}
          fields={fields}
          t={t}
        />
      );
    const applies = values.allowDiscounts === true && requested <= limit;
    return (
      <>
        <ExampleRange
          label={t(key("financial.discountExample"))}
          value={requested}
          max={100}
          unit="%"
          onChange={setRequested}
        />
        <div className="bex-ticket">
          <AmountLine label={t(key("financial.items"))}>
            {formatCurrency(base)}
          </AmountLine>
          <AmountLine label={t(key("financial.limit"))}>{limit}%</AmountLine>
          <AmountLine label={t(key("financial.total"))} total>
            {applies
              ? formatCurrency(base - Math.round((base * requested) / 100))
              : "—"}
          </AmountLine>
        </div>
        <ul className="bex-rules">
          {rule(
            "allowDiscounts",
            "financial.discountOn",
            "financial.discountOff",
          )}
          {values.allowDiscounts === true && requested > limit ? (
            <li className="bex-warning">{t(key("financial.aboveLimit"))}</li>
          ) : null}
          {rule(
            "requireDiscountReason",
            "financial.reasonRequired",
            "financial.reasonOptional",
          )}
        </ul>
      </>
    );
  }
  if (task === "courtesy")
    return (
      <>
        <div className="bex-ticket">
          <AmountLine label={t(key("financial.items"))}>
            {formatCurrency(base)}
          </AmountLine>
          <AmountLine label={t(key("financial.courtesyItem"))}>
            {formatCurrency(2000)}
          </AmountLine>
          <AmountLine label={t(key("financial.total"))} total>
            {typeof values.allowCourtesy === "boolean"
              ? formatCurrency(values.allowCourtesy ? 8000 : base)
              : "—"}
          </AmountLine>
        </div>
        <ul className="bex-rules">
          {rule(
            "allowCourtesy",
            "financial.courtesyOn",
            "financial.courtesyOff",
          )}
          {rule(
            "requireCourtesyReason",
            "financial.reasonRequired",
            "financial.reasonOptional",
          )}
        </ul>
      </>
    );
  if (task === "payments")
    return (
      <>
        <ExampleRange
          label={t(key("financial.cashExample"))}
          value={paid}
          max={140}
          unit={t(key("financial.currencyUnits"))}
          onChange={setPaid}
        />
        <div className="bex-ticket">
          <AmountLine label={t(key("financial.due"))}>
            {formatCurrency(base)}
          </AmountLine>
          <AmountLine
            label={t(
              key(paid > 100 ? "financial.change" : "financial.remaining"),
            )}
            total
          >
            {formatCurrency(Math.abs(base - paid * 100))}
          </AmountLine>
        </div>
        <ul className="bex-rules">
          {paid < 100 ? (
            rule(
              "allowPartialPayments",
              "financial.partialOn",
              "financial.partialOff",
            )
          ) : paid > 100 ? (
            rule("allowOverpayment", "financial.overOn", "financial.overOff")
          ) : (
            <li className="bex-rule">{t(key("financial.exact"))}</li>
          )}
        </ul>
      </>
    );
  const percent = readNumber(values, fields, "serviceFeePercent");
  if (percent === null)
    return <Invalid names={["serviceFeePercent"]} fields={fields} t={t} />;
  return (
    <div className="bex-ticket">
      <strong className="bex-ticket__title">{t(key("financial.bill"))}</strong>
      <AmountLine label={t(key("financial.items"))}>
        {formatCurrency(base)}
      </AmountLine>
      <AmountLine label={t(key("financial.service"), { percent })}>
        {formatCurrency(Math.round((base * percent) / 100))}
      </AmountLine>
      <AmountLine label={t(key("financial.total"))} total>
        {formatCurrency(base + Math.round((base * percent) / 100))}
      </AmountLine>
    </div>
  );
}

function CashScene({ values, task, t }: SceneProps) {
  const [pending, setPending] = useState(true);
  const [difference, setDifference] = useState(true);
  const id = useId();
  const rule = (name: string, on: string, off: string) => (
    <EffectRule
      key={name}
      values={values}
      name={name}
      on={on}
      off={off}
      t={t}
    />
  );
  if (task === "closing")
    return (
      <>
        <div className="bex-example-choices">
          <label htmlFor={`${id}-pending`}>
            <input
              id={`${id}-pending`}
              type="checkbox"
              checked={pending}
              onChange={(event) => setPending(event.target.checked)}
            />
            {t(key("register.pending"))}
          </label>
          <label htmlFor={`${id}-difference`}>
            <input
              id={`${id}-difference`}
              type="checkbox"
              checked={difference}
              onChange={(event) => setDifference(event.target.checked)}
            />
            {t(key("register.difference"))}
          </label>
        </div>
        <ul className="bex-rules">
          {pending ? (
            rule(
              "blockCashCloseWithPendingBills",
              "register.pendingBlocks",
              "register.pendingDoesNotBlock",
            )
          ) : (
            <li className="bex-rule">{t(key("register.noPending"))}</li>
          )}
          {difference ? (
            rule(
              "requireCloseNoteOnCashDifference",
              "register.noteRequired",
              "register.noteOptional",
            )
          ) : (
            <li className="bex-rule">{t(key("register.noDifference"))}</li>
          )}
        </ul>
      </>
    );
  return (
    <>
      <div className="bex-state-object">
        <span>
          {t(
            key(
              task === "reopening" ? "register.closedShift" : "register.closedRegister",
            ),
          )}
        </span>
        <strong>
          {t(
            key(
              task === "reopening"
                ? "register.reopenAttempt"
                : "register.paymentAttempt",
            ),
          )}
        </strong>
      </div>
      <ul className="bex-rules">
        {task === "reopening"
          ? rule("allowCashRegisterReopen", "register.reopenOn", "register.reopenOff")
          : rule(
              "requireOpenCashRegisterForPayments",
              "register.openRequired",
              "register.openOptional",
            )}
      </ul>
    </>
  );
}

function StockScene({ values, task, t, fields }: SceneProps) {
  const stages = [
    "ON_ORDER_SENT",
    "ON_ITEM_READY",
    "ON_ITEM_DELIVERED",
    "ON_BILL_CLOSED",
  ];
  if (task === "consumption") {
    if (!stages.includes(String(values.stockConsumptionTiming)))
      return (
        <Invalid names={["stockConsumptionTiming"]} fields={fields} t={t} />
      );
    return (
      <ol className="bex-stages">
        {stages.map((stage) => (
          <li
            key={stage}
            data-current={values.stockConsumptionTiming === stage}
          >
            <span>{t(key(`stock.stages.${stage}`))}</span>
            {values.stockConsumptionTiming === stage ? (
              <strong>{t(key("stock.consumesHere"))}</strong>
            ) : null}
          </li>
        ))}
      </ol>
    );
  }
  return (
    <>
      <div className="bex-state-object">
        <span>{t(key("stock.product"))}</span>
        <strong>
          0 <small>{t(key("stock.units"))}</small>
        </strong>
      </div>
      <ul className="bex-rules">
        {task === "alerts" ? (
          <EffectRule
            values={values}
            name="lowStockAlertEnabled"
            on="stock.alertOn"
            off="stock.alertOff"
            t={t}
          />
        ) : (
          <>
            <EffectRule
              values={values}
              name="allowNegativeStock"
              on="stock.negativeOn"
              off="stock.negativeOff"
              t={t}
            />
            <EffectRule
              values={values}
              name="blockSaleWithoutStock"
              on="stock.saleBlocked"
              off="stock.saleNotBlocked"
              t={t}
            />
            <EffectRule
              values={values}
              name="autoMarkProductUnavailableWithoutStock"
              on="stock.unavailableOn"
              off="stock.unavailableOff"
              t={t}
            />
            {values.allowNegativeStock === true &&
            values.blockSaleWithoutStock === true ? (
              <li className="bex-warning">{t(key("stock.conflict"))}</li>
            ) : null}
          </>
        )}
      </ul>
    </>
  );
}

function OrderScene({ values, task, t }: SceneProps) {
  return (
    <>
      <div className="bex-state-object">
        <span>{t(key("orders.order"))}</span>
        <strong>
          {t(key(task === "cancellation" ? "orders.sent" : "orders.pending"))}
        </strong>
      </div>
      <ul className="bex-rules">
        {task === "cancellation" ? (
          <>
            <EffectRule
              values={values}
              name="allowCancelSentOrderBeforePreparation"
              on="orders.cancelOn"
              off="orders.cancelOff"
              t={t}
            />
            <EffectRule
              values={values}
              name="requireCancelReason"
              on="orders.reasonOn"
              off="orders.reasonOff"
              t={t}
            />
          </>
        ) : (
          <>
            <EffectRule
              values={values}
              name="blockBillRequestWithPendingProduction"
              on="orders.billBlocked"
              off="orders.billNotBlocked"
              t={t}
            />
            <EffectRule
              values={values}
              name="allowNewOrdersAfterBillRequested"
              on="orders.newOn"
              off="orders.newOff"
              t={t}
            />
          </>
        )}
      </ul>
    </>
  );
}

/** Minutos inteiros e nao negativos; o resto e campo a conferir. */
function prepMinutes(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function ProductionScene({ values, task, t, fields }: SceneProps) {
  const [age, setAge] = useState(20);
  if (task === "ready") {
    // O tempo de preparo mora na Loja. Sem ele (API antiga, faixa invertida)
    // a cena pede conferencia aqui mesmo, sem esperar o pedaco preguicoso.
    const min = prepMinutes(values.publicStorePrepMinutesMin);
    const max = prepMinutes(values.publicStorePrepMinutesMax);
    if (min === null || max === null || max < min)
      return (
        <p className="bex-invalid" role="status">
          {t(key("check"))} {t(key("production.prep"))}
        </p>
      );
    return <ReadyPiece slot="scene" values={values} />;
  }
  if (
    task === "flow" &&
    ["allowDirectReadyFromOpen", "showDeliveredTicketsInKds"].some(
      (name) => typeof values[name] !== "boolean",
    )
  ) {
    return (
      <Invalid
        names={["allowDirectReadyFromOpen", "showDeliveredTicketsInKds"]}
        fields={fields}
        t={t}
      />
    );
  }
  if (task === "flow")
    return (
      <>
        <ol className="bex-stages">
          <li data-current="true">{t(key("production.open"))}</li>
          {values.allowDirectReadyFromOpen !== true ? (
            <li>{t(key("production.preparing"))}</li>
          ) : null}
          <li>{t(key("production.ready"))}</li>
        </ol>
        <ul className="bex-rules">
          <EffectRule
            values={values}
            name="allowDirectReadyFromOpen"
            on="production.directOn"
            off="production.directOff"
            t={t}
          />
          <EffectRule
            values={values}
            name="showDeliveredTicketsInKds"
            on="production.deliveredOn"
            off="production.deliveredOff"
            t={t}
          />
        </ul>
      </>
    );
  const late = readNumber(values, fields, "lateOrderThresholdMinutes");
  const critical = readNumber(values, fields, "criticalOrderThresholdMinutes");
  if (late === null || critical === null || critical < late)
    return (
      <Invalid
        names={["lateOrderThresholdMinutes", "criticalOrderThresholdMinutes"]}
        fields={fields}
        t={t}
      />
    );
  const max = Math.max(critical + 15, 30);
  const shown = Math.min(age, max);
  const state =
    shown >= critical ? "critical" : shown >= late ? "late" : "normal";
  return (
    <>
      <ExampleRange
        label={t(key("production.age"))}
        value={shown}
        max={max}
        unit="min"
        onChange={setAge}
      />
      <div
        className="bex-thresholds"
        aria-label={t(key("production.thresholds"))}
      >
        <span style={{ width: `${(late / max) * 100}%` }} />
        <span style={{ width: `${((critical - late) / max) * 100}%` }} />
        <span style={{ width: `${((max - critical) / max) * 100}%` }} />
        <i style={{ left: `${(shown / max) * 100}%` }} />
      </div>
      <div className="bex-scale-labels">
        <span>
          {t(key("production.late"))}
          <b>{late} min</b>
        </span>
        <span>
          {t(key("production.critical"))}
          <b>{critical} min</b>
        </span>
      </div>
      <p className="bex-result" data-tone={state}>
        {t(key(`production.${state}`))}
      </p>
    </>
  );
}

function exampleClock(minutes: number, t: TFunction) {
  const total = 18 * 60 + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}${total >= 1440 ? ` ${t(key("bookings.nextDay"))}` : ""}`;
}

function ReservationScene({ values, task, t, fields }: SceneProps) {
  if (task === "identification")
    return (
      <>
        <div className="bex-state-object">
          <span>{t(key("bookings.example"))}</span>
          <strong>18:00</strong>
        </div>
        <ul className="bex-rules">
          <EffectRule
            values={values}
            name="allowReservationWithoutCustomer"
            on="bookings.customerOptional"
            off="bookings.customerRequired"
            t={t}
          />
          <EffectRule
            values={values}
            name="allowReservationWithoutTable"
            on="bookings.tableOptional"
            off="bookings.tableRequired"
            t={t}
          />
        </ul>
      </>
    );
  if (task === "conflicts")
    return (
      <>
        <div className="bex-overlap">
          <span>18:00 — 19:00</span>
          <span>18:30 — 19:30</span>
          <small>{t(key("bookings.sameTable"))}</small>
        </div>
        <ul className="bex-rules">
          <EffectRule
            values={values}
            name="blockReservationConflict"
            on="bookings.conflictOn"
            off="bookings.conflictOff"
            t={t}
          />
        </ul>
      </>
    );
  const names = [
    "defaultReservationDurationMinutes",
    "reservationArrivalToleranceMinutes",
    "reservationNoShowAfterMinutes",
  ];
  const [duration, tolerance, noShow] = names.map((name) =>
    readNumber(values, fields, name),
  );
  if (
    duration === null ||
    tolerance === null ||
    noShow === null ||
    noShow < tolerance
  )
    return <Invalid names={names} fields={fields} t={t} />;
  return (
    <ol className="bex-stages bex-stages--clock">
      <li>
        <strong>18:00</strong>
        <span>{t(key("bookings.start"))}</span>
      </li>
      {[
        { at: tolerance, label: "late" },
        { at: noShow, label: "noShow" },
        { at: duration, label: "ends" },
      ]
        .sort((a, b) => a.at - b.at)
        .map((event) => (
          <li key={event.label}>
            <strong>{exampleClock(event.at, t)}</strong>
            <span>{t(key(`bookings.${event.label}`))}</span>
          </li>
        ))}
    </ol>
  );
}

function TableScene({ values, task, t, fields }: SceneProps) {
  const [age, setAge] = useState(20);
  if (
    task === "turnover" &&
    ["requireCleanBeforeNewSession", "autoSetTableDirtyAfterSessionClose"].some(
      (name) => typeof values[name] !== "boolean",
    )
  ) {
    return (
      <Invalid
        names={[
          "requireCleanBeforeNewSession",
          "autoSetTableDirtyAfterSessionClose",
        ]}
        fields={fields}
        t={t}
      />
    );
  }
  if (task === "turnover")
    return (
      <>
        <ol className="bex-stages">
          <li>{t(key("tables.closed"))}</li>
          <li data-current={values.autoSetTableDirtyAfterSessionClose === true}>
            {t(
              key(
                values.autoSetTableDirtyAfterSessionClose === true
                  ? "tables.dirty"
                  : "tables.noAutoDirty",
              ),
            )}
          </li>
          <li>{t(key("tables.nextSession"))}</li>
        </ol>
        <ul className="bex-rules">
          <EffectRule
            values={values}
            name="requireCleanBeforeNewSession"
            on="tables.cleanRequired"
            off="tables.cleanOptional"
            t={t}
          />
        </ul>
      </>
    );
  const names = [
    "occupiedTableAlertMinutes",
    "waitingPaymentAlertMinutes",
    "dirtyTableAlertMinutes",
  ];
  const limits = names.map((name) => readNumber(values, fields, name));
  if (limits.some((limit) => limit === null))
    return <Invalid names={names} fields={fields} t={t} />;
  return (
    <>
      <ExampleRange
        label={t(key("tables.age"))}
        value={age}
        max={Math.max(180, ...limits.map((limit) => limit! + 30))}
        unit="min"
        onChange={setAge}
      />
      <dl className="bex-table-states">
        {names.map((name, index) => (
          <div
            key={name}
            data-alert={limits[index]! > 0 && age >= limits[index]!}
          >
            <dt>{t(key(`tables.states.${index}`))}</dt>
            <dd>
              {limits[index] === 0
                ? t(key("tables.disabled"))
                : t(
                    key(
                      age >= limits[index]! ? "tables.reached" : "tables.below",
                    ),
                    { limit: limits[index] },
                  )}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function MapScene({ values, task, t, fields }: SceneProps) {
  const [age, setAge] = useState(20);
  const [position, setPosition] = useState(53);
  const gridId = useId();
  const grid = readNumber(values, fields, "floorMapGridSize");
  if (task === "grid") {
    if (grid === null || typeof values.floorMapSnapToGrid !== "boolean")
      return (
        <Invalid
          names={["floorMapGridSize", "floorMapSnapToGrid"]}
          fields={fields}
          t={t}
        />
      );
    const snapped = values.floorMapSnapToGrid;
    const x = snapped ? Math.round(position / grid) * grid : position;
    return (
      <>
        <ExampleRange
          label={t(key("map.position"))}
          value={position}
          min={0}
          max={100}
          unit="px"
          onChange={setPosition}
        />
        <div className="bex-floor bex-floor--position">
          <svg className="bex-floor-grid" aria-hidden="true">
            <defs>
              <pattern
                id={gridId}
                width={grid}
                height={grid}
                patternUnits="userSpaceOnUse"
              >
                <path
                  d={`M ${grid} 0 L 0 0 0 ${grid}`}
                  fill="none"
                  stroke="currentColor"
                />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${gridId})`} />
          </svg>
          <div
            className="bex-table bex-table--placed"
            style={{ left: `${x}px` }}
          >
            <strong>01</strong>
            <small>{x} px</small>
          </div>
        </div>
        <p className="bex-result">
          {t(key(snapped ? "map.snapped" : "map.free"), { size: grid })}
        </p>
      </>
    );
  }
  const flags = [
    "showTableTimers",
    "showReservationBadgesOnMap",
    "showCustomerNameOnOccupiedTable",
  ];
  if (flags.some((flag) => typeof values[flag] !== "boolean"))
    return <Invalid names={flags} fields={fields} t={t} />;
  return (
    <>
      <div className="bex-floor">
        <div className="bex-table" data-state="occupied">
          <strong>01</strong>
          {values.showCustomerNameOnOccupiedTable === true ? (
            <span>{t(key("map.sampleName"))}</span>
          ) : null}
          {values.showTableTimers === true ? <small>{age} min</small> : null}
        </div>
        <div className="bex-table">
          <strong>02</strong>
          {values.showReservationBadgesOnMap === true ? (
            <span className="bex-reservation">18:00</span>
          ) : null}
        </div>
      </div>
      {values.showTableTimers === true ? (
        <ExampleRange
          label={t(key("map.elapsed"))}
          value={age}
          max={90}
          unit="min"
          onChange={setAge}
        />
      ) : (
        <p className="bex-result">{t(key("map.noTimers"))}</p>
      )}
    </>
  );
}

/**
 * As vias da impressao automatica em papel: uma folha por via, as comandas
 * primeiro e as vias do entregador depois, na ordem em que saem da termica.
 */
function CopiesScene({ values, t, fields }: SceneProps) {
  const tickets = readNumber(values, fields, "autoPrintTicketCopies");
  const couriers = readNumber(values, fields, "autoPrintCourierCopies");
  if (tickets === null || couriers === null)
    return (
      <Invalid
        names={["autoPrintTicketCopies", "autoPrintCourierCopies"]}
        fields={fields}
        t={t}
      />
    );
  const papers = [
    ...Array.from({ length: tickets }, (_, index) => ({
      id: `ticket-${index}`,
      title: t(key("print.kitchen")),
      count: `${index + 1}/${tickets}`,
      courier: false,
    })),
    ...Array.from({ length: couriers }, (_, index) => ({
      id: `courier-${index}`,
      title: t(key("print.courier")),
      count: `${index + 1}/${couriers}`,
      courier: true,
    })),
  ];
  return (
    <>
      <ol className="bex-copies" aria-hidden="true">
        {papers.map((paper, index) => (
          <li
            key={paper.id}
            className="bex-ticket bex-copies__paper"
            data-courier={paper.courier}
            style={{ "--bex-copy": index } as CSSProperties}
          >
            <strong className="bex-ticket__title">{paper.title}</strong>
            <span className="bex-ticket__mono">{paper.count}</span>
            <span className="bex-ticket__tear" />
          </li>
        ))}
      </ol>
      <p className="bex-result">
        {t(key(couriers === 0 ? "print.copiesNoCourier" : "print.copies"), {
          tickets,
          couriers,
        })}
      </p>
      <p className="bex-note">{t(key("print.noDeviceClaim"))}</p>
    </>
  );
}

function PrintScene({ values, task, t, fields }: SceneProps) {
  if (task === "copies")
    return <CopiesScene values={values} task={task} t={t} fields={fields} />;
  const destination =
    task === "bar" ? "bar" : task === "bill" ? "bill" : "kitchen";
  const enabledKey =
    destination === "bar"
      ? "printBarTickets"
      : destination === "bill"
        ? "printCustomerBill"
        : "printKitchenTickets";
  const automaticKey =
    destination === "bar"
      ? "autoPrintBarOnOrderSent"
      : "autoPrintKitchenOnOrderSent";
  return (
    <>
      <div className="bex-ticket" data-muted={values[enabledKey] !== true}>
        <strong className="bex-ticket__title">
          {t(key(`print.${destination}`))}
        </strong>
        <span className="bex-ticket__mono">01 · {t(key("print.table"))}</span>
        <AmountLine
          label={t(key(destination === "bar" ? "print.drink" : "print.item"))}
        >
          1×
        </AmountLine>
        <span className="bex-ticket__tear" />
      </div>
      <ul className="bex-rules">
        <EffectRule
          values={values}
          name={enabledKey}
          on="print.enabled"
          off="print.disabled"
          t={t}
        />
        {destination !== "bill" && values[enabledKey] === true ? (
          <EffectRule
            values={values}
            name={automaticKey}
            on="print.automatic"
            off="print.manual"
            t={t}
          />
        ) : null}
      </ul>
      <p className="bex-note">{t(key("print.noDeviceClaim"))}</p>
    </>
  );
}

function SecurityScene({ values, task, t, fields }: SceneProps) {
  const [idle, setIdle] = useState(10);
  if (task === "access") {
    const timeout = readNumber(values, fields, "sessionTimeoutMinutes");
    if (timeout === null)
      return (
        <Invalid names={["sessionTimeoutMinutes"]} fields={fields} t={t} />
      );
    const max = Math.max(60, timeout + 5);
    const shown = Math.min(idle, max);
    return (
      <>
        <ExampleRange
          label={t(key("security.idle"))}
          value={shown}
          max={max}
          unit="min"
          onChange={setIdle}
        />
        <div className="bex-state-object">
          <span>{t(key("security.session"))}</span>
          <strong>
            {timeout === 0
              ? t(key("security.noTimeout"))
              : shown >= timeout
                ? t(key("security.expired"))
                : t(key("security.remaining"), { minutes: timeout - shown })}
          </strong>
        </div>
        <ul className="bex-rules">
          <EffectRule
            values={values}
            name="requireStrongPassword"
            on="security.strongOn"
            off="security.strongOff"
            t={t}
          />
        </ul>
      </>
    );
  }
  return (
    <>
      <div
        className="bex-notification"
        data-muted={values.enableOperationalAlerts !== true}
      >
        <span>{t(key("security.central"))}</span>
        <strong>{t(key("security.sampleAlert"))}</strong>
      </div>
      <ul className="bex-rules">
        <EffectRule
          values={values}
          name="enableOperationalAlerts"
          on="security.alertsOn"
          off="security.alertsOff"
          t={t}
        />
        <EffectRule
          values={values}
          name="enableSoundAlerts"
          on="security.soundOn"
          off="security.soundOff"
          t={t}
        />
        <EffectRule
          values={values}
          name="enableBrowserNotifications"
          on="security.browserOn"
          off="security.browserOff"
          t={t}
        />
      </ul>
      <p className="bex-note">{t(key("security.permission"))}</p>
    </>
  );
}

const scenes: Record<string, (props: SceneProps) => ReactNode> = {
  financial: FinancialScene,
  cash: CashScene,
  stock: StockScene,
  orders: OrderScene,
  production: ProductionScene,
  reservations: ReservationScene,
  tables: TableScene,
  map: MapScene,
  print: PrintScene,
  security: SecurityScene,
};

/** Local examples only: no session patches, API calls or operational actions. */
export function BranchScenario({
  compact = false,
  draft = {},
  task,
}: {
  compact?: boolean;
  draft?: SettingsDraft;
  task?: string;
}) {
  const { t } = useTranslation();
  const { props, engine, tasks } = useBranchTab();
  if (!engine.data) return null;
  const values: Values = compact
    ? { ...engine.data, ...draft }
    : { ...engine.data };
  const selectedTask = task ?? tasks[0]?.id ?? "";
  const Scene = scenes[props.group.id];
  if (!Scene) return null;
  return (
    <section
      className={`gbr-scenario gbr-scenario--${props.group.id} bex-scene${compact ? " gbr-scenario--compact bex-scene--compact" : ""}`}
      data-example-task={selectedTask}
    >
      <header className="bex-heading">
        <strong>{t(key(`titles.${props.group.id}`))}</strong>
        <span className="bex-badge">{t(key("example"))}</span>
      </header>
      {compact && Object.keys(draft).length > 0 ? (
        <p className="skit-pill skit-pill--warn">
          {t("settings.branches.common.previewDraft")}
        </p>
      ) : null}
      <Scene
        key={`${props.group.id}:${selectedTask}`}
        values={values}
        task={selectedTask}
        fields={props.group.rows}
        t={t}
      />
      <p className="bex-disclaimer">{t(key("disclaimer"))}</p>
    </section>
  );
}
