import {
  AlertTriangle,
  BellRing,
  ChefHat,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  Sparkles,
  SprayCan,
  TriangleAlert,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/auth-context";
import { getActiveFormatting } from "../../ui/formatters";
import {
  isWaiterOnly,
  prioritiesFromTables,
  useWaiterClock,
  useWaiterTables,
  type WaiterPriority,
  type WaiterPriorityCategory,
} from "../waiter-data";

type PriorityFilter = "all" | WaiterPriorityCategory;

const CATEGORY_FILTERS: Array<{
  id: PriorityFilter;
  labelKey: string;
  icon: ReactNode;
}> = [
  {
    id: "all",
    labelKey: "waiter.orders.categories.all",
    icon: <Sparkles size={15} />,
  },
  {
    id: "ready",
    labelKey: "waiter.orders.categories.ready",
    icon: <CheckCircle2 size={15} />,
  },
  {
    id: "call",
    labelKey: "waiter.orders.categories.calls",
    icon: <BellRing size={15} />,
  },
  {
    id: "payment",
    labelKey: "waiter.orders.categories.bills",
    icon: <CircleDollarSign size={15} />,
  },
  {
    id: "cleaning",
    labelKey: "waiter.orders.categories.cleaning",
    icon: <SprayCan size={15} />,
  },
  {
    id: "production",
    labelKey: "waiter.orders.categories.production",
    icon: <ChefHat size={15} />,
  },
  {
    id: "incident",
    labelKey: "waiter.orders.categories.incidents",
    icon: <TriangleAlert size={15} />,
  },
];

export function WaiterOrders() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  useWaiterClock();
  const { data: tables, isLoading, isError } = useWaiterTables();
  const [filter, setFilter] = useState<PriorityFilter>("all");
  const ownOnly = isWaiterOnly(user);

  const priorities = useMemo(
    () =>
      prioritiesFromTables(
        tables ?? [],
        user?.id,
        ownOnly,
        user?.permissions,
      ).sort(
        (a, b) =>
          b.severity - a.severity ||
          b.waitMinutes - a.waitMinutes ||
          a.tableCode.localeCompare(b.tableCode, getActiveFormatting().locale, {
            numeric: true,
          }),
      ),
    [tables, user?.id, user?.permissions, ownOnly],
  );

  const visible = useMemo(
    () =>
      filter === "all"
        ? priorities
        : priorities.filter((priority) => priority.category === filter),
    [filter, priorities],
  );

  const counts = useMemo(
    () =>
      priorities.reduce(
        (result, priority) => {
          result[priority.category] += 1;
          return result;
        },
        {
          ready: 0,
          call: 0,
          payment: 0,
          cleaning: 0,
          production: 0,
          incident: 0,
        } satisfies Record<WaiterPriorityCategory, number>,
      ),
    [priorities],
  );

  return (
    <div className="wt-page wt-priorities-page">
      <header className="wt-priorities-header">
        <div>
          <span className="wt-kicker">{t("waiter.orders.kicker")}</span>
          <h1>{t("waiter.orders.title")}</h1>
          <p>
            {priorities.length > 0
              ? t("waiter.orders.queueCount", {
                  count: priorities.length,
                })
              : t("waiter.orders.calmBody")}
          </p>
        </div>
        {priorities.length > 0 && (
          <span
            className="wt-priorities-count"
            aria-label={t("waiter.orders.queueCountAria", {
              count: priorities.length,
            })}
          >
            {priorities.length}
          </span>
        )}
      </header>

      <div
        className="wt-chips wt-priority-categories"
        aria-label={t("waiter.orders.categoryAria")}
      >
        {CATEGORY_FILTERS.map((category) => {
          const count =
            category.id === "all" ? priorities.length : counts[category.id];
          return (
            <button
              key={category.id}
              type="button"
              className={`wt-chip ${filter === category.id ? "is-active" : ""}`}
              aria-pressed={filter === category.id}
              onClick={() => setFilter(category.id)}
            >
              {category.icon}
              {t(category.labelKey)}
              {count > 0 && <b>{count}</b>}
            </button>
          );
        })}
      </div>

      {isLoading && (
        <div className="wt-empty">{t("waiter.orders.loading")}</div>
      )}
      {isError && (
        <div className="wt-empty" role="alert">
          {t("waiter.orders.loadError")}
        </div>
      )}

      {!isLoading && !isError && priorities.length === 0 && (
        <section className="wt-calm-state" aria-labelledby="wt-calm-title">
          <CheckCircle2 size={26} />
          <strong id="wt-calm-title">{t("waiter.orders.calmTitle")}</strong>
          <span>{t("waiter.orders.calmDetailedBody")}</span>
          <button
            type="button"
            className="wt-btn wt-btn-secondary"
            onClick={() => navigate("/tables")}
          >
            {t("waiter.orders.viewMyTables")}
          </button>
        </section>
      )}

      {!isLoading &&
        !isError &&
        priorities.length > 0 &&
        visible.length === 0 && (
          <div className="wt-empty wt-filter-empty">
            <span>{t("waiter.orders.emptyCategory")}</span>
            <button type="button" onClick={() => setFilter("all")}>
              {t("waiter.orders.showAll")}
            </button>
          </div>
        )}

      <section
        className="wt-priority-queue"
        aria-label={t("waiter.orders.queueAria")}
      >
        {visible.map((priority, index) => (
          <PriorityRow
            key={`${priority.kind}-${priority.tableId}`}
            priority={priority}
            position={index + 1}
            onOpen={() =>
              navigate(priority.action.href || `/tables/${priority.tableId}`)
            }
          />
        ))}
      </section>
    </div>
  );
}

function PriorityRow({
  priority,
  position,
  onOpen,
}: {
  priority: WaiterPriority;
  position: number;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const category = CATEGORY_FILTERS.find(
    (candidate) => candidate.id === priority.category,
  );
  const urgent = priority.severity === 3;

  return (
    <article
      className={`wt-priority-row is-${priority.category} is-severity-${priority.severity}`}
    >
      <span className="wt-priority-position" aria-hidden="true">
        {position}
      </span>
      <div className="wt-priority-copy">
        <span className="wt-priority-meta">
          {urgent
            ? t("waiter.priorities.urgent")
            : t(category?.labelKey ?? "waiter.orders.title")}
          {priority.waitMinutes > 0 &&
            ` · ${t("waiter.common.waitMinutes", {
              count: priority.waitMinutes,
            })}`}
        </span>
        <strong>{priority.title}</strong>
        <p>{priority.detail}</p>
        {priority.evidence.length > 0 && (
          <details className="wt-priority-evidence">
            <summary>
              <Sparkles size={14} />
              {t("waiter.orders.viewEvidence")}
              <span>
                {t("waiter.common.confidence", {
                  value: Math.round(priority.confidence * 100),
                })}
              </span>
            </summary>
            <ul>
              {priority.evidence.map((evidence) => (
                <li key={evidence}>{evidence}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <button
        type="button"
        className="wt-priority-action"
        disabled={!priority.action.allowed}
        onClick={onOpen}
      >
        {priority.action.label}
      </button>
      {urgent && (
        <AlertTriangle
          className="wt-priority-alert"
          size={17}
          aria-label={t("waiter.priorities.urgent")}
        />
      )}
      {!urgent && (
        <Clock3 className="wt-priority-clock" size={17} aria-hidden="true" />
      )}
    </article>
  );
}
