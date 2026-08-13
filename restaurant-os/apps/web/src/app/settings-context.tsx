import { useQuery } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import i18n, { setAppLanguage } from "../i18n";
import { useAuth } from "../auth/auth-context";
import { RestaurantBootScreen } from "../components/boot/RestaurantBootScreen";
import {
  api,
  type BranchRegionalization,
  type BranchSettings,
} from "../lib/api";
import { sectionAllowsQuery } from "../lib/section-access";
import {
  clearFormatting,
  configureFormatting,
} from "../ui/formatters";
import { applyAccentColor } from "../design-system/v2/accent-runtime";

type BranchSettingsContextValue = {
  /** Minimo nao sensivel, disponivel a todo usuario autenticado com filial. */
  regionalization: BranchRegionalization | null;
  /** Configuracoes protegidas por settings.view. */
  settings: BranchSettings | null;
  isLoading: boolean;
  isRegionalizationLoading: boolean;
};

const BranchSettingsContext = createContext<BranchSettingsContextValue>({
  regionalization: null,
  settings: null,
  isLoading: false,
  isRegionalizationLoading: false,
});

export function SettingsProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const [languageReadyLocale, setLanguageReadyLocale] = useState<string | null>(
    null,
  );
  const hasBranchSession = Boolean(token && user?.branchId);
  const canViewSettings = sectionAllowsQuery("settings", "branch-settings", {
    permissions: user?.permissions ?? [],
  });

  const regionalizationQuery = useQuery({
    queryKey: [
      "branch-regionalization",
      user?.tenantId ?? null,
      user?.branchId ?? null,
    ],
    queryFn: async () => {
      const value = await api.branchRegionalization(token as string);
      if (
        value.tenantId !== user?.tenantId ||
        value.branchId !== user?.branchId
      ) {
        throw new Error("BRANCH_REGIONALIZATION_SCOPE_MISMATCH");
      }
      return value;
    },
    enabled: hasBranchSession,
    staleTime: 60_000,
  });

  const query = useQuery({
    queryKey: ["branch-settings"],
    queryFn: () => api.branchSettings(token as string),
    enabled: Boolean(token && user?.branchId && canViewSettings),
    staleTime: 60_000,
  });

  const regionalization = hasBranchSession
    ? (regionalizationQuery.data ?? null)
    : null;
  const settings = canViewSettings ? (query.data ?? null) : null;

  let formattingReady = false;
  if (regionalization) {
    try {
      configureFormatting(regionalization);
      formattingReady = true;
    } catch {
      formattingReady = false;
    }
  } else if (!hasBranchSession) {
    // Logout/troca de tenant e usuario de plataforma nao herdam a filial
    // anterior. Superficies sem filial devem carregar contexto proprio.
    clearFormatting();
  }

  useEffect(() => {
    let active = true;
    if (!regionalization?.locale) {
      setLanguageReadyLocale(null);
      return () => {
        active = false;
      };
    }
    setLanguageReadyLocale(null);
    void setAppLanguage(regionalization.locale).then(() => {
      if (!active) return;
      document.documentElement.lang = regionalization.locale;
      setLanguageReadyLocale(regionalization.locale);
    });
    return () => {
      active = false;
    };
  }, [regionalization?.locale]);

  useEffect(() => {
    applyAccentColor(settings?.accentColor ?? null);
  }, [settings?.accentColor]);

  if (hasBranchSession) {
    const routePath =
      typeof window === "undefined" ? "/" : window.location.pathname;
    const languageReady =
      regionalization !== null &&
      languageReadyLocale === regionalization.locale &&
      i18n.language === regionalization.locale;
    if (
      regionalizationQuery.isPending ||
      !regionalization ||
      !formattingReady ||
      !languageReady
    ) {
      if (regionalizationQuery.isError || (!formattingReady && regionalization)) {
        return (
          <main className="ros-boot-screen" role="alert">
            <section className="ros-boot-stage">
              <h1>Regionalizacao da filial indisponivel</h1>
              <p>
                Valores financeiros nao serao exibidos com moeda ou fuso
                presumidos. Verifique a conexao e tente novamente.
              </p>
              <button
                type="button"
                onClick={() => void regionalizationQuery.refetch()}
              >
                Tentar novamente
              </button>
            </section>
          </main>
        );
      }
      return <RestaurantBootScreen routePath={routePath} phase="route" />;
    }
  }

  const regionKey = regionalization
    ? `${regionalization.locale}|${regionalization.currency}|${regionalization.timeZone}`
    : "no-branch-regionalization";

  return (
    <BranchSettingsContext.Provider
      value={{
        regionalization,
        settings,
        isLoading: canViewSettings && query.isLoading,
        isRegionalizationLoading:
          hasBranchSession && regionalizationQuery.isLoading,
      }}
    >
      <div key={regionKey} style={{ display: "contents" }}>
        {children}
      </div>
    </BranchSettingsContext.Provider>
  );
}

/** Regionalizacao minima e configuracoes protegidas da filial ativa. */
export function useBranchSettingsContext(): BranchSettingsContextValue {
  return useContext(BranchSettingsContext);
}
