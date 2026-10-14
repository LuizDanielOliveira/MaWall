import type { ReactNode } from "react";
import { useTabList } from "../use-tab-list";

export type TabItem<T extends string> = {
  id: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  tabId?: string;
  controls?: string;
};

/** Tabs / segmented control padronizado. */
export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
  className,
}: {
  tabs: TabItem<T>[];
  active: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  const navigation = useTabList({ items: tabs.map((tab) => tab.id), active, onChange });

  return (
    <div
      className={["ds-tabs", className].filter(Boolean).join(" ")}
      {...navigation.listProps}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          {...navigation.tabProps(tab.id)}
          type="button"
          role="tab"
          id={tab.tabId}
          aria-controls={tab.controls}
          aria-selected={tab.id === active}
          tabIndex={tab.id === active ? 0 : -1}
          className={tab.id === active ? "ds-tab is-active" : "ds-tab"}
        >
          {tab.icon}
          <span>{tab.label}</span>
          {tab.badge != null && <span className="ds-tab-badge">{tab.badge}</span>}
        </button>
      ))}
    </div>
  );
}
