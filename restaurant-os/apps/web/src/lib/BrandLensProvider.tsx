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
import { api, type StorefrontBrand } from "./api";
import {
  BrandLensContext,
  MAIN_STORE_ID,
  NO_BRANDS,
  type BrandLens,
} from "./brand-lens";

const BrandLensLayer = lazy(() =>
  import("./BrandLensLayer").then((module) => ({
    default: module.BrandLensLayer,
  })),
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
    queryKey: ["brand-lens-main-store", branchId],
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
  const brands = useMemo<StorefrontBrand[]>(
    () =>
      mainSlug && mainName
        ? [
            {
              id: MAIN_STORE_ID,
              name: mainName,
              slug: mainSlug,
              logoUrl: mainLogo,
              coverUrl: null,
              description: null,
              accentColor: null,
              isActive: true,
              categoryCount: 0,
              createdAt: "",
            },
            ...realBrands,
          ]
        : realBrands,
    [mainLogo, mainName, mainSlug, realBrands],
  );
  // A lente so liga com o texto dela na mao: nenhum quadro com chave crua.
  const [textReady, setTextReady] = useState(false);
  const hasMany = brands.length >= 2;
  const enabled = hasMany && textReady;
  const [chosen, setChosen] = useState(() => readStored(storageKey));
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [switchCount, setSwitchCount] = useState(0);

  const activeBrand = enabled
    ? (brands.find((brand) => brand.id === chosen) ?? null)
    : null;
  const activeBrandId = activeBrand?.id ?? null;

  useEffect(() => {
    setChosen(readStored(storageKey));
  }, [storageKey]);

  const accent = activeBrand?.accentColor ?? null;
  useLayoutEffect(() => {
    applyBrandAccent(accent);
  }, [accent]);
  useLayoutEffect(() => () => applyBrandAccent(null), []);

  const closeMenu = useCallback(() => {
    setAnchor((current) => {
      current?.focus();
      return null;
    });
  }, []);

  const selectBrand = useCallback(
    (brandId: string | null) => {
      setAnchor((current) => {
        current?.focus();
        return null;
      });
      setChosen((current) => {
        if ((current ?? null) === brandId) return current;
        setSwitchCount((count) => count + 1);
        writeStored(storageKey, brandId);
        return brandId;
      });
    },
    [storageKey],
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
            onTextReady={() => setTextReady(true)}
            onCloseWizard={() => setWizardOpen(false)}
          />
        </Suspense>
      ) : null}
    </BrandLensContext.Provider>
  );
}
