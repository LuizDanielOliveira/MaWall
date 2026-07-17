import { ArrowRight, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

type ComingSoonPanelProps = {
  title: string;
  description: string;
  items?: string[];
  icon?: ReactNode;
};

export function ComingSoonPanel({
  title,
  description,
  items = [],
  icon,
}: ComingSoonPanelProps) {
  const { t } = useTranslation();
  return (
    <section className="coming-soon-panel">
      <div className="coming-soon-icon">
        {icon ?? <Sparkles size={22} />}
      </div>

      <div>
        <span className="panel-kicker">{t("ui.comingSoon.kicker")}</span>
        <h2>{title}</h2>
        <p>{description}</p>
      </div>

      {items.length > 0 && (
        <div className="coming-soon-list">
          {items.map((item) => (
            <div key={item}>
              <ArrowRight size={15} />
              <span>{item}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}