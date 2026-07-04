import {
  Activity,
  BrainCog,
  ClipboardCheck,
  Radar,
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
};

export const AGENT_FALLBACK_ICON = Activity;

/** Cor de cada agente (tokens do DS). */
export const AGENT_COLOR: Record<string, string> = {
  info: "var(--info)",
  violet: "var(--st-payment)",
  cyan: "#3bb9c4",
  accent: "var(--accent-strong)",
  amber: "var(--warning)",
  success: "var(--success)",
};

export const AGENT_STATE_LABEL: Record<string, string> = {
  alert: "agindo",
  working: "ativo",
  idle: "em espera",
};
