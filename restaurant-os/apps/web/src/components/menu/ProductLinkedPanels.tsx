import { Suspense, useContext } from "react";
import { useTranslation } from "react-i18next";
import { AuthContext } from "../../auth/use-auth";
import type { Product } from "../../lib/api";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { ProductModifierGroupsPanel } from "../modifiers/ProductModifierGroupsPanel";
import { ProductRecipePanel } from "./ProductRecipePanel";

const ProductFiscalPanel = retryableLazyComponent(() =>
  import("../settings/fiscal/product-fiscal-entry").then(module => module.loadProductFiscalPanel()),
);

export function ProductLinkedPanels({ section, product, token, canManage, canViewInventory, canManageInventory }: {
  section: string; product: Product | null; token: string | null;
  canManage: boolean; canViewInventory: boolean; canManageInventory: boolean;
}) {
  const { t } = useTranslation();
  const auth = useContext(AuthContext);
  if (!product || !token) return <p className="mw-editor-hint" role="status">{t("menu.editor.saveFirst")}</p>;
  if (section === "composition") return canViewInventory
    ? <ProductRecipePanel key={product.id} token={token} product={product} canView={canViewInventory} canManage={canManageInventory} expanded />
    : <p className="mw-editor-hint">{t("common.accessRestricted")}</p>;
  if (section === "modifiers") return <ProductModifierGroupsPanel key={product.id} token={token} product={product} canManage={canManage} />;
  const user = auth?.user;
  if (section !== "fiscal" || !user || product.tenantId !== user.tenantId || product.branchId !== user.branchId || !user.permissions.includes("settings.view")) {
    return <p className="mw-editor-hint">{t("common.accessRestricted")}</p>;
  }
  return <Suspense fallback={<p role="status">{t("menu.editor.loading")}</p>}>
    <ProductFiscalPanel key={product.id} expanded token={token} productId={product.id} canManage={user.permissions.includes("settings.manage")} />
  </Suspense>;
}
