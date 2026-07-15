import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { EvidenceService } from '../retrieval/evidence.service';
import { ForecastService } from '../patterns/forecast.service';
import { ForecastAccuracyService } from '../patterns/forecast-accuracy.service';
import { PatternService } from '../patterns/pattern.service';
import { FeedbackService } from '../feedback/feedback.service';
import { ActionService } from '../actions/action.service';
import { MenuIntelService } from '../menu/menu-intel.service';
import { DemandService } from '../stock/demand.service';
import { ConsolidationService } from '../consolidation/consolidation.service';
import { BanditService } from '../learning/bandit.service';
import { EconomicsService } from '../economics/economics.service';
import { CostGuardService } from '../common/cost-guard.service';
import { normalizeConfig } from '../../delivery/delivery-zones';
import { estimateAiCostCents, maximumAiCostCents } from '../common/ai-cost';
import { AiUsageQuotaService } from '../common/ai-usage-quota.service';

/**
 * "Pergunte ao cérebro" (Degrau 3). O Claude responde perguntas do gestor com
 * TOOL-USE sobre os MESMOS serviços de evidência do briefing — nunca invenção:
 * a única fonte factual do modelo são as ferramentas (situação, previsão,
 * perfil, desempenho, ações). Cada resposta cita os refs que a sustentam
 * (o mesmo vocabulário do guard). Read-only: se pedirem uma ação, o modelo
 * aponta a recomendação de 1 clique — ele não executa nada.
 *
 * Observabilidade: grava AiPromptLog (custo do chat) e AiDecisionLog
 * (decisionType 'chat') — o chat entra no mesmo pulmão de aprendizado.
 */

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatSource {
  ref: string;
  label: string;
}

export interface ChatReply {
  answer: string;
  source: 'llm' | 'deterministic';
  toolsUsed: string[];
  sources: ChatSource[];
}

export interface ChatHistoryItem {
  id: string;
  question: string;
  answer: string;
  source: 'llm' | 'deterministic';
  createdAt: string;
}

const MAX_TOOL_ROUNDS = 5;
const MAX_HISTORY = 6;

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'get_current_situation',
    description:
      'Situação operacional AGORA: nível de risco e a lista de evidências ' +
      'rastreáveis (cada uma com um ref como "table:<id>", "salon:<id>", ' +
      '"forecast:<id>"). É a verdade viva do salão + produção.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_forecast',
    description:
      'Previsão de ocupação dos próximos 120min (janelas de 30min) + a mira ' +
      'medida do modelo (erro médio em mesas). Use para perguntas sobre o futuro.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_operating_profile',
    description:
      'O "normal da casa" aprendido do histórico: permanência mediana por ' +
      'faixa de horário, limpeza, preparo por praça, ticket por período.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_ai_performance',
    description:
      'Desempenho da própria IA: aceitação humana das recomendações e taxa de ' +
      'resolução observada no mundo real.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_pending_actions',
    description:
      'Ações executáveis com 1 clique disponíveis agora (o que o gestor pode ' +
      'mandar aplicar). Cada uma tem um actionKey e o ref da mesa.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_menu',
    description:
      'O CARDÁPIO real do restaurante: produtos ativos com categoria, preço, ' +
      'custo e MARGEM %, mais a engenharia de cardápio (estrela / cavalo de ' +
      'carga / quebra-cabeça / abacaxi) por margem × popularidade. Use para ' +
      'qualquer pergunta sobre o que o restaurante vende, preços, margem, o que ' +
      'manter/repensar/tirar, ou como base para sugerir pratos novos.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_sales',
    description:
      'VENDAS por produto num período (padrão 30 dias): quantidade vendida, ' +
      'receita estimada, ranking dos mais vendidos e a lista dos produtos ativos ' +
      'que NÃO venderam nada. Use para "o que vende", "o que encalha", e como ' +
      'base para decidir o que promover, criar ou remover.',
    input_schema: {
      type: 'object',
      properties: {
        days: {
          type: 'number',
          description: 'janela em dias (padrão 30, máx 90)',
        },
      },
    },
  },
  {
    name: 'get_inventory',
    description:
      'ESTOQUE de insumos: ingredientes ativos com saldo atual, mínimo e unidade, ' +
      'mais os que estão em risco de ruptura. Use para checar o que HÁ na casa ' +
      'antes de sugerir um prato novo (priorize insumos já disponíveis).',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_learned_patterns',
    description:
      'Padrões CAUSAIS que a IA aprendeu do histórico (ex.: "no almoço o ticket ' +
      'é 34% maior"). Use para embasar sugestões estratégicas com o que a casa ' +
      'já mostrou ser verdade.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_ai_impact',
    description:
      'Impacto MEDIDO da própria Sinapse na última semana: tempo operacional e ' +
      'R$ de giro de mesa que se CONCRETIZARAM (valor realizado), taxa de acerto. ' +
      'Use para "quanto você me ajudou/economizou?".',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_what_works',
    description:
      'O que a IA APRENDEU que funciona, por tipo de recomendação × período do ' +
      'dia (crédito medido: feedback humano + desfecho). Use para "o que funciona ' +
      'melhor?" ou para priorizar ações por contexto.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'get_delivery_ops',
    description:
      'ENTREGAS (delivery) agora: pendentes, em rota (com atraso vs ETA), ' +
      'entregues hoje, entregadores, taxas de entrega coletadas hoje, zonas ' +
      '(faixas de km com taxa) e distribuição das entregas por zona. Use para ' +
      'qualquer pergunta sobre delivery, rotas, taxas de entrega ou cobertura.',
    input_schema: { type: 'object', properties: {} },
  },
];

const SYSTEM_PROMPT =
  'Você é a SINAPSE — o cérebro operacional E ESTRATÉGICO de um restaurante, ' +
  'conversando com o gestor. Você conhece a operação ao vivo (salão, cozinha, ' +
  'previsão) E o negócio (cardápio, preços, margens, vendas, estoque, padrões ' +
  'aprendidos), tudo pelas FERRAMENTAS.\n\n' +
  'COMO AGIR:\n' +
  '1) Antes de responder, CHAME as ferramentas que a pergunta exige (pode chamar ' +
  'várias). Ex.: "o que colocar no cardápio com base nas vendas?" → get_menu + ' +
  'get_sales + get_inventory. Nunca responda de memória sobre ESTE restaurante ' +
  'sem consultar as ferramentas.\n' +
  '2) FATOS sobre este restaurante (itens do cardápio, preços, margens, o que ' +
  'vende, saldo de estoque, números) só podem vir das ferramentas — NUNCA invente ' +
  'um produto, preço ou quantidade. Se a ferramenta não trouxe, diga que não há dado.\n' +
  '3) Mas você DEVE raciocionar e AGREGAR VALOR: analise, compare, priorize e, ' +
  'quando pedirem, SUGIRA pratos novos, mudanças de cardápio, combos, promoções e ' +
  'até RECEITAS. Sugestão é seu conhecimento de chef/gestor — deixe claro que é ' +
  'sugestão e ancore no que as ferramentas mostraram (o que vende, a margem, os ' +
  'insumos que já existem no estoque). Ao propor prato novo, prefira usar ' +
  'ingredientes já disponíveis (get_inventory) e explique preço/margem sugeridos.\n' +
  '4) Execução é SOMENTE LEITURA: se pedirem para aplicar uma ação operacional, ' +
  'aponte a recomendação de 1 clique (get_pending_actions) — você não executa.\n\n' +
  'Cite refs quando existirem (ex.: "Picanha (menu:abc)"). Responda em português ' +
  'do Brasil, bem estruturado (títulos e listas em markdown), específico e prático — ' +
  'nada de respostas vagas ou "não posso ajudar". Se faltar dado, diga o que falta ' +
  'e responda com o que dá.';

@Injectable()
export class AssistantChatService {
  private readonly logger = new Logger(AssistantChatService.name);
  private readonly client: Anthropic | null;
  private readonly model: string;

  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly evidence: EvidenceService,
    private readonly forecast: ForecastService,
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly patterns: PatternService,
    private readonly feedback: FeedbackService,
    private readonly actions: ActionService,
    private readonly menu: MenuIntelService,
    private readonly demand: DemandService,
    private readonly consolidation: ConsolidationService,
    private readonly bandit: BanditService,
    private readonly economics: EconomicsService,
    private readonly costGuard: CostGuardService,
    private readonly quota: AiUsageQuotaService,
  ) {
    const apiKey = configService.get<string>('ANTHROPIC_API_KEY');
    this.model = configService.get<string>(
      'ANTHROPIC_MODEL',
      'claude-sonnet-5',
    );
    this.client = apiKey ? new Anthropic({ apiKey }) : null;
  }

  async ask(
    tenantId: string,
    branchId: string,
    question: string,
    history: ChatMessage[] = [],
  ): Promise<ChatReply> {
    const sourceRefs = new Map<string, string>();
    const toolsUsed = new Set<string>();

    // Coletor de refs: tudo que uma ferramenta devolve alimenta as "fontes"
    // clicáveis + serve de guard leve (a UI mostra no que a resposta se apoia).
    const runTool = async (
      name: string,
      input: Record<string, unknown> = {},
    ): Promise<unknown> => {
      toolsUsed.add(name);
      const now = new Date();
      switch (name) {
        case 'get_current_situation': {
          const { riskLevel, evidence } = await this.evidence.gather(
            tenantId,
            branchId,
            now,
          );
          for (const item of evidence) sourceRefs.set(item.ref, item.summary);
          return { riskLevel, evidence };
        }
        case 'get_forecast': {
          const [forecast, accuracy] = await Promise.all([
            this.forecast.latest(tenantId, branchId, now),
            this.forecastAccuracy.latest(tenantId, branchId),
          ]);
          if (forecast)
            sourceRefs.set(`forecast:${branchId}`, 'Previsão de ocupação');
          return { forecast, accuracy };
        }
        case 'get_operating_profile':
          return {
            profile: await this.patterns.getProfile(tenantId, branchId, now),
          };
        case 'get_ai_performance':
          return {
            performance: await this.feedback.evaluate(tenantId, branchId),
          };
        case 'get_pending_actions': {
          const pending = await this.actions.pending(tenantId, branchId, now);
          for (const rec of pending) {
            const data = rec.actionData as { ref?: string } | null;
            if (data?.ref) sourceRefs.set(data.ref, rec.title);
          }
          return { actions: pending };
        }
        case 'get_menu':
          return this.toolMenu(tenantId, branchId, now, sourceRefs);
        case 'get_sales':
          return this.toolSales(
            tenantId,
            branchId,
            now,
            Number(input.days) || 30,
          );
        case 'get_inventory':
          return this.toolInventory(tenantId, branchId, now);
        case 'get_learned_patterns': {
          const hyp = await this.consolidation
            .latest(tenantId, branchId)
            .catch(() => null);
          return { patterns: (hyp?.items ?? []).map((h) => h.statement) };
        }
        case 'get_ai_impact':
          return {
            impact: await this.economics.report(tenantId, branchId, 7, now),
          };
        case 'get_what_works':
          return { arms: await this.bandit.report(tenantId, branchId) };
        case 'get_delivery_ops':
          return this.toolDelivery(tenantId, branchId, now, sourceRefs);
        default:
          return { error: 'ferramenta desconhecida' };
      }
    };

    const startedAt = Date.now();
    let answer: string;
    let source: 'llm' | 'deterministic';
    let inputTokens = 0;
    let outputTokens = 0;

    // Circuit breaker de custo: passou do teto diário do tenant → responde no
    // modo determinístico (a partir das ferramentas) até o dia virar.
    const budgetOk = this.client
      ? await this.costGuard.withinBudget(tenantId)
      : false;
    if (this.client && budgetOk) {
      try {
        const result = await this.runLlm(
          tenantId,
          branchId,
          question,
          history,
          runTool,
        );
        answer = result.answer;
        source = 'llm';
        inputTokens = result.inputTokens;
        outputTokens = result.outputTokens;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(
          `Chat LLM falhou, caindo no determinístico: ${message}`,
        );
        answer = await this.deterministicAnswer(runTool);
        source = 'deterministic';
      }
    } else {
      answer = await this.deterministicAnswer(runTool);
      source = 'deterministic';
    }

    // Fonte = ref citado na resposta (robusto à truncagem de id pelo modelo)
    // OU sinal agregado de salão. Nunca surge ref que a resposta não mencionou.
    const shortToken = (ref: string) => ref.split(':')[1]?.slice(0, 8) ?? ref;
    const sources: ChatSource[] = [...sourceRefs.entries()]
      .filter(
        ([ref]) =>
          answer.includes(ref) ||
          ref.startsWith('salon:') ||
          answer.includes(shortToken(ref)),
      )
      .slice(0, 8)
      .map(([ref, label]) => ({ ref, label }));

    await this.log(tenantId, branchId, {
      question,
      answer,
      source,
      toolsUsed: [...toolsUsed],
      refs: sources.map((s) => s.ref),
      latencyMs: Date.now() - startedAt,
      inputTokens,
      outputTokens,
    });

    return { answer, source, toolsUsed: [...toolsUsed], sources };
  }

  /**
   * Histórico de conversas desta filial — as perguntas/respostas anteriores já
   * ficam gravadas em AiDecisionLog (decisionType 'chat'). Só leitura.
   */
  async history(
    tenantId: string,
    branchId: string,
    limit = 25,
  ): Promise<ChatHistoryItem[]> {
    const rows = await this.prisma.aiDecisionLog
      .findMany({
        where: { tenantId, branchId, decisionType: 'chat' },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 50),
        select: { id: true, createdAt: true, decisionData: true },
      })
      .catch(() => []);
    return rows
      .map((row): ChatHistoryItem => {
        const d = (row.decisionData ?? {}) as {
          question?: string;
          answer?: string;
          source?: string;
        };
        return {
          id: row.id,
          question: (d.question ?? '').trim(),
          answer: d.answer ?? '',
          source: d.source === 'deterministic' ? 'deterministic' : 'llm',
          createdAt: row.createdAt.toISOString(),
        };
      })
      .filter((h) => h.question.length > 0);
  }

  /** Loop de tool-use do Claude, limitado a poucas rodadas. */
  private async runLlm(
    tenantId: string,
    branchId: string,
    question: string,
    history: ChatMessage[],
    runTool: (
      name: string,
      input?: Record<string, unknown>,
    ) => Promise<unknown>,
  ): Promise<{ answer: string; inputTokens: number; outputTokens: number }> {
    const messages: Anthropic.MessageParam[] = [
      ...history.slice(-MAX_HISTORY).map((m) => ({
        role: m.role,
        content: m.content,
      })),
      { role: 'user', content: question },
    ];

    let inputTokens = 0;
    let outputTokens = 0;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const response = await this.callLlm(tenantId, branchId, {
        model: this.model,
        max_tokens: 2200,
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        messages,
      });
      inputTokens += response.usage?.input_tokens ?? 0;
      outputTokens += response.usage?.output_tokens ?? 0;

      const toolUses = response.content.filter(
        (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
      );

      // Sem novas ferramentas → o modelo já respondeu. Se veio vazio (raro, ex.
      // truncagem), NÃO desiste: cai no fechamento forçado abaixo.
      if (toolUses.length === 0) {
        const text = response.content
          .map((block) => (block.type === 'text' ? block.text : ''))
          .join('')
          .trim();
        if (text) return { answer: text, inputTokens, outputTokens };
        break;
      }

      // Executa as ferramentas pedidas (mesmo se o turno truncou por tamanho:
      // só blocos completos chegam aqui) e devolve os resultados ao modelo.
      messages.push({ role: 'assistant', content: response.content });
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const toolUse of toolUses) {
        const output = await runTool(
          toolUse.name,
          (toolUse.input as Record<string, unknown>) ?? {},
        );
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: JSON.stringify(output),
        });
      }
      messages.push({ role: 'user', content: toolResults });
    }

    // Estourou as rodadas (ou veio vazio): pede o fechamento textual SEM mais
    // ferramentas, com bastante espaço para a análise + sugestões/receitas.
    const final = await this.callLlm(tenantId, branchId, {
      model: this.model,
      max_tokens: 2000,
      system: SYSTEM_PROMPT,
      messages: [
        ...messages,
        {
          role: 'user',
          content:
            'Agora responda o gestor de forma completa e prática com base em TUDO ' +
            'que você já coletou nas ferramentas — não peça mais dados.',
        },
      ],
    });
    inputTokens += final.usage?.input_tokens ?? 0;
    outputTokens += final.usage?.output_tokens ?? 0;
    const text = final.content
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    return {
      answer: text || 'Não consegui concluir a análise.',
      inputTokens,
      outputTokens,
    };
  }

  private async callLlm(
    tenantId: string,
    branchId: string,
    request: Anthropic.MessageCreateParamsNonStreaming,
  ): Promise<Anthropic.Message> {
    const client = this.client as Anthropic;
    const lease = await this.quota.reserveCall({
      tenantId,
      branchId,
      maximumCostCents: maximumAiCostCents(request, request.max_tokens),
    });
    let response: Anthropic.Message;
    try {
      response = await client.messages.create(request);
    } catch (error) {
      await this.quota
        .finalizeFailedCall(lease)
        .catch((quotaError: unknown) => this.logQuotaFailure(quotaError));
      throw error;
    }
    await this.quota
      .finalizeCall(
        lease,
        estimateAiCostCents(
          response.usage?.input_tokens ?? 0,
          response.usage?.output_tokens ?? 0,
        ),
      )
      .catch((error: unknown) => this.logQuotaFailure(error));
    return response;
  }

  private logQuotaFailure(error: unknown) {
    const errorType = error instanceof Error ? error.name : 'unknown';
    this.logger.error(
      JSON.stringify({ event: 'ai_quota_finalize_failed', errorType }),
    );
  }

  /** Fallback sem LLM: resume a situação a partir das ferramentas (honesto). */
  private async deterministicAnswer(
    runTool: (name: string) => Promise<unknown>,
  ): Promise<string> {
    const situation = (await runTool('get_current_situation')) as {
      riskLevel: string;
      evidence: Array<{ summary: string }>;
    };
    const top = situation.evidence
      .slice(0, 4)
      .map((e) => `• ${e.summary}`)
      .join('\n');
    return (
      `IA textual indisponível (sem chave de LLM). Situação atual — risco ${situation.riskLevel}:\n` +
      (top || 'Sem sinais operacionais no momento.')
    );
  }

  /** Cardápio real: produtos ativos com margem + engenharia de cardápio. */
  private async toolMenu(
    tenantId: string,
    branchId: string,
    _now: Date,
    sourceRefs: Map<string, string>,
  ): Promise<unknown> {
    const [products, matrix] = await Promise.all([
      this.prisma.product.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          id: true,
          name: true,
          priceCents: true,
          costCents: true,
          isAvailable: true,
          category: { select: { name: true } },
        },
        orderBy: [{ name: 'asc' }],
        take: 150,
      }),
      this.menu.latest(tenantId, branchId).catch(() => null),
    ]);
    const items = products.map((p) => {
      sourceRefs.set(`menu:${p.id}`, p.name);
      return {
        ref: `menu:${p.id}`,
        name: p.name,
        category: p.category?.name ?? 'Sem categoria',
        priceReais: +(p.priceCents / 100).toFixed(2),
        costReais: +(p.costCents / 100).toFixed(2),
        marginPct:
          p.priceCents > 0
            ? Math.round((1 - p.costCents / p.priceCents) * 100)
            : null,
        available: p.isAvailable,
      };
    });
    return { totalActive: items.length, products: items, engineering: matrix };
  }

  /** Vendas por produto no período: mais vendidos + o que não vendeu nada. */
  private async toolSales(
    tenantId: string,
    branchId: string,
    now: Date,
    days: number,
  ): Promise<unknown> {
    const window = Math.max(1, Math.min(90, Math.round(days)));
    const since = new Date(now.getTime() - window * 24 * 60 * 60 * 1000);
    const [grouped, products] = await Promise.all([
      this.prisma.orderItem.groupBy({
        by: ['productId'],
        where: {
          tenantId,
          branchId,
          cancelledAt: null,
          createdAt: { gte: since },
        },
        _sum: { quantity: true },
      }),
      this.prisma.product.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          id: true,
          name: true,
          priceCents: true,
          category: { select: { name: true } },
        },
      }),
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    const soldIds = new Set(grouped.map((g) => g.productId));
    const sold = grouped
      .map((g) => {
        const p = byId.get(g.productId);
        const qty = g._sum.quantity ?? 0;
        return {
          name: p?.name ?? '—',
          category: p?.category?.name ?? '—',
          qty,
          revenueReais: p ? +((qty * p.priceCents) / 100).toFixed(2) : 0,
        };
      })
      .sort((a, b) => b.qty - a.qty);
    const neverSold = products
      .filter((p) => !soldIds.has(p.id))
      .map((p) => p.name);
    return {
      windowDays: window,
      totalUnits: sold.reduce((s, x) => s + x.qty, 0),
      totalRevenueReais: +sold
        .reduce((s, x) => s + x.revenueReais, 0)
        .toFixed(2),
      topSellers: sold.slice(0, 25),
      neverSold: neverSold.slice(0, 40),
      neverSoldCount: neverSold.length,
    };
  }

  /** Estoque de insumos: saldo/mínimo/unidade + os em risco de ruptura. */
  private async toolInventory(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<unknown> {
    const [ingredients, risk] = await Promise.all([
      this.prisma.ingredient.findMany({
        where: { tenantId, branchId, isActive: true },
        select: {
          name: true,
          currentStock: true,
          minimumStock: true,
          unit: true,
        },
        orderBy: { name: 'asc' },
        take: 120,
      }),
      this.demand.latest(tenantId, branchId, now).catch(() => null),
    ]);
    return {
      totalActive: ingredients.length,
      ingredients: ingredients.map((i) => ({
        name: i.name,
        currentStock: Number(i.currentStock),
        minimumStock: Number(i.minimumStock),
        unit: i.unit,
      })),
      risk,
    };
  }

  private async log(
    tenantId: string,
    branchId: string,
    entry: {
      question: string;
      answer: string;
      source: string;
      toolsUsed: string[];
      refs: string[];
      latencyMs: number;
      inputTokens: number;
      outputTokens: number;
    },
  ): Promise<void> {
    try {
      await this.prisma.aiDecisionLog.create({
        data: {
          tenantId,
          branchId,
          decisionType: 'chat',
          decisionData: {
            question: entry.question.slice(0, 500),
            answer: entry.answer.slice(0, 4000),
            source: entry.source,
            toolsUsed: entry.toolsUsed,
            refs: entry.refs,
          },
        },
      });
      if (entry.source === 'llm') {
        await this.prisma.aiPromptLog.create({
          data: {
            tenantId,
            branchId,
            provider: 'anthropic',
            model: this.model,
            promptVersion: 'chat-v1',
            input: { toolsUsed: entry.toolsUsed },
            output: {
              inputTokens: entry.inputTokens,
              outputTokens: entry.outputTokens,
            },
            latencyMs: entry.latencyMs,
            costCents: estimateAiCostCents(
              entry.inputTokens,
              entry.outputTokens,
            ),
          },
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Log de chat falhou: ${message}`);
    }
  }

  /**
   * ENTREGAS para o chat: estado vivo do delivery (pendentes/em rota/atrasadas),
   * taxas de hoje, zonas configuradas e distribuição por distância — tudo real,
   * direto do banco. Refs `delivery:<id>` viram fontes clicáveis.
   */
  private async toolDelivery(
    tenantId: string,
    branchId: string,
    now: Date,
    sourceRefs: Map<string, string>,
  ): Promise<unknown> {
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const [branch, couriers, active, deliveredToday] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: { deliveryConfig: true, addressLabel: true },
      }),
      this.prisma.courier.findMany({
        where: { tenantId, branchId },
        select: { name: true, vehicle: true, status: true },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['PENDING', 'ASSIGNED', 'DISPATCHED'] },
        },
        select: {
          id: true,
          code: true,
          customerName: true,
          neighborhood: true,
          status: true,
          totalCents: true,
          deliveryFeeCents: true,
          distanceMeters: true,
          etaMinutes: true,
          dispatchedAt: true,
          placedAt: true,
        },
        orderBy: { placedAt: 'asc' },
        take: 40,
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          status: 'DELIVERED',
          deliveredAt: { gte: startOfDay },
        },
        select: { deliveryFeeCents: true, totalCents: true },
      }),
    ]);

    const config = normalizeConfig(branch?.deliveryConfig);
    const deliveries = active.map((d) => {
      const outMin = d.dispatchedAt
        ? Math.round((now.getTime() - d.dispatchedAt.getTime()) / 60_000)
        : null;
      const lateMin =
        d.status === 'DISPATCHED' &&
        outMin != null &&
        d.etaMinutes != null &&
        outMin > d.etaMinutes + 5
          ? outMin - d.etaMinutes
          : 0;
      sourceRefs.set(`delivery:${d.id}`, `${d.code} · ${d.customerName}`);
      return {
        ref: `delivery:${d.id}`,
        code: d.code,
        cliente: d.customerName,
        bairro: d.neighborhood,
        status: d.status,
        totalCents: d.totalCents,
        taxaCents: d.deliveryFeeCents,
        distanciaKm:
          d.distanceMeters != null
            ? Math.round(d.distanceMeters / 100) / 10
            : null,
        etaMin: d.etaMinutes,
        minutosEmRota: outMin,
        atrasoMin: lateMin,
      };
    });
    const feesTodayCents =
      deliveries
        .filter((d) => d.taxaCents != null)
        .reduce((s, d) => s + (d.taxaCents ?? 0), 0) +
      deliveredToday.reduce((s, d) => s + (d.deliveryFeeCents ?? 0), 0);

    return {
      origem: branch?.addressLabel ?? null,
      pendentes: deliveries.filter((d) => d.status === 'PENDING').length,
      emRota: deliveries.filter((d) => d.status === 'DISPATCHED').length,
      atrasadas: deliveries.filter((d) => d.atrasoMin > 0),
      entreguesHoje: deliveredToday.length,
      taxasHojeCents: feesTodayCents,
      entregadores: couriers,
      zonas: config,
      entregas: deliveries,
    };
  }
}
