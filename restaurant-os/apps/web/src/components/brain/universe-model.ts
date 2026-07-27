/* -------------------------------------------------------------------------- */
/* UNIVERSO OPERACIONAL DA SINAPSE — modelo.                                    */
/* Geometria determinística, órbitas estáveis e a AGREGAÇÃO POR DOMÍNIO dos     */
/* hubs reais (mesas, produção, caixa, estoque, reservas...). Nada aqui inventa */
/* atividade: cada domínio deriva contagem, tom e pressão dos hubs de verdade.  */
/* Os cenários de demonstração são explicitamente simulados e ficam isolados.   */
/* -------------------------------------------------------------------------- */

import type { Edge, Hub, HubTone, ImmersiveIntel, RegionKey } from "./immersive-data";

/* ----------------------------- Domínios / órbitas -------------------------- */

export type DomainKey =
  | "salao"
  | "cozinha"
  | "bar"
  | "caixa"
  | "delivery"
  | "reservas"
  | "clientes"
  | "estoque"
  | "cardapio";

export type DomainLayout = {
  key: DomainKey;
  label: string;
  /** Região do contrato de hubs que alimenta o domínio (null = sem fonte de hub). */
  regionKey: RegionKey | null;
  /** Órbita 1 = operação imediata; 2 = contexto operacional. */
  orbit: 1 | 2;
  /** Ângulo em graus, horário a partir do topo (12h). Fixo → posição aprendível. */
  angle: number;
};

/**
 * Posições DETERMINÍSTICAS. O ângulo de cada domínio nunca muda entre
 * atualizações — a pessoa aprende onde cada domínio vive no universo. Só o raio
 * sofre um leve puxão em direção ao núcleo conforme a urgência (ver domainRadius).
 */
export const DOMAIN_LAYOUT: DomainLayout[] = [
  // Órbita 1 — operação imediata.
  { key: "salao", label: "Salão", regionKey: "salao", orbit: 1, angle: 288 },
  { key: "cozinha", label: "Cozinha", regionKey: "cozinha", orbit: 1, angle: 0 },
  { key: "bar", label: "Bar", regionKey: "bar", orbit: 1, angle: 72 },
  { key: "caixa", label: "Caixa", regionKey: "caixa", orbit: 1, angle: 144 },
  { key: "delivery", label: "Delivery", regionKey: null, orbit: 1, angle: 216 },
  // Órbita 2 — contexto operacional.
  { key: "cardapio", label: "Cardápio", regionKey: "cardapio", orbit: 2, angle: 40 },
  { key: "estoque", label: "Estoque", regionKey: "estoque", orbit: 2, angle: 130 },
  { key: "reservas", label: "Reservas", regionKey: "reservas", orbit: 2, angle: 222 },
  { key: "clientes", label: "Clientes", regionKey: null, orbit: 2, angle: 314 },
];

/** Satélites da borda externa — os agentes nomeados da Sinapse. */
export const AGENT_SATELLITES: Array<{ key: string; label: string; angle: number }> = [
  { key: "sentinela", label: "Sentinela", angle: 315 },
  { key: "oraculo", label: "Oráculo", angle: 45 },
  { key: "estrategista", label: "Estrategista", angle: 135 },
  { key: "zelador", label: "Zelador", angle: 225 },
];

/** Raios das órbitas no espaço 0–100 (viewBox quadrado, núcleo em 50,50). */
export const ORBIT = { r1: 21.5, r2: 34, agents: 45 } as const;

/** Polar → cartesiano no espaço do palco (0–100), ângulo horário a partir do topo. */
export function polar(angleDeg: number, radius: number): { x: number; y: number } {
  const a = (angleDeg * Math.PI) / 180;
  return { x: 50 + radius * Math.sin(a), y: 50 - radius * Math.cos(a) };
}

/* ----------------------------- Semântica de tom ---------------------------- */

/** Fase semântica de cor — o vocabulário do universo (ver sinapse-live.css). */
export type Phase =
  | "observed" // azul — evento observado
  | "inferred" // violeta — previsão / inferência
  | "proposed" // âmbar — proposta da IA
  | "attention" // coral — atenção / decisão humana
  | "executed" // verde — ação executada
  | "silent"; // cinza — domínio silencioso

const TONE_WEIGHT: Record<HubTone, number> = {
  danger: 4,
  warn: 3,
  bar: 2,
  neutral: 1,
  ok: 0,
};

/** Traduz o pior tom de um domínio para a fase semântica do halo. */
export function tonePhase(tone: HubTone | null): Phase {
  if (tone === null) return "silent";
  if (tone === "danger") return "attention";
  if (tone === "warn") return "proposed";
  if (tone === "ok") return "executed";
  return "observed";
}

export const PHASE_LABEL: Record<Phase, string> = {
  observed: "Observado",
  inferred: "Previsto",
  proposed: "Sob pressão",
  attention: "Pede decisão",
  executed: "Confirmado",
  silent: "Silencioso",
};

export const TONE_LABEL: Record<HubTone, string> = {
  danger: "Crítico",
  warn: "Atenção",
  ok: "Confirmado",
  neutral: "Observado",
  bar: "Em processamento",
};

/* ----------------------- Agregação por domínio (real) ---------------------- */

export type DomainSignal = {
  key: DomainKey;
  label: string;
  regionKey: RegionKey | null;
  orbit: 1 | 2;
  angle: number;
  /** Posição base no palco (sem o puxão de urgência). */
  x: number;
  y: number;
  /** Volume de sinais reais no domínio. */
  count: number;
  /** Hubs reais pertencentes ao domínio (para o drawer / dependências). */
  hubs: Hub[];
  worstTone: HubTone | null;
  phase: Phase;
  /** 0–1: intensidade de atenção (puxa o domínio para o núcleo). */
  urgency: number;
  /** true quando o domínio existe no contrato (mesmo sem sinais). */
  sourceAvailable: boolean;
  /** true quando não há sinais nem risco — deve ficar discreto. */
  silent: boolean;
  /** Frase curta de estado. */
  headline: string;
};

/** Contagem de relações reais entre domínios (para espessura das conexões). */
export type DomainLink = {
  from: DomainKey;
  to: DomainKey;
  weight: number;
};

export type UniverseModel = {
  domains: DomainSignal[];
  links: DomainLink[];
  totalSignals: number;
  activeDomains: number;
  silentDomains: number;
  /** Domínio que mais pede atenção agora (ou null). */
  focusDomain: DomainKey | null;
};

function regionOfDomain(key: DomainKey): RegionKey | null {
  return DOMAIN_LAYOUT.find((d) => d.key === key)?.regionKey ?? null;
}

/** Domínio de um hub, resolvendo as regiões que não são domínios (previsão → futuro). */
export function domainOfRegion(region: RegionKey): DomainKey | null {
  const found = DOMAIN_LAYOUT.find((d) => d.regionKey === region);
  return found ? found.key : null;
}

/**
 * Constrói o modelo do universo a partir dos hubs/edges REAIS + intel.
 * `delivery` e `clientes` não têm hub-source: delivery vem do intel; clientes
 * fica silencioso até existir uma fonte — nunca preenchido com número falso.
 */
export function buildUniverse(
  hubs: Hub[],
  edges: Edge[],
  intel: ImmersiveIntel,
): UniverseModel {
  const byDomain = new Map<DomainKey, Hub[]>();
  for (const layout of DOMAIN_LAYOUT) byDomain.set(layout.key, []);

  for (const hub of hubs) {
    const key = domainOfRegion(hub.region);
    if (!key) continue; // previsão vai para a lente Futuro, não é domínio.
    byDomain.get(key)!.push(hub);
  }

  const deliveryCount = intel.delivery
    ? intel.delivery.pending + intel.delivery.dispatched
    : 0;

  const domains: DomainSignal[] = DOMAIN_LAYOUT.map((layout) => {
    const domainHubs = byDomain.get(layout.key) ?? [];
    const count =
      layout.key === "delivery" ? deliveryCount : domainHubs.length;

    let worstTone: HubTone | null = null;
    for (const hub of domainHubs) {
      if (worstTone === null || TONE_WEIGHT[hub.tone] > TONE_WEIGHT[worstTone]) {
        worstTone = hub.tone;
      }
    }

    const danger = domainHubs.filter((h) => h.tone === "danger").length;
    const warn = domainHubs.filter((h) => h.tone === "warn").length;
    // Urgência: crítico pesa mais que atenção, normalizado e limitado.
    const urgency = Math.min(1, (danger * 0.5 + warn * 0.22) + (danger > 0 ? 0.25 : 0));

    const sourceAvailable =
      layout.regionKey !== null ||
      (layout.key === "delivery" && Boolean(intel.delivery));
    const silent = count === 0 && (worstTone === null);

    const base = polar(layout.angle, layout.orbit === 1 ? ORBIT.r1 : ORBIT.r2);
    const phase: Phase =
      layout.key === "delivery" && deliveryCount > 0
        ? "observed"
        : tonePhase(worstTone);

    const headline = buildHeadline(layout.key, count, worstTone, sourceAvailable);

    return {
      key: layout.key,
      label: layout.label,
      regionKey: layout.regionKey,
      orbit: layout.orbit,
      angle: layout.angle,
      x: base.x,
      y: base.y,
      count,
      hubs: domainHubs,
      worstTone,
      phase,
      urgency,
      sourceAvailable,
      silent,
      headline,
    };
  });

  // Relações domínio↔domínio a partir das arestas reais entre hubs.
  const hubDomain = new Map<string, DomainKey>();
  for (const domain of domains) {
    for (const hub of domain.hubs) hubDomain.set(hub.id, domain.key);
  }
  const linkMap = new Map<string, DomainLink>();
  for (const edge of edges) {
    const from = hubDomain.get(edge.from);
    const to = hubDomain.get(edge.to);
    if (!from || !to || from === to) continue;
    const id = `${from}>${to}`;
    const existing = linkMap.get(id);
    if (existing) existing.weight += 1;
    else linkMap.set(id, { from, to, weight: 1 });
  }

  const active = domains.filter((d) => !d.silent);
  const focus =
    [...active].sort((a, b) => b.urgency - a.urgency || b.count - a.count)[0] ??
    null;

  return {
    domains,
    links: [...linkMap.values()],
    totalSignals: domains.reduce((sum, d) => sum + d.count, 0),
    activeDomains: active.length,
    silentDomains: domains.length - active.length,
    focusDomain: focus && focus.urgency > 0 ? focus.key : null,
  };
}

function buildHeadline(
  key: DomainKey,
  count: number,
  worstTone: HubTone | null,
  sourceAvailable: boolean,
): string {
  if (!sourceAvailable) return "Fonte não exposta neste contrato";
  if (count === 0) return "Sem sinais neste recorte";
  const noun = count === 1 ? "sinal" : "sinais";
  if (worstTone === "danger") return `${count} ${noun} · pede decisão`;
  if (worstTone === "warn") return `${count} ${noun} · sob pressão`;
  if (worstTone === "ok") return `${count} ${noun} · confirmado`;
  return `${count} ${noun} · observando`;
}

/** Raio final do domínio: o ângulo é fixo, o raio recua com a urgência. */
export function domainRadius(orbit: 1 | 2, urgency: number): number {
  const base = orbit === 1 ? ORBIT.r1 : ORBIT.r2;
  return base - urgency * 4.5; // puxão sutil e limitado em direção ao núcleo.
}

export function domainPosition(
  domain: Pick<DomainSignal, "orbit" | "angle" | "urgency">,
): { x: number; y: number } {
  return polar(domain.angle, domainRadius(domain.orbit, domain.urgency));
}

/* ------------------------------ Pipeline / demo ---------------------------- */

export type PipelineStage =
  | "perceive"
  | "context"
  | "forecast"
  | "propose"
  | "verify"
  | "approve"
  | "measure"
  | "learn";

export const PIPELINE: Array<{ key: PipelineStage; label: string }> = [
  { key: "perceive", label: "Perceber" },
  { key: "context", label: "Contextualizar" },
  { key: "forecast", label: "Prever" },
  { key: "propose", label: "Propor" },
  { key: "verify", label: "Verificar" },
  { key: "approve", label: "Aprovar ou executar" },
  { key: "measure", label: "Medir resultado" },
  { key: "learn", label: "Aprender" },
];

export type DemoState =
  | "observed"
  | "inferred"
  | "proposed"
  | "waiting"
  | "executed"
  | "failed";

export type DemoStep = {
  stage: PipelineStage;
  label: string;
  detail: string;
  evidence: string;
  agent: string;
  state: DemoState;
  /** Domínio de destino do encaminhamento neste passo (para a coreografia). */
  target?: DomainKey;
};

export type DemoScenario = {
  id: string;
  title: string;
  eventId: string;
  domain: DomainKey;
  question: string;
  received: string;
  payload: string;
  quality: string;
  confidence: string;
  permission: string;
  tool: string;
  latency: string;
  cost: string;
  result: string;
  steps: DemoStep[];
};

export const ACT_TO_STAGE: Record<string, PipelineStage> = {
  observa: "perceive",
  contextualiza: "context",
  antecipa: "forecast",
  propoe: "propose",
  questiona: "verify",
  protege: "verify",
  decide: "approve",
};

/**
 * Cenários EXPLICITAMENTE SIMULADOS. Todos os números carregam a marca
 * "(simulado)" e nunca entram na auditoria, no caixa ou na memória real.
 */
export const DEMO_SCENARIOS: DemoScenario[] = [
  {
    id: "kitchen-pressure",
    title: "Pressão prevista na grelha",
    eventId: "DEMO-ORDER-128",
    domain: "salao",
    question: "A pressão na grelha continuará subindo?",
    received: "+00s do ciclo",
    payload: "Pedido demonstrativo 128, mesa 12, três itens de grelha.",
    quality: "Completo e recente (simulado)",
    confidence: "82% (simulado)",
    permission: "Aprovação para alterar prioridade",
    tool: "Fila de produção (dry run demonstrativo)",
    latency: "1,4 s (simulada)",
    cost: "R$ 0,01 (simulado, não faturável)",
    result: "Conclusão 2min14s antes da previsão original (simulado)",
    steps: [
      { stage: "perceive", label: "Pedido 128 recebido", detail: "Sentinela capturou e normalizou o evento.", evidence: "Mesa 12, horário e três itens de grelha.", agent: "Sentinela", state: "observed", target: "salao" },
      { stage: "context", label: "Contexto recuperado", detail: "Cronista localizou um padrão operacional semelhante.", evidence: "Fila atual e histórico demonstrativo comparável.", agent: "Cronista", state: "observed", target: "cozinha" },
      { stage: "forecast", label: "Sobrecarga prevista", detail: "Oráculo estimou pressão na grelha em 14 minutos.", evidence: "7 pedidos ativos, média 08:12 e 3 burgers na fila.", agent: "Oráculo", state: "inferred", target: "cozinha" },
      { stage: "propose", label: "Sequência alternativa proposta", detail: "Estrategista sugeriu antecipar a fritadeira.", evidence: "Impacto calculado no cenário demonstrativo.", agent: "Estrategista", state: "proposed", target: "cozinha" },
      { stage: "verify", label: "SLA e conflitos verificados", detail: "Auditor e Guardião validaram limites e permissão.", evidence: "Sem conflito com pedidos anteriores.", agent: "Auditor + Guardião", state: "proposed", target: "cozinha" },
      { stage: "approve", label: "Aguardando aprovação", detail: "A mudança permanece preparada, ainda não executada.", evidence: "Ação fora da autonomia automática do cenário.", agent: "Piloto", state: "waiting", target: "cozinha" },
      { stage: "measure", label: "Resultado confirmado", detail: "O pedido terminou antes da previsão de referência.", evidence: "Diferença demonstrativa de 2min14s.", agent: "Piloto", state: "executed", target: "salao" },
      { stage: "learn", label: "Desfecho registrado", detail: "Cronista gravou o resultado e recalculou a confiança.", evidence: "Episódio demonstrativo com origem e resultado.", agent: "Cronista", state: "executed", target: "salao" },
    ],
  },
  {
    id: "payment-divergence",
    title: "Divergência de pagamento",
    eventId: "DEMO-PAY-044",
    domain: "caixa",
    question: "O pagamento pode ser conciliado sem intervenção no caixa?",
    received: "+00s do ciclo",
    payload: "Confirmação do adquirente diverge do fechamento demonstrativo.",
    quality: "Duas fontes, uma divergente (simulado)",
    confidence: "91% para a divergência (simulado)",
    permission: "Humano obrigatório para ajuste financeiro",
    tool: "Conciliação em modo leitura",
    latency: "0,9 s (simulada)",
    cost: "R$ 0,01 (simulado, não faturável)",
    result: "Bloqueio preventivo; nenhum valor alterado (simulado)",
    steps: [
      { stage: "perceive", label: "Confirmações comparadas", detail: "Tesoureiro recebeu sinais incompatíveis.", evidence: "Adquirente confirmado; fechamento ainda pendente.", agent: "Tesoureiro", state: "observed", target: "caixa" },
      { stage: "context", label: "Conta e terminal vinculados", detail: "Cronista reuniu os identificadores do cenário.", evidence: "Conta, terminal e janela temporal demonstrativos.", agent: "Cronista", state: "observed", target: "caixa" },
      { stage: "forecast", label: "Risco de dupla baixa", detail: "A divergência foi classificada como risco financeiro.", evidence: "Dois estados incompatíveis para a mesma referência.", agent: "Tesoureiro", state: "inferred", target: "caixa" },
      { stage: "propose", label: "Conciliação manual proposta", detail: "Nenhum ajuste automático foi recomendado.", evidence: "Regra financeira exige fonte determinística.", agent: "Estrategista", state: "proposed", target: "caixa" },
      { stage: "verify", label: "Política financeira aplicada", detail: "Guardião bloqueou escrita sem autorização.", evidence: "Limite de autonomia para caixa.", agent: "Guardião", state: "proposed", target: "caixa" },
      { stage: "approve", label: "Aguardando responsável", detail: "A divergência foi encaminhada para uma pessoa.", evidence: "Permissão de fechamento necessária.", agent: "Tesoureiro", state: "waiting", target: "caixa" },
      { stage: "measure", label: "Integridade preservada", detail: "O cenário encerrou sem mutação financeira.", evidence: "Nenhum valor foi alterado.", agent: "Guardião", state: "executed", target: "caixa" },
      { stage: "learn", label: "Incidente auditado", detail: "Cronista registrou a divergência e a decisão.", evidence: "Trilha demonstrativa de bloqueio preventivo.", agent: "Cronista", state: "executed", target: "caixa" },
    ],
  },
  {
    id: "stock-risk",
    title: "Ruptura prevista de item",
    eventId: "DEMO-STOCK-017",
    domain: "estoque",
    question: "O estoque sustenta o pico previsto?",
    received: "+00s do ciclo",
    payload: "Consumo acelerado de um insumo no cenário demonstrativo.",
    quality: "Contagem recente; previsão simulada",
    confidence: "76% (simulado)",
    permission: "Aprovação para criar rascunho de compra",
    tool: "Estoque + rascunho de compra",
    latency: "1,8 s (simulada)",
    cost: "R$ 0,02 (simulado, não faturável)",
    result: "Rascunho preparado, sem compra executada (simulado)",
    steps: [
      { stage: "perceive", label: "Baixa de estoque recebida", detail: "Sentinela normalizou a alteração demonstrativa.", evidence: "Quantidade, unidade e origem conhecidas.", agent: "Sentinela", state: "observed", target: "estoque" },
      { stage: "context", label: "Consumo do turno reunido", detail: "Cronista recuperou o padrão de uso.", evidence: "Baixas e vendas do ciclo demonstrativo.", agent: "Cronista", state: "observed", target: "estoque" },
      { stage: "forecast", label: "Ruptura antes do pico", detail: "Oráculo projetou insuficiência de estoque.", evidence: "Saldo, velocidade de consumo e pico previsto.", agent: "Oráculo", state: "inferred", target: "estoque" },
      { stage: "propose", label: "Reposição preparada", detail: "Estrategista sugeriu um rascunho, não uma compra.", evidence: "Quantidade mínima do cenário.", agent: "Estrategista", state: "proposed", target: "estoque" },
      { stage: "verify", label: "Limites de compra verificados", detail: "Guardião confirmou que execução exige aprovação.", evidence: "Política financeira do cenário.", agent: "Guardião", state: "proposed", target: "estoque" },
      { stage: "approve", label: "Rascunho aguardando pessoa", detail: "Nenhum pedido foi enviado ao fornecedor.", evidence: "Aprovação de compras pendente.", agent: "Piloto", state: "waiting", target: "estoque" },
      { stage: "measure", label: "Risco mantido sob observação", detail: "A Sinapse acompanha o saldo até a decisão.", evidence: "Sem resultado real enquanto a ação não ocorre.", agent: "Zelador", state: "observed", target: "estoque" },
      { stage: "learn", label: "Episódio parcial registrado", detail: "A memória marca o resultado como pendente.", evidence: "Sem sucesso atribuído antes da confirmação.", agent: "Cronista", state: "executed", target: "estoque" },
    ],
  },
  {
    id: "delivery-delay",
    title: "Atraso provável no delivery",
    eventId: "DEMO-DELIVERY-032",
    domain: "delivery",
    question: "A previsão de entrega ainda é realista?",
    received: "+00s do ciclo",
    payload: "Rota demonstrativa com tempo acima do planejado.",
    quality: "Localização intermitente (simulado)",
    confidence: "69% (simulado)",
    permission: "Autonomia para atualizar previsão, não para reembolsar",
    tool: "Roteirização + comunicação",
    latency: "2,1 s (simulada)",
    cost: "R$ 0,02 (simulado, não faturável)",
    result: "Previsão ajustada e cliente notificado (simulado)",
    steps: [
      { stage: "perceive", label: "Rota fora da janela", detail: "Sentinela recebeu o atraso demonstrativo.", evidence: "Último ponto e previsão anterior.", agent: "Sentinela", state: "observed", target: "delivery" },
      { stage: "context", label: "Pedido e rota associados", detail: "Cronista reuniu promessa e histórico da entrega.", evidence: "Janela prometida e rota demonstrativa.", agent: "Cronista", state: "observed", target: "delivery" },
      { stage: "forecast", label: "Atraso provável", detail: "Oráculo revisou a estimativa de chegada.", evidence: "Deslocamento e última atualização disponíveis.", agent: "Oráculo", state: "inferred", target: "delivery" },
      { stage: "propose", label: "Nova previsão proposta", detail: "Estrategista preparou atualização e aviso.", evidence: "Margem conservadora do cenário.", agent: "Estrategista", state: "proposed", target: "delivery" },
      { stage: "verify", label: "Escopo da autonomia validado", detail: "Guardião permitiu comunicar, mas não compensar.", evidence: "Limites distintos para mensagem e dinheiro.", agent: "Guardião", state: "proposed", target: "delivery" },
      { stage: "approve", label: "Atualização executada", detail: "A autonomia do cenário permitiu o aviso.", evidence: "Ação reversível dentro do limite.", agent: "Piloto", state: "executed", target: "delivery" },
      { stage: "measure", label: "Cliente notificado", detail: "A entrega permaneceu acompanhada.", evidence: "Confirmação demonstrativa de comunicação.", agent: "Anfitrião", state: "executed", target: "clientes" },
      { stage: "learn", label: "Precisão reavaliada", detail: "Cronista guardou a diferença entre previsão e chegada.", evidence: "Episódio demonstrativo de delivery.", agent: "Cronista", state: "executed", target: "delivery" },
    ],
  },
];

/* ------------------------------ Lentes / futuro ---------------------------- */

export type LensKey =
  | "now"
  | "future"
  | "incidents"
  | "memory"
  | "dependencies"
  | "learning";

export const LENSES: Array<{ key: LensKey; label: string; hint: string }> = [
  { key: "now", label: "Agora", hint: "O estado operacional deste snapshot." },
  { key: "future", label: "Futuro", hint: "A ocupação prevista pelos horizontes." },
  { key: "incidents", label: "Incidentes", hint: "O que pede decisão humana agora." },
  { key: "memory", label: "Memória", hint: "O que a Sinapse recorda e mediu." },
  { key: "dependencies", label: "Dependências", hint: "O grafo técnico de hubs e relações." },
  { key: "learning", label: "Aprendizado", hint: "O que a IA aprendeu que funciona." },
];

export const HORIZONS: Array<{ key: string; label: string; atMin: number | null }> = [
  { key: "now", label: "Agora", atMin: 0 },
  { key: "h30", label: "+30 min", atMin: 30 },
  { key: "h60", label: "+60 min", atMin: 60 },
  { key: "h90", label: "+90 min", atMin: 90 },
  { key: "shift", label: "Turno", atMin: null },
];

/** Hash estável (sem Math.random) para pequenos offsets determinísticos. */
export function stableNumber(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

export function regionKeyForDomain(key: DomainKey): RegionKey | null {
  return regionOfDomain(key);
}
