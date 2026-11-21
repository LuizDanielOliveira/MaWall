/** "agora", "ha 7 min", "ha 2 h", "ha 3 dias" (ou `null` sem data legivel). */
import { useTranslation } from "react-i18next";
import { alertAge } from "../../../lib/owner-alerts-model";
import { pluralSuffix } from "../../../lib/owner-today-model";

export function useAgeLabel() {
  const { t } = useTranslation();
  return (createdAt: string | null | undefined, now: number) => {
    const age = alertAge(createdAt, now);
    if (age.key === "unknown") return null;
    if (age.key === "days") return t(`owner.alerts.age.days${pluralSuffix(age.count)}`, { count: age.count });
    return t(`owner.alerts.age.${age.key}`, { count: age.count });
  };
}
