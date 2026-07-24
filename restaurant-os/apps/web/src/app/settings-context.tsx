import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import i18n, { setAppLanguage } from "../i18n";
import { useAuth } from "../auth/auth-context";
import { api, type BranchSettings } from "../lib/api";
import { configureFormatting } from "../ui/formatters";
import { applyAccentColor } from "../design-system/v2/accent-runtime";

type BranchSettingsContextValue = {
  settings: BranchSettings | null;
  isLoading: boolean;
};

const BranchSettingsContext = createContext<BranchSettingsContextValue>({
  settings: null,
  isLoading: false,
});

/**
 * Carrega as Configuracoes da filial e aplica a REGIONALIZACAO (moeda, locale,
 * fuso) na fonte unica de formatacao. Como `configureFormatting` e chamado
 * durante o render — antes de qualquer componente filho formatar — e o app e
 * remontado via `key` quando a regionalizacao muda, trocar a moeda/locale nas
 * Configuracoes reflete imediatamente em todas as telas.
 *
 * O React Query usa a mesma key ["branch-settings"]; a SettingsCenter invalida
 * essa key ao salvar, entao a troca propaga sem reload.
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

  // Aplica a regionalizacao ANTES de renderizar os filhos (idempotente).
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
        void setAppLanguage(settings.locale);
      }
    }
  }, [settings?.locale]);

  // Personalização: aplica a cor do sistema da filial (null = coral padrão).
  // Propaga no save porque a SettingsCenter atualiza a mesma queryKey.
  useEffect(() => {
    applyAccentColor(settings?.accentColor ?? null);
  }, [settings?.accentColor]);

  // Remonta a arvore quando a regionalizacao muda, garantindo que todo valor
  // ja formatado (datas, dinheiro) seja recalculado com a nova config.
  const regionKey = `${settings?.locale ?? "pt-BR"}|${settings?.currency ?? "BRL"}|${settings?.timezone ?? ""}`;

  return (
    <BranchSettingsContext.Provider value={{ settings, isLoading: query.isLoading }}>
      <div key={regionKey} style={{ display: "contents" }}>
        {children}
      </div>
    </BranchSettingsContext.Provider>
  );
}

/** Configuracoes efetivas da filial (regionalizacao, flags, limiares). */
export function useBranchSettingsContext(): BranchSettingsContextValue {
  return useContext(BranchSettingsContext);
}
