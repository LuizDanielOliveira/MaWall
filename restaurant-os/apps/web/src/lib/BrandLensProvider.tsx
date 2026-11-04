import { useQuery } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { applyBrandAccent } from "../design-system/v2/accent-runtime";
import { ensureLocalePart } from "../i18n";
import { api, type StorefrontBrand } from "./api";
import {
  BrandLensContext,
  MAIN_STORE_ID,
  NO_BRANDS,
  type BrandLens,
} from "./brand-lens";

// Sem esta peca a tela segue funcionando, so sem o menu: nunca derruba o painel.
const BrandLensLayer = lazy(() =>
  import("./BrandLensLayer").then(
    (module) => ({ default: module.BrandLensLayer }),
    () => ({ default: (() => null) as never }),
  ),
);

function readStored(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // Sem armazenamento a marca so nao volta depois de recarregar.
  }
}

export function BrandLensProvider({
  token,
  tenantId,
  branchId,
  userId,
  canManage,
  canViewReports,
  children,
}: {
  token: string | null;
  tenantId: string | null;
  branchId: string | null;
  userId: string | null;
  canManage: boolean;
  canViewReports: boolean;
  children: ReactNode;
}) {
  const storageKey = `ros.marca-ativa.${tenantId}.${branchId}.${userId}`;
  const query = useQuery({
    queryKey: ["storefront-brands", branchId],
    queryFn: async ({ signal }) => {
      const { storefrontAdminApi } = await import("./storefront-admin-api");
      return storefrontAdminApi.brands(token as string, { signal });
    },
    enabled: Boolean(token && branchId && canManage),
    staleTime: 60_000,
  });
  const realBrands = query.data ?? NO_BRANDS;
  // So quem ja tem marca paga estas duas leituras.
  const hasBrand = realBrands.length > 0;
  const configQuery = useQuery({
    // A mesma chave da aba Loja publica: logo salvo la aparece aqui na hora.
    queryKey: ["storefront-config", branchId],
    queryFn: ({ signal }) => api.storefront.config(token as string, signal),
    enabled: Boolean(token && hasBrand),
    staleTime: 60_000,
  });
  const branchQuery = useQuery({
    queryKey: ["branches", "current", branchId],
    queryFn: () => api.branchesCurrent(token as string),
    enabled: Boolean(token && hasBrand),
    staleTime: 60_000,
  });
  const mainSlug = configQuery.data?.slug ?? null;
  const mainName = branchQuery.data?.name ?? null;
  const mainLogo = configQuery.data?.logoUrl ?? null;
  const mainLive = configQuery.data?.enabled ?? true;
  const brands = useMemo<StorefrontBrand[]>(
    () =>
      // Sem link proprio ela continua sendo a loja que recebe salao e balcao.
      mainName
        ? [
            {
              id: MAIN_STORE_ID,
              name: mainName,
              slug: mainSlug,
              logoUrl: mainLogo,
              coverUrl: null,
              description: null,
              accentColor: null,
              isActive: mainLive,
              categoryCount: 0,
              createdAt: "",
            },
            ...realBrands,
          ]
        : realBrands,
    [mainLive, mainLogo, mainName, mainSlug, realBrands],
  );
  // A lente so liga com o texto dela na mao: nenhum quadro com chave crua.
  const [text, setText] = useState<"wait" | "ready" | "failed">("wait");
  const hasMany = brands.length >= 2;
  const enabled = hasMany && text === "ready";
  useEffect(() => {
    if (!hasMany) return;
    void ensureLocalePart("brands").then(
      () => setText("ready"),
      () => setText("failed"),
    );
  }, [hasMany]);
  const [chosen, setChosen] = useState(() => readStored(storageKey));
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [switchCount, setSwitchCount] = useState(0);

  const activeBrand = enabled
    ? (brands.find((brand) => brand.id === chosen) ?? null)
    : null;
  // A marca salva vale desde o primeiro quadro: sem isso a tela mostraria todas
  // e pediria tudo duas vezes ate a lista chegar.
  const settling =
    query.isLoading ||
    (hasBrand && (configQuery.isLoading || branchQuery.isLoading)) ||
    (hasMany && text === "wait");
  const activeBrandId = activeBrand?.id ?? (settling ? chosen : null);

  useEffect(() => {
    setChosen(readStored(storageKey));
  }, [storageKey]);

  const accent = activeBrand?.accentColor ?? null;
  useLayoutEffect(() => {
    applyBrandAccent(accent);
  }, [accent]);
  useLayoutEffect(() => () => applyBrandAccent(null), []);

  const closeMenu = useCallback(() => {
    anchor?.focus();
    setAnchor(null);
  }, [anchor]);

  const selectBrand = useCallback(
    (brandId: string | null) => {
      closeMenu();
      if (activeBrandId === brandId) return;
      setChosen(brandId);
      setSwitchCount((count) => count + 1);
      writeStored(storageKey, brandId);
    },
    [activeBrandId, closeMenu, storageKey],
  );

  const toggleMenu = useCallback((element: HTMLElement) => {
    setAnchor((current) => (current ? null : element));
  }, []);

  const openNewBrand = useCallback(() => {
    setAnchor(null);
    setWizardOpen(true);
  }, []);

  const value = useMemo<BrandLens>(
    () => ({
      token,
      canManage,
      canViewReports,
      enabled,
      brands,
      activeBrandId,
      activeBrand,
      selectBrand,
      menuOpen: anchor !== null,
      switchCount,
      toggleMenu,
      closeMenu,
      openNewBrand,
    }),
    [
      activeBrand,
      activeBrandId,
      anchor,
      brands,
      canManage,
      canViewReports,
      closeMenu,
      enabled,
      openNewBrand,
      selectBrand,
      switchCount,
      toggleMenu,
      token,
    ],
  );

  return (
    <BrandLensContext.Provider value={value}>
      {children}
      {token && (hasMany || wizardOpen) ? (
        <Suspense fallback={null}>
          <BrandLensLayer
            token={token}
            anchor={anchor}
            canViewReports={canViewReports}
            wizardOpen={wizardOpen}
            onCloseWizard={() => setWizardOpen(false)}
          />
        </Suspense>
      ) : null}
    </BrandLensContext.Provider>
  );
}
