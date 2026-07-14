/**
 * Iniciativa / Proatividade (Fase 9 · Salto 3) — POLICY pura e determinística.
 * A Sinapse deixa de esperar você abrir a tela e decide, sozinha, SE vale
 * interromper — e sempre com governança ("não incomodar"). Duas etapas puras:
 *   detectNudges(sinais) → candidatos          (o que a IA percebeu)
 *   applyGovernance(candidatos, config, ctx)    (o que ela DE FATO te fala)
 *
 * Nada de LLM: a proatividade nasce de evidência rastreável (refs) e some sob
 * limite/silêncio/opt-out, e RECUA sozinha quando você descarta a categoria.
 */

export const INITIATIVE_VERSION = 1;

export type NudgeCategory = 'surge' | 'memory' | 'drift' | 'risk';
export type NudgeSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

export interface Nudge {
  category: NudgeCategory;
  priority: number; // 0-100
  severity: NudgeSeverity;
  title: string;
  message: string;
  refs: string[]; // evidência rastreável (forecast:/recall:/pattern:/load:)
}

export interface SuppressedNudge {
  nudge: Nudge;
  reason:
    | 'quiet'
    | 'min-priority'
    | 'muted'
    | 'rate-limit'
    | 'dismiss-learned'
    | 'low-confidence';
}

export interface InitiativeSignals {
  branchId: string;
  hour: number; // 0-23 (hora local)
  riskLevel: string; // NORMAL | ATTENTION | OVERLOAD | CRITICAL
  forecast: {
    fillsInMin: number | null;
    confidence: number;
    freeingBeforeFill: number;
  } | null;
  kitchenPending: number; // itens em preparo agora
  recall: {
    similarity: number;
    verdict: string; // good | bad | neutral | pending
    note: string;
    ref: string; // episode:<id>
    when: string; // rótulo legível (ex: "20/06")
  } | null;
  drift: {
    deviationPct: number; // negativo = abaixo do normal
    active: number;
    expected: number;
  } | null;
  /** Domínios em que a IA NÃO confia ainda (Salto 4) — bloqueiam nudge. */
  blindDomains: string[];
}

export interface InitiativeConfig {
  version: number;
  enabled: boolean;
  minPriority: number; // 0-100 (só nudga acima disto)
  maxPerHour: number; // teto de interrupções/hora
  quietHours: number[]; // horas de silêncio (0-23)
  mutedCategories: NudgeCategory[];
}

export const DEFAULT_INITIATIVE_CONFIG: InitiativeConfig = {
  version: INITIATIVE_VERSION,
  enabled: false,
  minPriority: 55,
  maxPerHour: 3,
  quietHours: [0, 1, 2, 3, 4, 5],
  mutedCategories: [],
};

/** Categoria de nudge → domínio de confiança (Salto 4) que a autoriza. */
const CATEGORY_DOMAIN: Record<NudgeCategory, string | null> = {
  surge: 'forecast',
  memory: null, // recall já traz a própria força (similarity)
  drift: 'forecast',
  risk: null, // risco é fato do agora, não previsão
};

const clampPriority = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/**
 * Percebe candidatos a nudge a partir dos sinais (puro; mesma entrada → mesma
 * saída). Ainda NÃO decide se interrompe — isso é da governança.
 */
export function detectNudges(s: InitiativeSignals): Nudge[] {
  const out: Nudge[] = [];

  // 1) SURGE — vai lotar e a produção pode não acompanhar.
  if (
    s.forecast &&
    s.forecast.fillsInMin !== null &&
    s.forecast.confidence >= 0.35
  ) {
    const mins = s.forecast.fillsInMin;
    if (mins <= 45) {
      const urgency = 45 - mins; // 0..45
      const busyKitchen = s.kitchenPending >= 5;
      const priority = clampPriority(
        60 +
          urgency * 0.6 +
          (busyKitchen ? 15 : 0) +
          s.forecast.confidence * 10,
      );
      const kitchenNote = busyKitchen
        ? ` A cozinha já tem ${s.kitchenPending} em preparo — reforce a escala e segure os couvert.`
        : ' Prepare a escala do salão.';
      out.push({
        category: 'surge',
        priority,
        severity: busyKitchen ? 'CRITICAL' : 'WARNING',
        title: 'O salão vai lotar em breve',
        message:
          `Previsão: o salão lota em ~${mins}min (${s.forecast.freeingBeforeFill} mesa(s) devem liberar antes).` +
          kitchenNote,
        refs: [`forecast:${s.branchId}`, `load:${s.branchId}`],
      });
    }
  }

  // 2) MEMORY — um caso passado ruim e parecido com agora ("aja antes").
  if (s.recall && s.recall.similarity >= 0.6 && s.recall.verdict === 'bad') {
    const priority = clampPriority(55 + s.recall.similarity * 40);
    out.push({
      category: 'memory',
      priority,
      severity: 'WARNING',
      title: 'Isso já deu errado antes',
      message: `Isso lembra ${s.recall.when} (${Math.round(s.recall.similarity * 100)}% parecido) — naquele dia deu ruim: ${s.recall.note}. Vale agir antes.`,
      refs: [s.recall.ref],
    });
  }

  // 3) DRIFT — movimento muito abaixo do normal para o horário.
  if (s.drift && s.drift.deviationPct <= -30 && s.drift.expected >= 3) {
    const priority = clampPriority(
      50 + Math.min(30, Math.abs(s.drift.deviationPct) - 30),
    );
    out.push({
      category: 'drift',
      priority,
      severity: 'INFO',
      title: 'Movimento fora do padrão',
      message: `Movimento ${Math.abs(s.drift.deviationPct)}% abaixo do normal para as ${s.hour}h (${s.drift.active} mesas ativas vs média ${s.drift.expected}). Algo fora do lugar?`,
      refs: [`pattern:${s.branchId}`],
    });
  }

  // 4) RISK — operação já em sobrecarga/crítico agora.
  if (s.riskLevel === 'OVERLOAD' || s.riskLevel === 'CRITICAL') {
    out.push({
      category: 'risk',
      priority: s.riskLevel === 'CRITICAL' ? 95 : 80,
      severity: s.riskLevel === 'CRITICAL' ? 'CRITICAL' : 'WARNING',
      title: `Operação em ${s.riskLevel === 'CRITICAL' ? 'estado crítico' : 'sobrecarga'}`,
      message: `A operação está em ${s.riskLevel} agora — ${s.kitchenPending} item(ns) em preparo. Priorize o que está estourando.`,
      refs: [`load:${s.branchId}`],
    });
  }

  return out.sort((a, b) => b.priority - a.priority);
}

export interface GovernanceContext {
  hour: number;
  /** nudges já disparados na última hora (todas as categorias). */
  recentCount: number;
  /** descartes seguidos por categoria (aprende-com-descarte). */
  dismissStreak: Partial<Record<NudgeCategory, number>>;
}

const DISMISS_DAMPEN_AT = 3; // 3 descartes seguidos → recua o limiar
const DISMISS_DAMPEN_BONUS = 25; // exige +25 de prioridade p/ furar o desinteresse

/**
 * Decide o que a IA DE FATO fala. Aplica, em ordem: kill-switch, silêncio,
 * confiança (Salto 4), opt-out, aprende-com-descarte, limiar e teto/hora.
 * Puro: devolve o que dispara e o que foi engolido (e por quê) — auditável.
 */
export function applyGovernance(
  candidates: Nudge[],
  config: InitiativeConfig,
  ctx: GovernanceContext,
  blindDomains: string[] = [],
): { fired: Nudge[]; suppressed: SuppressedNudge[] } {
  const fired: Nudge[] = [];
  const suppressed: SuppressedNudge[] = [];

  if (!config.enabled) {
    return {
      fired,
      suppressed: candidates.map((nudge) => ({
        nudge,
        reason: 'muted' as const,
      })),
    };
  }

  const quiet = config.quietHours.includes(ctx.hour);
  let budget = Math.max(0, config.maxPerHour - ctx.recentCount);

  for (const nudge of candidates) {
    // Silêncio total, exceto o verdadeiramente crítico.
    if (quiet && nudge.severity !== 'CRITICAL') {
      suppressed.push({ nudge, reason: 'quiet' });
      continue;
    }
    // Não confia no domínio ainda → não incomoda com palpite.
    const domain = CATEGORY_DOMAIN[nudge.category];
    if (domain && blindDomains.includes(domain)) {
      suppressed.push({ nudge, reason: 'low-confidence' });
      continue;
    }
    if (config.mutedCategories.includes(nudge.category)) {
      suppressed.push({ nudge, reason: 'muted' });
      continue;
    }
    // Aprende-com-descarte: categoria descartada seguidamente pede muito mais.
    const streak = ctx.dismissStreak[nudge.category] ?? 0;
    const effectiveMin =
      config.minPriority +
      (streak >= DISMISS_DAMPEN_AT ? DISMISS_DAMPEN_BONUS : 0);
    if (nudge.priority < effectiveMin) {
      suppressed.push({
        nudge,
        reason:
          streak >= DISMISS_DAMPEN_AT ? 'dismiss-learned' : 'min-priority',
      });
      continue;
    }
    if (budget <= 0) {
      suppressed.push({ nudge, reason: 'rate-limit' });
      continue;
    }
    fired.push(nudge);
    budget -= 1;
  }

  return { fired, suppressed };
}
