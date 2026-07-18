import {
  Activity,
  BrainCog,
  CalendarClock,
  ClipboardCheck,
  Coins,
  HeartPulse,
  Radar,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Zap,
  type LucideIcon,
} from "lucide-react";

/**
 * SINAPSE — identidade dos agentes. O backend manda o status vivo por `key`;
 * aqui mora so o visual (icone, cor). Cada agente e um servico real.
 */

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
export type Translator = (
  key: string,
  options?: Record<string, unknown>,
) => string;

export const SINAPSE_NAME = "Sinapse";

export function sinapseTagline(t: Translator) {
  return t("brain.agents.tagline");
}

export const AGENT_ICON: Record<string, LucideIcon> = {
  sentinela: Radar,
  cronista: BrainCog,
  oraculo: TrendingUp,
  estrategista: Sparkles,
  piloto: Zap,
  auditor: ClipboardCheck,
  guardiao: ShieldCheck,
  tesoureiro: Coins,
  anfitriao: CalendarClock,
  zelador: HeartPulse,
};

export const AGENT_FALLBACK_ICON = Activity;

/** Como a UI nomeia cada ato da deliberacao (verbo do agente). */
const COUNCIL_ACT_KEY: Record<string, string> = {
  observa: "brain.agents.act.observes",
  contextualiza: "brain.agents.act.contextualizes",
  antecipa: "brain.agents.act.anticipates",
  propoe: "brain.agents.act.proposes",
  questiona: "brain.agents.act.questions",
  protege: "brain.agents.act.protects",
  decide: "brain.agents.act.decides",
};

export function councilActLabel(t: Translator, act: string): string {
  const key = COUNCIL_ACT_KEY[act];
  return key ? t(key) : act;
}

/** Cor de cada agente (tokens do DS). */
export const AGENT_COLOR: Record<string, string> = {
  info: "var(--ros-info)",
  violet: "var(--ros-table-payment)",
  cyan: "#3bb9c4",
  accent: "var(--ros-brand-strong)",
  amber: "var(--ros-warning)",
  success: "var(--ros-success)",
  danger: "var(--ros-danger)",
};

const AGENT_STATE_KEY: Record<string, string> = {
  alert: "brain.agents.state.alert",
  working: "brain.agents.state.working",
  idle: "brain.agents.state.idle",
};

export function agentStateLabel(t: Translator, state: string): string {
  const key = AGENT_STATE_KEY[state];
  return key ? t(key) : state;
}
