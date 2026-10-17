import { useTranslation } from "react-i18next";
import { KitHelp } from "../kit/KitHelp";
import "./settings-sections.css";

/** Field-level help has no dependency on a task context or on API state. */
export function TopicHelp({ topic }: { topic: string }) {
  const { t } = useTranslation();
  const key = `settings.sections.guides.${topic}`;
  return (
    <KitHelp
      title={t(`${key}.title`)}
      what={t(`${key}.what`)}
      where={t(`${key}.where`)}
      how={t(`${key}.how`)}
      impact={t(`${key}.impact`)}
    />
  );
}
