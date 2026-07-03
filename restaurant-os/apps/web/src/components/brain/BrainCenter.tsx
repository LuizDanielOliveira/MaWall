import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AiVerdict } from "../../lib/api";
import { BrainDashboard } from "./BrainDashboard";
import { CerebroImersivo } from "./CerebroImersivo";
import { useImmersiveUniverse } from "./immersive-data";

export function BrainCenter({
  token,
  realtimeActive,
}: {
  token: string | null;
  realtimeActive: boolean;
}) {
  const queryClient = useQueryClient();
  const [feedbackGiven, setFeedbackGiven] = useState<Record<string, AiVerdict>>({});
  const [immersiveOpen, setImmersiveOpen] = useState(false);

  // Estado neural: invalidado por evento via socket (realtime-query-router);
  // o intervalo é só heartbeat (o pulso de 10min desliza mesmo sem eventos).
  const brainQuery = useQuery({
    queryKey: ["brain", "state"],
    queryFn: () => api.brainState(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 30_000 : 5_000,
  });

  const briefingQuery = useQuery({
    queryKey: ["assistant", "briefing"],
    queryFn: () => api.assistantBriefing(token as string),
    enabled: Boolean(token),
    refetchInterval: 20_000,
  });

  const evalQuery = useQuery({
    queryKey: ["assistant", "eval"],
    queryFn: () => api.assistantEval(token as string),
    enabled: Boolean(token),
    refetchInterval: 30_000,
  });

  // Memória de aprendizado: o que o feedback humano já ensinou à IA.
  const learningQuery = useQuery({
    queryKey: ["ai-learning"],
    queryFn: () => api.assistantLearning(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 60_000 : 30_000,
  });

  // Fase 8: perfil aprendido, previsão de ocupação e ações executáveis.
  const profileQuery = useQuery({
    queryKey: ["brain", "profile"],
    queryFn: () => api.brainProfile(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
  });
  const forecastQuery = useQuery({
    queryKey: ["brain", "forecast"],
    queryFn: () => api.brainForecast(token as string),
    enabled: Boolean(token),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const actionRecsQuery = useQuery({
    queryKey: ["assistant", "recommendations"],
    queryFn: () => api.assistantRecommendations(token as string),
    enabled: Boolean(token),
    staleTime: 20_000,
    refetchInterval: 60_000,
  });

  const applyActionMutation = useMutation({
    mutationFn: (id: string) => api.applyAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["tables"] });
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const dismissActionMutation = useMutation({
    mutationFn: (id: string) => api.dismissAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  const feedbackMutation = useMutation({
    mutationFn: (input: { decisionLogId: string; verdict: AiVerdict }) =>
      api.assistantFeedback(token as string, input),
    onSuccess: (_data, input) => {
      setFeedbackGiven((prev) => ({ ...prev, [input.decisionLogId]: input.verdict }));
      queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  const brain = brainQuery.data ?? null;
  const briefing = briefingQuery.data ?? null;
  const learning = learningQuery.data ?? null;
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? feedbackGiven[decisionId] : undefined;

  const universe = useImmersiveUniverse(token, immersiveOpen, brain, briefing, realtimeActive);

  function handleFeedback(verdict: AiVerdict) {
    if (!decisionId) return;
    feedbackMutation.mutate({ decisionLogId: decisionId, verdict });
  }

  if (immersiveOpen) {
    return (
      <CerebroImersivo
        regions={universe.regions}
        hubs={universe.hubs}
        edges={universe.edges}
        orbs={universe.orbs}
        thoughts={universe.thoughts}
        memory={
          learning
            ? {
                size: learning.memorySize,
                decisions: learning.decisions,
                feedbacks: learning.feedbacks,
                acceptanceRate: evalQuery.data?.acceptanceRate ?? null,
                resolutionRate: evalQuery.data?.resolution?.rate ?? null,
                avgResolutionMin: evalQuery.data?.resolution?.avgMinutes ?? null,
                stayMedianMin: profileQuery.data?.stayOverallMin ?? null,
              }
            : null
        }
        onExit={() => setImmersiveOpen(false)}
      />
    );
  }

  return (
    <BrainDashboard
      token={token}
      realtimeActive={realtimeActive}
      brain={brain}
      briefing={briefing}
      learning={learning}
      acceptanceRate={evalQuery.data?.acceptanceRate ?? null}
      resolution={evalQuery.data?.resolution ?? null}
      profile={profileQuery.data ?? null}
      forecast={forecastQuery.data ?? null}
      actionRecommendations={actionRecsQuery.data ?? []}
      actionBusy={applyActionMutation.isPending || dismissActionMutation.isPending}
      actionError={
        applyActionMutation.isError
          ? applyActionMutation.error instanceof Error
            ? applyActionMutation.error.message
            : "Não foi possível aplicar — o salão mudou."
          : null
      }
      onApplyAction={(id) => applyActionMutation.mutate(id)}
      onDismissAction={(id) => dismissActionMutation.mutate(id)}
      givenVerdict={givenVerdict}
      feedbackPending={feedbackMutation.isPending}
      onFeedback={handleFeedback}
      onEnterCerebro={() => setImmersiveOpen(true)}
    />
  );
}
