import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { LayoutGrid } from "lucide-react";
import { KitShell } from "../kit/KitShell";
import type { KitTabDef } from "../kit/kit-types";
import {
  SpecialSettingsContext,
  type SpecialSettingsTabProps,
} from "./section-context";
import { SPECIAL_SECTION_TITLE_KEYS, SPECIAL_TASKS } from "./section-model";
import {
  SpecialBoard,
  SpecialMobileHero,
  SpecialSummary,
} from "./SpecialBoards";
import { SPECIAL_TASK_COMPONENTS } from "./special-task-components";
import "./settings-sections.css";

export type { SpecialSettingsSection as SpecialSettingsSectionId } from "./section-context";

/** This shell organizes existing tasks. Authority, reads, confirmations and
 * writes remain in their original panels. The shell never claims they saved. */
export default function SpecialSettingsTab(props: SpecialSettingsTabProps) {
  const { t } = useTranslation();
  const { sectionId } = props;
  const def = useMemo<KitTabDef>(() => {
    const tasks = SPECIAL_TASKS[sectionId];
    return {
      id: sectionId,
      i18n: `settings.sections.${sectionId}`,
      titleKey: SPECIAL_SECTION_TITLE_KEYS[sectionId],
      moduleHeading: true,
      areas: [{ id: "inicio", icon: LayoutGrid, tone: "brand" }],
      panels: Object.fromEntries(
        tasks.map((task) => [
          task.id,
          {
            id: task.id,
            area: "inicio",
            icon: task.icon,
            tabs: [],
            save: "list" as const,
          },
        ]),
      ),
      boards: { inicio: SpecialBoard },
      panelComponents: Object.fromEntries(
        tasks.map((task) => [task.id, SPECIAL_TASK_COMPONENTS[task.id]]),
      ),
    };
  }, [sectionId]);
  return (
    <SpecialSettingsContext.Provider value={props}>
      <div className="ssec-tab" data-special-settings={sectionId}>
        <KitShell
          layout="page"
          key={`${sectionId}:${props.sessionScope ?? ""}`}
          def={def}
          sessionScope={props.sessionScope}
          settingsNav={props.settingsNav}
          crumbNote={
            props.draftElsewhere ? t("settings.kit.crumb.draftNote") : null
          }
          summary={<SpecialSummary />}
          mobileHero={<SpecialMobileHero />}
          panelValue={(panel) =>
            t(`settings.sections.${sectionId}.panels.${panel}.brief`)
          }
        />
      </div>
    </SpecialSettingsContext.Provider>
  );
}
