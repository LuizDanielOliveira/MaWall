import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { AuthProvider } from "../auth/auth-context";
// Do arquivo, nao do barril `../ui/components`: pelo barril o grafo estatico
// da entrada alcancava todos os componentes dele, e cada um que alguma rota
// usa descia em TODA rota (panel-entry-barrel-contract.test.mjs). Fica ANTES
// do MfaStepUpProvider para `toast.css` continuar antes de `mfa-step-up.css`
// na folha da entrada, na ordem de sempre.
import { ToastProvider } from "../ui/components/Toast";
import { MfaStepUpProvider } from "../auth/MfaStepUpProvider";
import { onAuthExpired } from "../lib/api";
import { RealtimeProvider } from "../realtime/RealtimeProvider";
import { RosMotionProvider } from "../design-system/v2";
import { App } from "./App";
import { EffectiveFeatureFlagsProvider } from "./feature-flags-context";
import { SettingsProvider } from "./settings-context";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Voltar para a aba revalida NA HORA: com o default em `false`, o
      // operador que alternava de janela via "Atualizacao pendente" no salao
      // por ate 60s, esperando o proximo poll. Pins locais por query (ex.:
      // CatalogPublicationPanel) continuam podendo desligar onde fizer sentido.
      refetchOnWindowFocus: true,
      retry: 1,
      // 30s = a MENOR janela de autoridade do app (staleAfterMs de 30s nas
      // superficies operacionais). Subir para 60s regrediria essas telas:
      // dado "fresco" para o cache ja estaria velho para a autoridade, e o
      // focus refetch acima viraria no-op exatamente onde mais importa.
      staleTime: 30_000,
      gcTime: 1000 * 60 * 15,
    },
  },
});

function SessionQueryBoundary({ children }: { children: React.ReactNode }) {
  useEffect(
    () =>
      onAuthExpired(() => {
        void queryClient.cancelQueries();
        queryClient.clear();
      }),
    [],
  );

  return children;
}

export function Providers() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <EffectiveFeatureFlagsProvider>
          <MfaStepUpProvider>
            <SessionQueryBoundary>
              <RealtimeProvider>
                <SettingsProvider>
                  <RosMotionProvider>
                    <ToastProvider>
                      <App />
                    </ToastProvider>
                  </RosMotionProvider>
                </SettingsProvider>
              </RealtimeProvider>
            </SessionQueryBoundary>
          </MfaStepUpProvider>
        </EffectiveFeatureFlagsProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
