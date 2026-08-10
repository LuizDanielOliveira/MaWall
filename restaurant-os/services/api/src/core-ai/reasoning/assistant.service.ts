import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { EvidenceService } from '../retrieval/evidence.service';
import { LearningService } from '../learning/learning.service';
import { BanditService } from '../learning/bandit.service';
import { ActionService } from '../actions/action.service';
import { CalibrationService } from '../metacognition/calibration.service';
import { ProviderComposer } from './provider-composer';
import type { AiProviderErrorCode } from '../providers/ai-provider.errors';
import {
  MOTIVO_CURTO,
  MOTIVO_DO_FALLBACK,
  ONDE_CONSERTAR,
} from '../providers/ai-fallback-reason';
import {
  guardStatements,
  type Evidence,
  type Statement,
} from '../guard/truth-guard';
import { canReuseDecision, evidenceSignatureHash } from './decision-economy';

/**
 * O ESTADO DO MOTOR, com a CAUSA junto — e nao so o rotulo.
 *
 * A tela sabia dizer "Fallback determinístico" e parava ai. Quem opera nao tem
 * acesso ao log do servidor, entao o unico lugar onde o motivo existia era
 * justamente o lugar onde ninguem podia ler. Afirmar o estado sem a causa
 * transforma um problema resolvivel (por exemplo, saldo zerado no provedor)
 * em "a IA nao funciona e nao sei por que".
 */
export interface BriefingEngine {
  /** Ligado no servidor? Falso = nenhum provedor configurado. */
  configured: boolean;
  reasonCode: AiProviderErrorCode | null;
  /** Frase curta para o chip de estado. */
  reasonShort: string | null;
  /** Frase completa, dizendo onde se conserta. */
  reason: string | null;
  /** Para onde mandar quem vai consertar, quando ha para onde. */
  fix: { label: string; href: string } | null;
  /** Quando o motor caiu pela ultima vez. */
  since: Date | null;
}

export interface Briefing {
  decisionId: string;
  riskLevel: string;
  generatedAt: Date;
  source: 'llm' | 'deterministic';
  engine: BriefingEngine;
  evidenceCount: number;
  recommendations: Statement[];
  refused: Array<{ statement: Statement; reason: string }>;
  refusedAll: boolean;
}

/**
 * Compõe afirmações candidatas a partir da EVIDÊNCIA (reasoning determinístico).
 * É o fallback local do provider: um modelo recebe (evidence, riskLevel)
 * e devolveria as frases COM refs; a saída passaria pelo MESMO guard. Como as
 * frases nascem da evidência, elas já são fundamentadas por construção — o guard
 * é a rede que pega qualquer ref inventada (por humano ou LLM).
 */
export function composeStatements(
  evidence: Evidence[],
  riskLevel: string,
): Statement[] {
  const statements: Statement[] = [];
  const loadRef = evidence.find((e) => e.kind === 'load');
  const breaches = evidence.filter((e) => e.kind === 'deadline_breach');
  const ranked = evidence.filter((e) => e.kind === 'ranking');
  const tableService = evidence.filter((e) => e.kind === 'table_service');
  const tablePayment = evidence.filter((e) => e.kind === 'table_payment');
  const tableDirty = evidence.filter((e) => e.kind === 'table_dirty');
  const patternDeviation = evidence.find((e) => e.kind === 'pattern_deviation');
  const forecast = evidence.find((e) => e.kind === 'forecast');
  const stock = evidence.filter((e) => e.kind === 'stock');
  const menu = evidence.filter((e) => e.kind === 'menu');
  const customers = evidence.filter((e) => e.kind === 'customer');
  const memories = evidence.filter((e) => e.kind === 'episode');
  const hypotheses = evidence.filter((e) => e.kind === 'hypothesis');
  const deliveryLate = evidence.filter((e) => e.kind === 'delivery_late');
  const deliveryBacklog = evidence.find((e) => e.kind === 'delivery_backlog');

  if ((riskLevel === 'OVERLOAD' || riskLevel === 'CRITICAL') && loadRef) {
    statements.push({
      text: `Operação em ${riskLevel}. ${loadRef.summary}.`,
      evidenceRefs: [loadRef.ref],
      severity: 'critical',
    });
  }

  for (const breach of breaches) {
    statements.push({
      text: `Priorize agora: ${breach.summary}.`,
      evidenceRefs: [breach.ref],
      severity: 'critical',
    });
  }

  // Salão (redesign 2026-07): cliente esperando vem antes de fila de produção —
  // é o sinal com maior custo de experiência.
  for (const service of tableService.slice(0, 3)) {
    statements.push({
      text: `Atenda agora: ${service.summary}. Envie um garçom.`,
      evidenceRefs: [service.ref],
      severity: 'warning',
    });
  }

  for (const payment of tablePayment.slice(0, 2)) {
    statements.push({
      text: `Feche a conta: ${payment.summary}.`,
      evidenceRefs: [payment.ref],
      severity: 'warning',
    });
  }

  if (breaches.length === 0 && ranked[0]) {
    statements.push({
      text: `Próximo a sair: ${ranked[0].summary}.`,
      evidenceRefs: [ranked[0].ref],
      severity: 'warning',
    });
  }

  if (tableDirty[0]) {
    statements.push({
      text: `Libere o giro: ${tableDirty[0].summary}.`,
      evidenceRefs: [tableDirty[0].ref],
      severity: 'info',
    });
  }

  // Entregas (Rotas & Entregas): atraso em rota é experiência queimando agora;
  // fila sem entregador é atraso garantido daqui a pouco.
  for (const late of deliveryLate.slice(0, 2)) {
    statements.push({
      text: `Cobre o entregador: ${late.summary}. Avise o cliente.`,
      evidenceRefs: [late.ref],
      severity: 'warning',
    });
  }
  if (deliveryBacklog) {
    statements.push({
      text: `Despache o delivery: ${deliveryBacklog.summary}.`,
      evidenceRefs: [deliveryBacklog.ref],
      severity: 'warning',
    });
  }

  // Memória temporal (Fase 8-A): antecipação vem antes do "sob controle".
  if (forecast) {
    statements.push({
      text: `Prepare o salão: ${forecast.summary}.`,
      evidenceRefs: [forecast.ref],
      severity: 'warning',
    });
  }

  if (patternDeviation) {
    statements.push({
      text: `Fora do padrão: ${patternDeviation.summary}. Reforce salão e produção.`,
      evidenceRefs: [patternDeviation.ref],
      severity: 'warning',
    });
  }

  // Memória episódica (Fase 9): "isso lembra aquele dia" — a IA raciocina por
  // analogia com um caso passado parecido (o guard valida o episode:).
  if (memories[0]) {
    statements.push({
      text: memories[0].summary,
      evidenceRefs: [memories[0].ref],
      severity: 'info',
    });
  }

  // CRM (Degrau 4): cliente VIP/recorrente chegando — a recepção se prepara.
  for (const c of customers.slice(0, 2)) {
    statements.push({
      text: `Recepção: ${c.summary}`,
      evidenceRefs: [c.ref],
      severity: 'info',
    });
  }

  // Estoque (Degrau 4): risco de ruptura antes do turno — entra como aviso
  // (a compra é decisão sua; o financeiro nunca vira ação automática).
  for (const s of stock.slice(0, 2)) {
    statements.push({
      text: `Estoque: ${s.summary}`,
      evidenceRefs: [s.ref],
      severity: 'warning',
    });
  }

  // Estratégico (Degrau 4): engenharia de cardápio entra só quando não há nada
  // crítico — o urgente do salão sempre vem antes do conselho de menu.
  const hasCritical = statements.some((s) => s.severity === 'critical');
  if (menu[0] && !hasCritical) {
    statements.push({
      text: `Cardápio: ${menu[0].summary}`,
      evidenceRefs: [menu[0].ref],
      severity: 'info',
    });
  }

  // Consolidação: um padrão observacional recorrente no histórico. É contexto
  // de fundo, não prova causal, e só entra na calmaria.
  if (hypotheses[0] && !hasCritical) {
    statements.push({
      text: hypotheses[0].summary,
      evidenceRefs: [hypotheses[0].ref],
      severity: 'info',
    });
  }

  if (statements.length === 0 && loadRef) {
    statements.push({
      text: `Operação sob controle. ${loadRef.summary}.`,
      evidenceRefs: [loadRef.ref],
      severity: 'info',
    });
  }

  return statements;
}

/**
 * Loop de raciocínio operacional (Fase 6): observar → recuperar evidência →
 * recomendar → GUARD → registrar decisão. Só recomenda; humano decide.
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly evidenceService: EvidenceService,
    private readonly llm: ProviderComposer,
    private readonly learning: LearningService,
    private readonly bandit: BanditService,
    private readonly actions: ActionService,
    private readonly calibration: CalibrationService,
  ) {}

  async briefing(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<Briefing> {
    const [{ riskLevel, evidence }, learningProfile, calibrationNote] =
      await Promise.all([
        this.evidenceService.gather(tenantId, branchId, now),
        this.learning.profile(tenantId, branchId),
        this.calibration.note(tenantId, branchId, now).catch(() => null),
      ]);

    // O provider selecionado (se habilitado) redige a partir da evidência +
    // AUTOAVALIAÇÃO (a IA admite onde não confia); senão, determinístico. Em
    // ambos os casos a saída passa pelo MESMO guard.
    const learningContext = [
      this.learning.promptContext(learningProfile),
      calibrationNote,
    ]
      .filter(Boolean)
      .join(' ');
    let source: 'llm' | 'deterministic' = 'deterministic';
    let candidates: Statement[] | null = null;
    if (this.llm.enabled) {
      candidates = await this.llm.compose(
        evidence,
        riskLevel,
        learningContext,
        {
          tenantId,
          branchId,
        },
      );
      if (candidates && candidates.length > 0) source = 'llm';
    }
    if (!candidates || candidates.length === 0) {
      candidates = composeStatements(evidence, riskLevel);
      source = 'deterministic';
    }

    // Depois de `source` fechar, e nao antes: quando o provedor responde mas
    // devolve zero frases, `source` volta para determinístico aqui em cima — e
    // um estado calculado antes diria "llm" para uma tela em fallback.
    const engine = this.engineState(source, { tenantId, branchId });

    const guarded = guardStatements(candidates, evidence);

    // Aprendizado aplicado APÓS o guard: re-ranking por aceitação humana,
    // auditável (os ajustes ficam gravados na própria decisão).
    const applied = this.learning.applyLearning(
      guarded.grounded,
      learningProfile,
    );

    // Passo 2 (atribuição de crédito): o BANDIT reordena por crédito medido de
    // verdade (feedback granular + desfecho), tipo × contexto — criticals na
    // frente. É o que substitui o palpite heurístico por aprendizado real.
    const ranked = await this.bandit.reorder(
      tenantId,
      branchId,
      applied.statements,
      now,
    );
    const finalStatements = ranked.statements;
    const adjustments = ranked.note
      ? [...applied.adjustments, ranked.note]
      : applied.adjustments;

    // Passo 1 (economia de decisão): o display é sempre fresco, mas uma DECISÃO
    // nova só nasce quando a situação muda (hash estrutural). Poll repetido num
    // salão estático reaproveita o mesmo decisionId — não infla log nem viesa o
    // aprendizado. Materializa ações só na decisão nova (e já eram dedupadas).
    const evidenceHash = evidenceSignatureHash(riskLevel, evidence);
    const prior = await this.prisma.aiDecisionLog
      .findFirst({
        where: { tenantId, branchId, decisionType: 'operational_briefing' },
        orderBy: { createdAt: 'desc' },
        select: { id: true, createdAt: true, decisionData: true },
      })
      .catch(() => null);
    const priorHash =
      prior?.decisionData && typeof prior.decisionData === 'object'
        ? (prior.decisionData as { evidenceHash?: string }).evidenceHash
        : undefined;

    let decisionId: string;
    if (
      prior &&
      canReuseDecision(
        { id: prior.id, evidenceHash: priorHash, createdAt: prior.createdAt },
        evidenceHash,
        now,
      )
    ) {
      decisionId = prior.id;
    } else {
      decisionId = await this.logDecision(tenantId, branchId, {
        source,
        riskLevel,
        evidenceHash,
        evidence,
        grounded: finalStatements,
        refused: guarded.refused,
        refusedAll: guarded.refusedAll,
        learning: {
          adjustments,
          promptContextUsed: Boolean(learningContext),
          memorySize: learningProfile.memorySize,
          banditReordered: ranked.moved,
        },
      });

      // Fase 8-C: afirmações com ação mapeável viram AiRecommendation
      // executável (catálogo fechado, dedupe, expira em 15min). Nunca bloqueia.
      await this.actions.materializeFromBriefing(
        tenantId,
        branchId,
        decisionId,
        finalStatements,
        evidence,
        now,
      );
    }

    return {
      decisionId,
      riskLevel,
      generatedAt: now,
      source,
      engine,
      evidenceCount: evidence.length,
      recommendations: finalStatements,
      refused: guarded.refused,
      refusedAll: guarded.refusedAll,
    };
  }

  /**
   * O ESTADO DO MOTOR EM UMA FRASE QUE SE PODE AGIR.
   *
   * Tres situacoes que a tela antiga confundia numa so:
   *  - servidor sem provedor → `misconfigured`, conserta-se no deploy;
   *  - provedor configurado e caiu → o codigo real da ultima queda;
   *  - provedor configurado e nunca chamado nesta filial → sem motivo, porque
   *    inventar um seria pior do que dizer que ainda nao houve leitura.
   */
  private engineState(
    source: 'llm' | 'deterministic',
    context: { tenantId: string; branchId: string },
  ): BriefingEngine {
    const configured = this.llm.enabled;
    if (source === 'llm') {
      return {
        configured,
        reasonCode: null,
        reasonShort: null,
        reason: null,
        fix: null,
        since: null,
      };
    }
    const failure = configured ? this.llm.lastFailure(context) : null;
    const code: AiProviderErrorCode | null = configured
      ? (failure?.code ?? null)
      : 'misconfigured';
    return {
      configured,
      reasonCode: code,
      reasonShort: code ? MOTIVO_CURTO[code] : null,
      reason: code ? MOTIVO_DO_FALLBACK[code] : null,
      fix: code ? ONDE_CONSERTAR[code] : null,
      since: failure?.at ?? null,
    };
  }

  private async logDecision(
    tenantId: string,
    branchId: string,
    data: Record<string, unknown>,
  ): Promise<string> {
    // AiDecisionLog é dataset/observabilidade (alimenta a Fase 7 de feedback).
    const log = await this.prisma.aiDecisionLog.create({
      data: {
        tenantId,
        branchId,
        decisionType: 'operational_briefing',
        decisionData: data as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    return log.id;
  }
}
