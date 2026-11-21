import { useQuery } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useBranchSettingsContext } from "../app/use-branch-settings-context";
import type { OwnerAppAccess, OwnerTab } from "../lib/owner-app-access";
import {
  ownerLensOptions,
  ownerLensSelectable,
  ownerLensStorageKey,
  resolveOwnerLens,
} from "../lib/owner-lens";
import {
  OWNER_ALERT_LIST,
  ownerHref,
  parseOwnerRoute,
  type OwnerRoute,
} from "../lib/owner-route";
import { formatCount, formatMoney } from "../lib/owner-today-model";
import { ownerApi, ownerKeys } from "./owner-api";
import { OwnerContext, type OwnerContextValue } from "./use-owner";

/** Sem filial carregada nada pinta (o `SettingsProvider` segura a tela); isto so tipa. */
const FALLBACK_REGION = {
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
};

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

/** Marca no historico o que NOS abrimos: fechar volta, em vez de sair do app. */
const OVERLAY_STATE = { owOverlay: true };

export function OwnerProvider({
  access,
  user,
  sheetHost,
  children,
}: {
  access: OwnerAppAccess;
  user: OwnerContextValue["user"];
  sheetHost: HTMLElement | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { regionalization } = useBranchSettingsContext();
  const region = useMemo(
    () =>
      regionalization
        ? {
            locale: regionalization.locale,
            currency: regionalization.currency,
            timeZone: regionalization.timeZone,
          }
        : FALLBACK_REGION,
    [regionalization],
  );

  const tabs = access.tabs;
  const [route, setRoute] = useState<OwnerRoute>(() =>
    parseOwnerRoute(window.location.search, tabs),
  );

  /*
   * O voltar do navegador (e o gesto de voltar do celular) troca a aba pelo
   * historico; a tela acompanha em vez de ficar na aba antiga.
   *
   * O TRATADOR E REGISTRADO UMA VEZ, e isso nao e detalhe. No celular a trava
   * de largura do painel (`useViewportAccess`) tambem escuta `popstate`, roda
   * ANTES deste e redesenha o app na hora. Com `[tabs]` nas dependencias, esse
   * redesenho removia e recolocava o tratador NO MEIO do disparo do evento, e o
   * navegador nao chama um tratador trocado durante o disparo: o endereco
   * voltava e a aba ficava na anterior (so abaixo de 768 px; num monitor
   * funcionava). As abas permitidas chegam por referencia, sempre atuais.
   */
  const tabsRef = useRef(tabs);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  useEffect(() => {
    const sync = () =>
      setRoute(parseOwnerRoute(window.location.search, tabsRef.current));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const tab: OwnerTab = route.tab ?? tabs[0];

  const go = useCallback(
    (next: OwnerRoute, overlay: boolean) => {
      window.history.pushState(overlay ? OVERLAY_STATE : null, "", ownerHref(next, tabs));
      setRoute(next);
    },
    [tabs],
  );

  const openTab = useCallback(
    (next: OwnerTab) => go({ tab: next, alertId: null, productId: null }, false),
    [go],
  );
  const openAlert = useCallback(
    (alertId: string) => go({ tab, alertId, productId: null }, true),
    [go, tab],
  );
  const openAlertList = useCallback(
    () => go({ tab, alertId: OWNER_ALERT_LIST, productId: null }, true),
    [go, tab],
  );
  const openProduct = useCallback(
    (productId: string) => go({ tab, alertId: null, productId }, true),
    [go, tab],
  );
  const closeDetail = useCallback(() => {
    const state = window.history.state as { owOverlay?: boolean } | null;
    if (state?.owOverlay) {
      window.history.back();
      return;
    }
    // Chegou por link direto (notificacao): nao ha para onde voltar no app.
    const next = { tab, alertId: null, productId: null };
    window.history.replaceState(null, "", ownerHref(next, tabs));
    setRoute(next);
  }, [tab, tabs]);

  /* ---------- lente de marca ---------- */
  const canChoose = access.can.brandLens;
  const brandsQuery = useQuery({
    queryKey: ownerKeys.brands(user.branchId),
    queryFn: ({ signal }) => ownerApi.brands({ signal }),
    enabled: canChoose && Boolean(user.branchId),
    staleTime: 60_000,
  });
  const brands = useMemo(() => brandsQuery.data ?? [], [brandsQuery.data]);
  const storageKey = ownerLensStorageKey(user);
  const [stored, setStored] = useState(() => readStored(storageKey));
  // O NOME da marca escolhida, guardado ao lado do id: enquanto a lista de
  // marcas nao chega os numeros ja vem filtrados por ela, e o topo dizer
  // "Todas as marcas" sobre os numeros de uma so seria mentir.
  const nameKey = `${storageKey}.nome`;
  const [storedName, setStoredName] = useState(() => readStored(nameKey));
  useEffect(() => {
    setStored(readStored(storageKey));
    setStoredName(readStored(nameKey));
  }, [nameKey, storageKey]);
  // Enquanto a lista nao chegou, a escolha salva ja vale: a tela nao pede tudo
  // duas vezes (primeiro "Todas", depois a marca).
  const brandId = brandsQuery.isPending && canChoose
    ? (stored || null)
    : resolveOwnerLens(stored, brands, canChoose);
  const select = useCallback(
    (next: string | null) => {
      setStored(next);
      writeStored(storageKey, next);
    },
    [storageKey],
  );
  const options = useMemo(() => ownerLensOptions(brands), [brands]);
  const brand = brands.find((item) => item.id === brandId) ?? null;
  const brandName = brand?.name ?? null;
  useEffect(() => {
    if (brandName === null || brandName === storedName) return;
    writeStored(nameKey, brandName);
    setStoredName(brandName);
  }, [brandName, nameKey, storedName]);
  const label =
    brandId === null
      ? t("owner.lens.all")
      : brandId === "none"
        ? t("owner.lens.main")
        : (brandName ?? storedName ?? t("owner.state.loading"));

  const lens = useMemo(
    () => ({
      brandId,
      brand,
      brands,
      options,
      selectable: ownerLensSelectable(brands, canChoose),
      select,
      label,
    }),
    [brand, brandId, brands, canChoose, label, options, select],
  );

  const money = useCallback((cents: number) => formatMoney(cents, region), [region]);
  const count = useCallback((value: number) => formatCount(value, region.locale), [region]);

  const value = useMemo<OwnerContextValue>(
    () => ({
      access,
      user,
      region,
      route,
      tab,
      openTab,
      openAlert,
      openAlertList,
      openProduct,
      closeDetail,
      lens,
      sheetHost,
      money,
      count,
    }),
    [
      access,
      closeDetail,
      count,
      lens,
      money,
      openAlert,
      openAlertList,
      openProduct,
      openTab,
      region,
      route,
      sheetHost,
      tab,
      user,
    ],
  );

  return <OwnerContext.Provider value={value}>{children}</OwnerContext.Provider>;
}
