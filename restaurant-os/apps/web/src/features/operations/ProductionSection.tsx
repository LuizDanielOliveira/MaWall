import { api } from "../../lib/api";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { withLocalePart } from "../../i18n";

const ProductionBoard = retryableLazyComponent(withLocalePart("kds", () =>
  import("../../components/production/ProductionBoard").then(({ ProductionBoard }) => ({ default: ProductionBoard })),
));
const KitchenRankingStrip = retryableLazyComponent(withLocalePart("kds", () =>
  import("../../components/production/KitchenRankingStrip").then(({ KitchenRankingStrip }) => ({ default: KitchenRankingStrip })),
));
const OperationalRiskBadge = retryableLazyComponent(withLocalePart("kds", () =>
  import("../../components/production/OperationalRiskBadge").then(({ OperationalRiskBadge }) => ({ default: OperationalRiskBadge })),
));

export function ProductionSection({
  token,
  kind,
  title,
  tickets,
  permissions,
  realtimeActive,
  onRefresh,
  focusedTicketId,
}: {
  token: string | null;
  kind: "kitchen" | "bar";
  title: string;
  tickets: Awaited<ReturnType<typeof api.kitchenTickets>>;
  permissions: {
    canView: boolean;
    canStart: boolean;
    canReady: boolean;
    canDeliver: boolean;
  };
  realtimeActive: boolean;
  onRefresh: () => Promise<void>;
  focusedTicketId?: string | null;
}) {
  return (
    <div className="page-stack production-page-stack">
      {kind === "kitchen" && (
        <>
          <OperationalRiskBadge token={token} realtimeActive={realtimeActive} />
          <KitchenRankingStrip token={token} realtimeActive={realtimeActive} />
        </>
      )}
      <ProductionBoard
        token={token}
        kind={kind}
        title={title}
        tickets={tickets}
        permissions={permissions}
        realtimeActive={realtimeActive}
        onRefresh={onRefresh}
        focusedTicketId={focusedTicketId}
      />
    </div>
  );
}
