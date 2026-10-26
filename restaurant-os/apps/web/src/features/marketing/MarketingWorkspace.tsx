import { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { MarketingStudio } from "../../components/marketing/MarketingStudio";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { LoadingPanel } from "../../pages/LoadingPanel";
import type { RemoteDataState } from "../../lib/remote-data-state";
import { marketingImportScope, type MarketingImportIdentity } from "../../lib/marketing-import-scope";

const MarketingMenuImport = retryableLazyComponent(() =>
  import("../../components/marketing-import/MarketingMenuImport").then(
    (module) => ({ default: module.MarketingMenuImport }),
  ),
);

/** Catalog import and campaigns share a route, but OCR loads only on demand. */
export function MarketingWorkspace({
  token,
  branchId,
  importIdentity,
  authorizationFingerprint,
  canImport,
  canViewResults,
  onOpenSinapse,
  onReviewMenu,
  onRemoteStateChange,
}: {
  token: string;
  branchId: string | null;
  importIdentity: MarketingImportIdentity;
  authorizationFingerprint: string;
  canImport: boolean;
  canViewResults: boolean;
  onOpenSinapse?: (prompt: string) => void;
  onReviewMenu?: () => void;
  onRemoteStateChange?: (state: RemoteDataState | null, updatedAt: number) => void;
}) {
  const { t } = useTranslation();
  const [importing, setImporting] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  if (importing && canImport) {
    const scopeKey = marketingImportScope(importIdentity);
    return (
      <Suspense fallback={<LoadingPanel label={t("nav.marketing.label")} />}>
        <MarketingMenuImport
          key={scopeKey}
          token={token}
          scopeKey={scopeKey}
          authorizationFingerprint={authorizationFingerprint}
          canCreate={canImport}
          onCreated={() => setCatalogRevision((revision) => revision + 1)}
          onClose={() => setImporting(false)}
          onReviewMenu={onReviewMenu}
        />
      </Suspense>
    );
  }
  return (
    <MarketingStudio
      key={catalogRevision}
      token={token}
      branchId={branchId}
      canViewResults={canViewResults}
      onImportMenu={canImport ? () => setImporting(true) : undefined}
      onOpenSinapse={onOpenSinapse}
      onRemoteStateChange={onRemoteStateChange}
    />
  );
}
