import { Suspense, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight, Compass, MapPin } from "lucide-react";
import { KitBoard, KitCard } from "../kit/KitCard";
import { useKitShell } from "../kit/kit-context";
import { SPECIAL_TASKS } from "./section-model";
import { specialInitialTask, useSpecialSettings } from "./section-context";
import { SpecialHelp } from "./SpecialHelp";
import { retryableLazyComponent } from "../../../lib/retryable-lazy";
import { SafeErrorBoundary } from "../../errors/SafeErrorBoundary";

const FiscalOverview = retryableLazyComponent(() =>
  import("./SpecialLiveStatus").then((module) => ({
    default: module.FiscalOverview,
  })),
);
const AccountOverview = retryableLazyComponent(() =>
  import("./SpecialLiveStatus").then((module) => ({
    default: module.AccountOverview,
  })),
);

function TaskLiveStatus({ task }: { task: string }) {
  const { t } = useTranslation();
  if (task !== "invoices" && task !== "account") return null;
  return (
    <SafeErrorBoundary surface={`settings-overview-${task}`} resetKey={task}>
      <Suspense
        fallback={
          <p role="status">{t("settings.sections.common.live.loading")}</p>
        }
      >
        {task === "invoices" ? <FiscalOverview /> : <AccountOverview />}
      </Suspense>
    </SafeErrorBoundary>
  );
}

function useCallbackTask() {
  const { sectionId } = useSpecialSettings();
  const shell = useKitShell();
  const openedCallback = useRef(false);
  useEffect(() => {
    if (openedCallback.current) return;
    const task = specialInitialTask(sectionId, window.location.search);
    if (!task) return;
    openedCallback.current = true;
    shell.openPanel(task);
  }, [sectionId, shell]);
}

export function SpecialSummary() {
  const { t } = useTranslation();
  const { sectionId } = useSpecialSettings();
  useCallbackTask();
  return (
    <div className="ssec-summary">
      <Compass size={20} aria-hidden="true" />
      <strong>{t(`settings.sections.${sectionId}.summary`)}</strong>
      <span>{t(`settings.sections.${sectionId}.scope`)}</span>
    </div>
  );
}

export function SpecialBoard() {
  const { t } = useTranslation();
  const { sectionId } = useSpecialSettings();
  const tasks = SPECIAL_TASKS[sectionId];
  return (
    <KitBoard
      area="inicio"
      className={`ssec-board ssec-board--${tasks.length}`}
    >
      <section className="ssec-intro">
        <div className="ssec-intro__mark" aria-hidden="true">
          <Compass size={24} />
        </div>
        <div>
          <p className="ssec-eyebrow">{t("settings.sections.common.start")}</p>
          <h3>{t(`settings.sections.${sectionId}.lead`)}</h3>
          <p>{t(`settings.sections.${sectionId}.description`)}</p>
        </div>
      </section>
      {tasks.map((task, index) => {
        const prefix = `settings.sections.${sectionId}.panels.${task.id}`;
        return (
          <KitCard
            key={task.id}
            panel={task.id}
            sub={t(`${prefix}.question`)}
            go={t("settings.sections.common.open")}
          >
            <TaskLiveStatus task={task.id} />
            <div className="ssec-task__hint">
              {tasks.length > 1 && (
                <span className="ssec-task__number" aria-hidden="true">
                  {index + 1}
                </span>
              )}
              <p>{t(`${prefix}.brief`)}</p>
            </div>
            <div className="ssec-task__scope">
              <MapPin size={14} aria-hidden="true" />
              {t(`${prefix}.where`)}
            </div>
            <SpecialHelp task={task.id} />
          </KitCard>
        );
      })}
    </KitBoard>
  );
}

/** Mobile uses the same task registry as desktop; help is also available in
 * the drawer, where the complete instructions can scroll comfortably. */
export function SpecialMobileHero() {
  const { t } = useTranslation();
  const { sectionId } = useSpecialSettings();
  useCallbackTask();
  return (
    <div className="ssec-mobile-hero">
      <Compass size={22} aria-hidden="true" />
      <div>
        <strong>{t(`settings.sections.${sectionId}.lead`)}</strong>
        <p>{t(`settings.sections.${sectionId}.description`)}</p>
        {sectionId === "fiscal" && <TaskLiveStatus task="invoices" />}
        {sectionId === "payment-account" && <TaskLiveStatus task="account" />}
      </div>
      <ArrowRight size={18} aria-hidden="true" />
    </div>
  );
}
