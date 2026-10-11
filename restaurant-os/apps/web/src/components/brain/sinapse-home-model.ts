import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermissions } from "../../auth/permissions";
import type {
  AiRecommendationAction,
  AiVerdict,
  AssistantBriefing,
  AssistantResolution,
  AutonomyLadder,
  BrainOccupancyForecast,
  BrainOperatingProfile,
  BrainState,
  EconomicsImpact,
  InitiativeState,
  StockForecast,
} from "../../lib/api";
import {
  formatCurrency,
  formatTime,
  getActiveFormatting,
} from "../../ui/formatters";
import { useBrainDashboard } from "./brain-dashboard-data";
import { readable, shiftReadability } from "./brain-sources";
import {
  askSuggestions,
  bucketLabel,
  buildLiveDomains,
  buildPriorities,
  buildShiftStatus,
  shiftPhase,
  shiftPhaseLabel,
  type Priority,
  type ShiftHealth,
  type ShiftPhase,
} from "./shift-command-model";
import type { ShiftSources } from "./ShiftCommand";
import { dayPart, type DayPart } from "./sinapse-chat-model";

/*
 * A TELA INICIAL DA SINAPSE: SAUDACAO, PULSO DO TURNO E TRES SUGESTOES.
 *
 * Os numeros e as sugestoes saem das MESMAS derivacoes do Comando do turno
 * (shift-command-model.ts), com o mesmo estado das consultas: nada aqui
 * inventa medida. Numero sem leitura nao entra na linha do pulso; sem
 * prioridade real, as sugestoes viram as perguntas da fase do turno.
 *
 * So roda com a tela inicial aberta (o componente que usa o hook so existe
 * nela), entao a conversa nao paga estas leituras.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type SinapseHomeInputs = {
  token: string | null;
  realtimeActive: boolean;
  brain: BrainState | null;
  briefing: AssistantBriefing | null;
  sources: ShiftSources;
  actionRecommendations: readonly AiRecommendationAction[];
  givenVerdict?: AiVerdict;
  initiative: InitiativeState | null;
  forecast: BrainOccupancyForecast | null;
  economics: EconomicsImpact | null;
  resolution: AssistantResolution | null;
  autonomy: AutonomyLadder | null;
  profile: BrainOperatingProfile | null;
  stock: StockForecast | null;
};

export type PulseItem = {
  key: "revenue" | "salon" | "kitchen" | "waiting";
  /** O numero ja formatado (rola quando muda); o rotulo vem do i18n. */
  value: string;
  tone: "neutral" | "good" | "warn";
};

export type HomeNudge = {
  id: string;
  kicker: string;
  text: string;
  /** A pergunta que vai para a Sinapse quando a pessoa toca no cartao. */
  question: string;
  tone: "critical" | "warning" | "neutral" | "ask";
};

export type SinapseHome = {
  dayPart: DayPart;
  phase: ShiftPhase;
  phaseLabel: string;
  health: ShiftHealth;
  /**
   * O pulso so mostra numero com leitura. Lendo ainda e "lendo"; leitura que
   * falhou e "sem leitura", nunca "lendo" para sempre; sem permissao para ler
   * o salao e a cozinha, o pulso nem aparece.
   */
  reading: "ready" | "loading" | "unavailable" | "forbidden";
  pulse: PulseItem[];
  nudges: HomeNudge[];
};

const MAX_PULSE = 3;
const MAX_NUDGES = 3;

function nudgeFromPriority(
  t: (key: string, options?: Record<string, unknown>) => string,
  priority: Priority,
): HomeNudge {
  return {
    id: priority.id,
    kicker: bucketLabel(t, priority.bucket),
    text: priority.headline,
    question: t("brain.sinapse.nudgeQuestion", {
      headline: priority.headline,
    }),
    tone: priority.tone,
  };
}

export function useSinapseHome(inputs: SinapseHomeInputs): SinapseHome {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [nowMs, setNowMs] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const timeZone = getActiveFormatting().timeZone;
  const data = useBrainDashboard(
    inputs.token,
    inputs.brain,
    inputs.realtimeActive,
    inputs.sources.brain,
    nowMs,
  );

  return useMemo(() => {
    const now = new Date(nowMs);
    const readability = shiftReadability({
      required: [data.sources.tables, data.sources.kitchen],
      contextual: [data.sources.bar, data.sources.shiftCurrent],
      intelligence: [
        inputs.sources.brain,
        inputs.sources.briefing,
        inputs.sources.actionRecommendations,
        inputs.sources.agents,
        inputs.sources.forecast,
      ],
    });
    const phase = shiftPhase(
      data.shiftState,
      data.metrics.mesasAbertas,
      now,
      timeZone,
    );
    const priorities = buildPriorities({
      t,
      actions: inputs.actionRecommendations.filter(
        (action) => action.status === "PENDING",
      ),
      briefing: inputs.briefing,
      briefingAnswered: Boolean(inputs.givenVerdict),
      initiative: inputs.initiative,
      data,
      forecast:
        inputs.sources.forecast.state === "ready" ? inputs.forecast : null,
      economics: inputs.economics,
      resolution: inputs.resolution,
      autonomy: inputs.autonomy,
      can,
      formatMoney: (cents) => formatCurrency(cents),
      formatClock: (value) => formatTime(value),
    });
    const lastRead =
      inputs.brain?.capturedAt ?? inputs.briefing?.generatedAt ?? null;
    const lastReadMs = lastRead ? Date.parse(lastRead) : Number.NaN;
    const status = buildShiftStatus({
      t,
      data,
      brain: inputs.brain,
      readability,
      providerMode: readable(inputs.sources.briefing)
        ? (inputs.briefing?.source ?? null)
        : null,
      priorities,
      phase,
      staleReadingMin: Number.isFinite(lastReadMs)
        ? Math.floor(Math.max(0, nowMs - lastReadMs) / 60_000)
        : null,
    });
    // Delivery e equipe nao entram no pulso: a tela inicial nao abre as
    // consultas deles (o Comando do turno abre, na aba dele).
    const domains = buildLiveDomains({
      t,
      data,
      profile: inputs.profile,
      delivery: null,
      canSeeDelivery: false,
      stock: inputs.stock,
      labor: null,
      stockSource: inputs.sources.stock,
      profileSource: inputs.sources.profile,
      laborSource: { state: "off", data: null },
      deliverySource: { state: "off", data: null },
      timeZone,
      now,
      formatClock: formatTime,
      formatMoney: (cents) => formatCurrency(cents),
    });

    const pulse: PulseItem[] = [];
    if (readable(data.sources.shiftCurrent)) {
      pulse.push({
        key: "revenue",
        value: formatCurrency(data.metrics.faturamentoCents),
        tone: "neutral",
      });
    }
    for (const id of ["salon", "kitchen"] as const) {
      const domain = domains.find((item) => item.id === id);
      if (domain?.hasValue) {
        pulse.push({
          key: id,
          value: domain.value,
          tone:
            domain.state === "bad"
              ? "warn"
              : domain.state === "watch"
                ? "warn"
                : "neutral",
        });
      }
    }
    if (status.waiting > 0) {
      pulse.push({
        key: "waiting",
        value: String(status.waiting),
        tone: "warn",
      });
    }

    const fromPriorities = priorities
      .slice(0, MAX_NUDGES)
      .map((priority) => nudgeFromPriority(t, priority));
    const asks: HomeNudge[] = askSuggestions(t, phase).map(
      (question, index) => ({
        id: `ask-${index}`,
        kicker: t("brain.sinapse.askKicker"),
        text: question,
        question,
        tone: "ask",
      }),
    );
    const nudges = [...fromPriorities, ...asks].slice(0, MAX_NUDGES);

    return {
      dayPart: dayPart(now, timeZone),
      phase,
      phaseLabel: shiftPhaseLabel(t, phase),
      health: status.health,
      reading:
        readability.verdict === "loading"
          ? "loading"
          : readability.verdict === "unreachable" ||
              readability.verdict === "offline"
            ? "unavailable"
            : readability.verdict === "forbidden"
              ? "forbidden"
              : "ready",
      pulse: pulse.slice(0, MAX_PULSE),
      nudges,
    };
  }, [t, can, data, inputs, nowMs, timeZone]);
}
