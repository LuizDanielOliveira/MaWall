import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect } from "react";
import { AuthProvider } from "../auth/auth-context";
import { MfaStepUpProvider } from "../auth/MfaStepUpProvider";
import { onAuthExpired } from "../lib/api";
import { RealtimeProvider } from "../realtime/RealtimeProvider";
import { RosMotionProvider } from "../design-system/v2";
import { ToastProvider } from "../ui/components";
import { App } from "./App";
import { EffectiveFeatureFlagsProvider } from "./feature-flags-context";
import { SettingsProvider } from "./settings-context";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 1000 * 15,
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
