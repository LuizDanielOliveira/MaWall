import { ArrowLeft, ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../ui/formatters";

export function CursorPager({
  hasPrevious,
  hasMore,
  loading,
  asOf,
  onPrevious,
  onNext,
}: {
  hasPrevious: boolean;
  hasMore: boolean;
  loading: boolean;
  asOf: string | null;
  onPrevious: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();

  return (
    <footer className="integration-cursor-pager">
      <span>
        {asOf
          ? t("integrations.center.hub.asOf", {
              value: formatDateTime(asOf),
            })
          : t("integrations.center.hub.asOfUnavailable")}
      </span>
      <div>
        <button
          type="button"
          className="cust-ghost"
          disabled={!hasPrevious || loading}
          onClick={onPrevious}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          {t("integrations.center.reviews.previous")}
        </button>
        <button
          type="button"
          className="cust-ghost"
          disabled={!hasMore || loading}
          onClick={onNext}
        >
          {t("integrations.center.reviews.next")}
          <ArrowRight size={13} aria-hidden="true" />
        </button>
      </div>
    </footer>
  );
}
