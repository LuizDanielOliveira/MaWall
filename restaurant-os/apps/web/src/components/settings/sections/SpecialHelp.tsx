import { useTranslation } from "react-i18next";
import { KitHelp } from "../kit/KitHelp";
import { useSpecialSettings } from "./section-context";
import { SPECIAL_GUIDES, type SpecialTaskId } from "./section-model";

export function SpecialHelp({
  task,
  detailed = false,
}: {
  task: SpecialTaskId;
  detailed?: boolean;
}) {
  const { t } = useTranslation();
  const { sectionId } = useSpecialSettings();
  const prefix = `settings.sections.${sectionId}.panels.${task}`;
  return (
    <div className="ssec-help">
      <KitHelp
        title={t(`${prefix}.title`)}
        what={t(`${prefix}.help.what`)}
        where={t(`${prefix}.where`)}
        how={t(`${prefix}.help.how`)}
        impact={t(`${prefix}.help.impact`)}
      >
        {detailed && SPECIAL_GUIDES[task]?.length ? (
          <div
            className="ssec-help__topics"
            role="group"
            aria-label={t("settings.sections.common.topics")}
          >
            <p className="ssec-help__topics-title">
              {t("settings.sections.common.topics")}
            </p>
            {SPECIAL_GUIDES[task]?.map((topic) => {
              const key = `settings.sections.guides.${topic}`;
              return (
                <div key={topic} className="ssec-help__topic">
                  <span>{t(`${key}.title`)}</span>
                  <KitHelp
                    title={t(`${key}.title`)}
                    what={t(`${key}.what`)}
                    where={t(`${key}.where`)}
                    how={t(`${key}.how`)}
                    impact={t(`${key}.impact`)}
                  />
                </div>
              );
            })}
          </div>
        ) : null}
      </KitHelp>
    </div>
  );
}
