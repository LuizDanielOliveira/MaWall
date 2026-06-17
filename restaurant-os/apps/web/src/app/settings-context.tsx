import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import i18n from "../i18n";
import { useAuth } from "../auth/auth-context";
import { api, type BranchSettings } from "../lib/api";
import { configureFormatting } from "../ui/formatters";

type BranchSettingsContextValue = {
  settings: BranchSettings | null;
  isLoading: boolean;
};

const BranchSettingsContext = createContext<BranchSettingsContextValue>({
  settings: null,
  isLoading: false,
});

/**
 * Carrega as Configurações da filial e aplica a REGIONALIZAÇÃO (moeda, locale,
 * fuso) na fonte única de formatação. Como `configureFormatting` é chamado
 * durante o render — antes de qualquer componente filho formatar — e o app é
 * remontado via `key` quando a regionalização muda, trocar a moeda/locale nas
 * Configurações reflete imediatamente em todas as telas.
 *
 * O React Query usa a mesma key ["branch-settings"]; a SettingsCenter invalida
 * essa key ao salvar, então a troca propaga sem reload.
 */
export function SettingsProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();

  const query = useQuery({
    queryKey: ["branch-settings"],
    queryFn: () => api.branchSettings(token as string),
    enabled: Boolean(token),
    staleTime: 60_000,
  });

  const settings = query.data ?? null;

  // Aplica a regionalização ANTES de renderizar os filhos (idempotente).
  configureFormatting({
    locale: settings?.locale,
    currency: settings?.currency,
    timeZone: settings?.timezone,
  });

  // `lang` do documento + idioma da UI (i18n) seguem o locale da filial.
  useEffect(() => {
    if (settings?.locale) {
      document.documentElement.lang = settings.locale;
      if (i18n.language !== settings.locale) {
        void i18n.changeLanguage(settings.locale);
      }
    }
  }, [settings?.locale]);

  // Remonta a árvore quando a regionalização muda, garantindo que todo valor
  // já formatado (datas, dinheiro) seja recalculado com a nova config.
  const regionKey = `${settings?.locale ?? "pt-BR"}|${settings?.currency ?? "BRL"}|${settings?.timezone ?? ""}`;

  return (
    <BranchSettingsContext.Provider value={{ settings, isLoading: query.isLoading }}>
      <div key={regionKey} style={{ display: "contents" }}>
        {children}
      </div>
    </BranchSettingsContext.Provider>
  );
}

/** Configurações efetivas da filial (regionalização, flags, limiares). */
export function useBranchSettingsContext(): BranchSettingsContextValue {
  return useContext(BranchSettingsContext);
}
