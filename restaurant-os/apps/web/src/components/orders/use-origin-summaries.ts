import { useQuery } from "@tanstack/react-query";
import { api, type OrderOrigin, type OrdersSummaryQuery } from "../../lib/api";
import { needsLegacyOriginSummaries, type OriginSummarySource } from "./orders-origin-counts";

function useOriginSummary(
  origin: OrderOrigin,
  token: string | null,
  periodRange: OrdersSummaryQuery,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["orders", "summary", "origin", origin, periodRange],
    queryFn: () => api.ordersSummary(token as string, { ...periodRange, origin }),
    enabled: Boolean(token && enabled),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    placeholderData: (previous) => previous,
  });
}

/** Keep the old API path available without fetching it on current APIs. */
export function useOriginSummaries(
  token: string | null,
  periodRange: OrdersSummaryQuery,
  summary: OriginSummarySource,
  canView: boolean,
) {
  const enabled = canView && needsLegacyOriginSummaries(summary);
  const ifoodSummary = useOriginSummary("IFOOD", token, periodRange, enabled);
  const linkSummary = useOriginSummary("PUBLIC_LINK", token, periodRange, enabled);
  const houseSummary = useOriginSummary("INTERNAL", token, periodRange, enabled);
  return { ifoodSummary, linkSummary, houseSummary };
}
