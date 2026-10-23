import {
  Activity,
  ArrowUpRight,
  BookOpen,
  CircleHelp,
  MessageSquare,
  Settings2,
  ShoppingBag,
  Store,
  Wallet,
} from "lucide-react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { IntegrationTab } from "./integration-hub-manifest";

const integrationAreaIcons = {
  overview: CircleHelp,
  orders: ShoppingBag,
  store: Store,
  catalog: BookOpen,
  reviews: MessageSquare,
  finance: Wallet,
  activity: Activity,
  health: Activity,
  settings: Settings2,
} as const;

export function IntegrationAreaIcon({
  tab,
  size = 16,
}: {
  tab: IntegrationTab;
  size?: number;
}) {
  const Icon = integrationAreaIcons[tab];
  return <Icon size={size} aria-hidden="true" />;
}

/** Local navigation preserves the proven legacy surface and its mounted state. */
function focusArea(event: MouseEvent<HTMLAnchorElement>, tab: IntegrationTab) {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const target = event.currentTarget.ownerDocument.getElementById(
    `integration-area-${tab}`,
  );
  if (!target) return;
  event.preventDefault();
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start", behavior: "auto" });
}

export function IntegrationWorkspaceGuide({
  tabs,
  onSelect,
  hrefFor,
}: {
  tabs: readonly IntegrationTab[];
  onSelect?: (tab: IntegrationTab) => void;
  hrefFor?: (tab: IntegrationTab) => string;
}) {
  const { t } = useTranslation();
  const tasks = (["store", "catalog", "reviews"] as const).filter((tab) =>
    tabs.includes(tab),
  );
  if (!tasks.length) return null;
  return (
    <section
      className="integration-workspace-guide"
      aria-labelledby="integration-workspace-guide-title"
    >
      <div className="integration-workspace-guide-heading">
        <h3 id="integration-workspace-guide-title">
          {t("integrations.center.workspace.title")}
        </h3>
        <p>{t("integrations.center.workspace.hint")}</p>
      </div>
      <div className="integration-task-grid">
        {tasks.map((tab) => {
          const Icon = integrationAreaIcons[tab];
          return (
            <a
              key={tab}
              href={hrefFor?.(tab) ?? `#integration-area-${tab}`}
              onClick={(event) => {
                if (onSelect) {
                  if (
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return;
                  event.preventDefault();
                  onSelect(tab);
                } else focusArea(event, tab);
              }}
            >
              <span className="integration-task-icon">
                <Icon size={21} aria-hidden="true" />
              </span>
              <span className="integration-task-copy">
                <strong>
                  {t(`integrations.center.workspace.tasks.${tab}.title`)}
                </strong>
                <span>
                  {t(`integrations.center.workspace.tasks.${tab}.body`)}
                </span>
              </span>
              <ArrowUpRight size={18} aria-hidden="true" />
            </a>
          );
        })}
      </div>
    </section>
  );
}

export function IntegrationLegacyNav({
  tabs,
}: {
  tabs: readonly IntegrationTab[];
}) {
  const { t } = useTranslation();
  return (
    <nav
      className="integration-area-nav"
      aria-label={t("integrations.center.workspace.navAria")}
    >
      {tabs
        .filter((tab) => tab !== "overview" && tab !== "orders")
        .map((tab) => {
          const Icon = integrationAreaIcons[tab];
          return (
            <a
              key={tab}
              href={`#integration-area-${tab}`}
              onClick={(event) => focusArea(event, tab)}
            >
              <Icon size={16} aria-hidden="true" />
              {t(`integrations.center.hub.tabs.${tab}`)}
            </a>
          );
        })}
    </nav>
  );
}

export function IntegrationAreaHeading({ tab }: { tab: IntegrationTab }) {
  const { t } = useTranslation();
  const Icon = integrationAreaIcons[tab];
  return (
    <div
      className="integration-area-heading"
      id={`integration-area-${tab}`}
      tabIndex={-1}
    >
      <span className="integration-area-icon">
        <Icon size={22} aria-hidden="true" />
      </span>
      <div>
        <h3>{t(`integrations.center.hub.tabs.${tab}`)}</h3>
        <p>{t(`integrations.center.workspace.areas.${tab}`)}</p>
      </div>
    </div>
  );
}
