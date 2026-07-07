import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { EvidenceService } from '../retrieval/evidence.service';
import { ForecastService } from '../patterns/forecast.service';
import { ForecastAccuracyService } from '../patterns/forecast-accuracy.service';
import { PatternService } from '../patterns/pattern.service';
import { FeedbackService } from '../feedback/feedback.service';
import { ActionService } from '../actions/action.service';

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

const MAX_TOOL_ROUNDS = 4;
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
];

const SYSTEM_PROMPT =
  'Você é o Cérebro Operacional de um restaurante, conversando com o gestor. ' +
  'REGRA ABSOLUTA: só afirme o que as FERRAMENTAS retornam — nunca invente ' +
  'números, mesas ou fatos. Sempre que possível, cite os refs que sustentam a ' +
  'resposta (ex.: "Mesa 8 (table:abc)"). Se as ferramentas não trouxerem o dado, ' +
  'diga com honestidade que não há evidência. Você é SOMENTE LEITURA: se pedirem ' +
  'para executar algo, verifique em get_pending_actions se há uma ação aplicável ' +
  'e diga ao gestor para aplicá-la com 1 clique — você não executa nada. ' +
  'Responda em português do Brasil, curto, direto e acionável.';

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
    const runTool = async (name: string): Promise<unknown> => {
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
        default:
          return { error: 'ferramenta desconhecida' };
      }
    };

    const startedAt = Date.now();
    let answer: string;
    let source: 'llm' | 'deterministic';
    let inputTokens = 0;
    let outputTokens = 0;

    if (this.client) {
      try {
        const result = await this.runLlm(question, history, runTool);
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

  /** Loop de tool-use do Claude, limitado a poucas rodadas. */
  private async runLlm(
    question: string,
    history: ChatMessage[],
    runTool: (name: string) => Promise<unknown>,
  ): Promise<{ answer: string; inputTokens: number; outputTokens: number }> {
    const client = this.client as Anthropic;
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
      const response = await client.messages.create({
        model: this.model,
        max_tokens: 900,
        system: SYSTEM_PROMPT,
        tools: TOOLS,
        messages,
      });
      inputTokens += response.usage?.input_tokens ?? 0;
      outputTokens += response.usage?.output_tokens ?? 0;

      const toolUses = response.content.filter(
        (block): block is Anthropic.ToolUseBlock => block.type === 'tool_use',
      );

      if (toolUses.length === 0 || response.stop_reason !== 'tool_use') {
        const text = response.content
          .map((block) => (block.type === 'text' ? block.text : ''))
          .join('')
          .trim();
        return {
          answer: text || 'Não consegui formular uma resposta.',
          inputTokens,
          outputTokens,
        };
      }

      messages.push({ role: 'assistant', content: response.content });
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const toolUse of toolUses) {
        const output = await runTool(toolUse.name);
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolUse.id,
          content: JSON.stringify(output),
        });
      }
      messages.push({ role: 'user', content: toolResults });
    }

    // Estourou as rodadas: pede um fechamento textual sem mais ferramentas.
    const final = await client.messages.create({
      model: this.model,
      max_tokens: 600,
      system: SYSTEM_PROMPT,
      messages: [
        ...messages,
        { role: 'user', content: 'Responda agora com base no que já coletou.' },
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
        const inputUsd = (entry.inputTokens / 1_000_000) * 3;
        const outputUsd = (entry.outputTokens / 1_000_000) * 15;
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
            costCents: Math.round((inputUsd + outputUsd) * 100),
          },
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Log de chat falhou: ${message}`);
    }
  }
}
