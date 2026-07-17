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
 * SINAPSE — identidade dos 6 agentes. O backend manda o status vivo por `key`;
 * aqui mora só o visual (ícone, cor). Cada agente é um serviço real.
 */

export const SINAPSE_NAME = "Sinapse";
export const SINAPSE_TAGLINE = "a inteligência que corre pelo sistema";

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

/** Como a UI nomeia cada ato da deliberação (verbo do agente). */
export const COUNCIL_ACT_LABEL: Record<string, string> = {
  observa: "observa",
  contextualiza: "contextualiza",
  antecipa: "antecipa",
  propoe: "propõe",
  questiona: "questiona",
  protege: "protege",
  decide: "decide",
};

/** Cor de cada agente (tokens do DS). */
export const AGENT_COLOR: Record<string, string> = {
  info: "var(--ros-info)",
  violet: "var(--st-payment)",
  cyan: "#3bb9c4",
  accent: "var(--ros-brand-strong)",
  amber: "var(--ros-warning)",
  success: "var(--ros-success)",
  danger: "var(--ros-danger)",
};

export const AGENT_STATE_LABEL: Record<string, string> = {
  alert: "agindo",
  working: "ativo",
  idle: "em espera",
};
