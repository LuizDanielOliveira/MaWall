import {
  useCallback,
  useMemo,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import { LayoutGrid, Printer } from "lucide-react";
import type { BranchSettings } from "../../../lib/api";
import type { RemoteDataState } from "../../../lib/remote-data-state";
import type { SettingsEditSession } from "../../../lib/settings-draft-session";
import type { SettingGroup } from "../settings.config";
import { useBranchSettingsEngine } from "../kit/branch-settings-engine";
import { KitShell } from "../kit/KitShell";
import type { KitSaveState, KitTabDef } from "../kit/kit-types";
import { BranchContext } from "./branch-context";
import {
  BranchBoard,
  BranchDevicesBoard,
  BranchPreview,
  BranchSummary,
} from "./BranchBoards";
import { BranchDevicesPanel, BranchTaskPanel } from "./BranchTaskPanel";
import { tasksFor, taskDraft, type BranchGroupId } from "./branch-model";
import { branchTaskIcon } from "./branch-icons";
import "./branch-tabs.css";

export type BranchSettingsTabProps = {
  token: string;
  group: SettingGroup;
  canView: boolean;
  canManage: boolean;
  session: SettingsEditSession | null;
  onSessionChange: Dispatch<SetStateAction<SettingsEditSession | null>>;
  sessionScope?: string | null;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
  settingsNav?: ReactNode;
  draftElsewhere?: boolean;
  /** Permissao e pareamento locais continuam no componente original. */
  printerRoutes?: ReactNode;
  /**
   * Abre a aba da Loja (o "Mudar na Loja" do Pronto do pedido). So existe
   * para quem tem `branch.manage`: sem ela, o tempo de preparo fica so lido.
   */
  onOpenStorefront?: () => void;
};

export default function BranchSettingsTab(props: BranchSettingsTabProps) {
  const { t } = useTranslation();
  const { group } = props;
  const tasks = tasksFor(group);
  const prefix = `settings.branches.${group.id}`;
  const fieldOf = useCallback(
    (key: keyof BranchSettings) =>
      group.rows.find((field) => field.key === key),
    [group],
  );
  const engine = useBranchSettingsEngine({
    token: props.token,
    canView: props.canView,
    canManage: props.canManage,
    onSessionChange: props.onSessionChange,
    onRemoteStateChange: props.onRemoteStateChange,
    sessionScope: props.sessionScope,
    tab: group.id,
    fieldOf,
    surface: `settings-${group.id}`,
  });
  const hasDevices = group.id === "print" && Boolean(props.printerRoutes);
  const def: KitTabDef = useMemo(
    () => ({
      id: group.id,
      i18n: prefix,
      areas: [
        { id: "inicio", icon: LayoutGrid, tone: "brand" },
        ...(hasDevices ? [{ id: "devices", icon: Printer, tone: "cat2" }] : []),
      ],
      panels: Object.fromEntries([
        ...tasks.map(
          (task) =>
            [
              task.id,
              {
                id: task.id,
                area: "inicio",
                icon: branchTaskIcon(group.id as BranchGroupId, task.id),
                tabs: [],
                save: "draft",
              },
            ] as const,
        ),
        ...(hasDevices
          ? [
              [
                "devices",
                {
                  id: "devices",
                  area: "devices",
                  icon: Printer,
                  tabs: [],
                  save: "list",
                },
              ] as const,
            ]
          : []),
      ]),
      boards: {
        inicio: BranchBoard,
        ...(hasDevices ? { devices: BranchDevicesBoard } : {}),
      },
      panelComponents: Object.fromEntries([
        ...tasks.map((task) => [task.id, BranchTaskPanel] as const),
        ...(hasDevices ? [["devices", BranchDevicesPanel] as const] : []),
      ]),
    }),
    [group, prefix, tasks, hasDevices],
  );
  const dirty = tasks.some(
    (task) => Object.keys(taskDraft(props.session, task)).length > 0,
  );
  const saveState: KitSaveState = engine.saving
    ? "saving"
    : engine.failure
      ? "error"
      : dirty
        ? "draft"
        : !props.canManage
          ? "readonly"
          : engine.lastSavedAt
            ? "saved"
            : "idle";
  const remote = useMemo(
    () => ({
      ...engine.remote,
      areas: ["inicio"],
      panels: tasks.map((task) => task.id),
    }),
    [engine.remote, tasks],
  );
  const context = useMemo(
    () => ({ props, engine, tasks, prefix }),
    [props, engine, tasks, prefix],
  );
  return (
    <BranchContext.Provider value={context}>
      <KitShell
        layout="page"
        pageOverview
        def={def}
        sessionScope={props.sessionScope}
        settingsNav={props.settingsNav}
        crumbNote={
          props.draftElsewhere ? t("settings.kit.crumb.draftNote") : null
        }
        remote={remote}
        summary={<BranchSummary />}
        mobileHero={<BranchSummary />}
        saveState={saveState}
        savedAt={engine.lastSavedAt}
        failure={engine.failure}
        preview={<BranchPreview />}
        previewKind="current"
        previewDraftForPanel={(panel) => {
          const task = tasks.find((item) => item.id === panel);
          return task ? Object.keys(taskDraft(props.session, task)).length > 0 : false;
        }}
        panelValue={(panel) =>
          panel === "devices"
            ? t("settings.branches.common.deviceValue")
            : t("settings.branches.common.fieldCount", {
                count:
                  tasks.find((task) => task.id === panel)?.fields.length ?? 0,
              })
        }
      />
    </BranchContext.Provider>
  );
}
