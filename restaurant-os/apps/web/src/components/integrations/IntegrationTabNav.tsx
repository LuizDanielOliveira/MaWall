import { useTranslation } from "react-i18next";
import type { IntegrationTab } from "./integration-hub-manifest";
import { IntegrationAreaIcon } from "./IntegrationWorkspaceGuide";

export function IntegrationTabNav({
  activeTab,
  tabs,
  hrefFor,
  onSelect,
}: {
  activeTab: IntegrationTab;
  tabs: readonly IntegrationTab[];
  hrefFor: (tab: IntegrationTab) => string;
  onSelect: (tab: IntegrationTab) => void;
}) {
  const { t } = useTranslation();

  return (
    <nav
      className="integration-tab-nav"
      aria-label={t("integrations.center.hub.tabNavAria")}
    >
      {tabs.map((tab) => {
        return (
          <a
            key={tab}
            href={hrefFor(tab)}
            data-integration-tab={tab}
            className={tab === activeTab ? "is-active" : ""}
            aria-current={tab === activeTab ? "page" : undefined}
            onClick={(event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey
              ) {
                return;
              }
              event.preventDefault();
              onSelect(tab);
            }}
          >
            <IntegrationAreaIcon tab={tab} />
            {t(`integrations.center.hub.tabs.${tab}`)}
          </a>
        );
      })}
    </nav>
  );
}
