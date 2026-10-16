import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { AuditLogService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { redactAiText } from '../common/ai-privacy';
import type { ChatMessage, ChatReply } from './assistant-chat.service';
import type { AiChatAction } from '@prisma/client';
import { parseChatClarification } from './chat-clarification';
import { validateRestaurantMemoryText } from '../memory/restaurant-memory.service';
import {
  RESTAURANT_MEMORY_KINDS,
  RESTAURANT_MEMORY_SCOPES,
} from '../memory/restaurant-memory.dto';
import type { StructuredChatClaim } from './chat-claims';
import {
  PREVIEW_CARD_PREFIX,
  toCard,
  type ChatActionCard,
} from '../chat-actions/chat-action.service';
import { chatDeepDeadlineMs } from './chat-execution.policy';
import {
  orderedContextRows,
  parseConversationMemory,
  renderConversationMemory,
  rowsAfterSummary,
} from './chat-conversation-summary';
import { parseStoredCharts, type ChatChart } from './chat-charts';
import { parseStoredPlaces, type ChatPlace } from './chat-places';
import {
  chatRequestPhase,
  parseChatProgress,
  type ChatProgressSnapshot,
} from './chat-progress';

/** Uma mensagem da conversa reaberta; a da Sinapse traz o que a tela mostrou. */
export type ChatHistoryMessage = ChatMessage &
  Readonly<{
    id: string;
    createdAt: string;
    actions?: ChatActionCard[];
    source?: ChatReply['source'];
    sources?: ChatReply['sources'];
    claims?: ChatReply['claims'];
    followUps?: readonly string[];
    /** Os graficos que a resposta mostrou (gravados com ela). */
    charts?: readonly ChatChart[];
    /** Os lugares que a resposta mostrou no mapa (gravados com ela). */
    places?: readonly ChatPlace[];
    feedbackDecisionId?: string | null;
    clarification?: ChatReply['clarification'];
    memoryProposal?: ChatReply['memoryProposal'];
  }>;

type ChatRow = {
  id: string;
  tenantId: string;
  branchId: string;
  createdByUserId: string;
  title: string;
  requiredPermissions: unknown;
  summary?: unknown;
  summaryThroughMessageId?: string | null;
  summaryUpdatedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

type MessageRow = {
  id: string;
  conversationId: string;
  createdByUserId: string;
  role: string;
  content: string;
  source: string | null;
  metadata: unknown;
  replyToMessageId?: string | null;
  requestStatus?: string | null;
  requestLeaseToken?: string | null;
  requestLeaseExpiresAt?: Date | null;
  createdAt: Date;
};

type ChatPrisma = {
  /** Opcional: harness antigos nao tem a tabela de acoes. */
  aiChatAction?: {
    findMany(args: unknown): Promise<AiChatAction[]>;
  };
  aiChatConversation: {
    upsert(args: unknown): Promise<ChatRow>;
    updateMany(args: unknown): Promise<{ count: number }>;
    findFirst(args: unknown): Promise<ChatRow | null>;
    findMany(args: unknown): Promise<ChatRow[]>;
  };
  aiChatMessage: {
    create(args: unknown): Promise<MessageRow>;
    findFirst(args: unknown): Promise<MessageRow | null>;
    findMany(args: unknown): Promise<MessageRow[]>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
  aiChatConversationShare: {
    upsert(args: unknown): Promise<{ id: string }>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
  aiDecisionLog: {
    create(args: unknown): Promise<{ id: string }>;
  };
  user: {
    findFirst(args: unknown): Promise<PermissionUserRow | null>;
  };
  $transaction<T>(operation: (tx: ChatPrisma) => Promise<T>): Promise<T>;
};

type PermissionUserRow = {
  id: string;
  roles?: Array<{
    role?: { permissions?: Array<{ permission?: { key?: string } }> };
  }>;
};

export type ChatConversationSummary = Readonly<{
  id: string;
  title: string;
  createdByUserId: string;
  shared: boolean;
  createdAt: string;
  updatedAt: string;
  preview: string;
}>;

@Injectable()
export class ChatConversationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async resolveOwnedConversation(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId?: string;
    clientRequestId?: string;
    question: string;
  }): Promise<ChatRow> {
    const db = this.db();
    if (!input.conversationId) {
      if (!input.clientRequestId) {
        throw new BadRequestException('clientRequestId obrigatorio.');
      }
      const permissions = await this.currentPermissionKeys(input);
      if (!permissions.has('report.view')) {
        throw new ForbiddenException({
          code: 'AI_CHAT_PERMISSION_FOOTPRINT_MISMATCH',
          message: 'As permissoes atuais nao permitem criar esta conversa.',
        });
      }
      return db.aiChatConversation.upsert({
        where: {
          tenantId_branchId_createdByUserId_initialRequestId: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            createdByUserId: input.subjectId,
            initialRequestId: input.clientRequestId,
          },
        },
        create: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          createdByUserId: input.subjectId,
          initialRequestId: input.clientRequestId,
          title: titleFromQuestion(input.question),
        },
        update: {},
      });
    }
    const conversation = await db.aiChatConversation.findFirst({
      where: {
        id: input.conversationId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        createdByUserId: input.subjectId,
      },
    });
    if (!conversation) {
      throw new NotFoundException({
        code: 'AI_CHAT_CONVERSATION_NOT_FOUND',
        message: 'Conversa nao encontrada.',
      });
    }
    await this.assertCurrentPermissions(input, conversation);
    return conversation;
  }

  async list(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
  }): Promise<ChatConversationSummary[]> {
    const permissions = await this.currentPermissionKeys(input).catch(
      () => null,
    );
    if (!permissions) return [];
    const db = this.db();
    const rows = await db.aiChatConversation.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        OR: [
          { createdByUserId: input.subjectId },
          {
            shares: {
              some: { sharedWithUserId: input.subjectId, revokedAt: null },
            },
          },
        ],
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
    const readable = rows.filter((row) => hasFootprint(row, permissions));
    const previews = await Promise.all(
      readable.map((row) =>
        db.aiChatMessage.findFirst({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            conversationId: row.id,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      ),
    );
    // Final authorization fence: a role/share revocation or a future answer
    // may have changed the footprint while previews were being fetched.
    const finalPermissions = await this.currentPermissionKeys(input).catch(
      () => null,
    );
    if (!finalPermissions || readable.length === 0) return [];
    const finalRows = await db.aiChatConversation.findMany({
      where: {
        id: { in: readable.map((row) => row.id) },
        tenantId: input.tenantId,
        branchId: input.branchId,
        OR: [
          { createdByUserId: input.subjectId },
          {
            shares: {
              some: { sharedWithUserId: input.subjectId, revokedAt: null },
            },
          },
        ],
      },
    });
    const finalById = new Map(
      finalRows
        .filter((row) => hasFootprint(row, finalPermissions))
        .map((row) => [row.id, row]),
    );
    return readable.flatMap((row, index) => {
      const current = finalById.get(row.id);
      if (!current) return [];
      return [
        {
          id: current.id,
          title: current.title,
          createdByUserId: current.createdByUserId,
          shared: current.createdByUserId !== input.subjectId,
          createdAt: current.createdAt.toISOString(),
          updatedAt: current.updatedAt.toISOString(),
          preview: previews[index]?.content.slice(0, 180) ?? '',
        },
      ];
    });
  }

  async messages(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
  }): Promise<Array<ChatHistoryMessage>> {
    await this.requireReadable(input);
    const rows = await this.db().aiChatMessage.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        conversationId: input.conversationId,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    await this.requireReadable(input);
    // Cartao de acao volta com o estado de AGORA: confirmada depois que a
    // resposta foi gravada, ela aparece confirmada ao reabrir a conversa.
    const actionIds = rows.flatMap((row) => metadataActionIds(row.metadata));
    const liveActions =
      actionIds.length > 0
        ? await (this.db().aiChatAction?.findMany({
            where: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              conversationId: input.conversationId,
              id: { in: actionIds },
            },
          }) ?? [])
        : [];
    const cardById = new Map(
      liveActions.map((action) => [action.id, toCard(action)]),
    );
    return rows
      .filter((row) => row.role === 'USER' || row.role === 'ASSISTANT')
      .map((row): ChatHistoryMessage => {
        // Na ordem em que a resposta mostrou: acao preparada volta com o
        // estado de agora; previa (`plan_dish`) volta como foi gravada.
        const cards = metadataActionEntries(row.metadata)
          .map((entry) =>
            typeof entry === 'string' ? cardById.get(entry) : entry,
          )
          .filter((card): card is ChatActionCard => Boolean(card));
        // A resposta reaberta mostra as mesmas fontes, citacoes e
        // continuacoes de quando chegou: tudo ja estava gravado na linha.
        const reply = row.role === 'ASSISTANT' ? replyFromRow(row) : null;
        return {
          id: row.id,
          role: row.role === 'USER' ? 'user' : 'assistant',
          content: row.content,
          createdAt: row.createdAt.toISOString(),
          ...(reply
            ? {
                source: reply.source,
                sources: reply.sources,
                claims: reply.claims,
                followUps: reply.followUps ?? [],
                ...(reply.charts && reply.charts.length > 0
                  ? { charts: reply.charts }
                  : {}),
                ...(reply.places && reply.places.length > 0
                  ? { places: reply.places }
                  : {}),
                feedbackDecisionId: reply.feedbackDecisionId,
                ...(reply.clarification
                  ? { clarification: reply.clarification }
                  : {}),
                ...(reply.memoryProposal
                  ? { memoryProposal: reply.memoryProposal }
                  : {}),
              }
            : {}),
          ...(cards.length > 0 ? { actions: cards } : {}),
        };
      });
  }

  async context(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
  }): Promise<ChatMessage[]> {
    const conversation = await this.resolveOwnedConversation({
      ...input,
      question: '',
    });
    const rows = orderedContextRows(
      await this.db().aiChatMessage.findMany({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: conversation.id,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
    const summary = parseConversationMemory(conversation.summary);
    const validCursor =
      summary &&
      rows.some((row) => row.id === conversation.summaryThroughMessageId);
    const literal = validCursor
      ? rowsAfterSummary(rows, conversation.summaryThroughMessageId)
      : rows;
    // Saved messages have already crossed the redaction boundary. Reapply it
    // for legacy rows, but never trim or normalize their whitespace again.
    const messages: ChatMessage[] = literal.map((row) => ({
      role: row.role === 'USER' ? 'user' : 'assistant',
      content: redactAiText(row.content),
    }));
    if (summary && validCursor)
      messages.unshift({
        role: 'user',
        content: renderConversationMemory(summary),
      });
    // A newer answer may have widened the permission footprint during this read.
    await this.resolveOwnedConversation({ ...input, question: '' });
    return messages;
  }

  async readSummary(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
  }) {
    const conversation = await this.requireReadable(input);
    const summary = parseConversationMemory(conversation.summary);
    await this.requireReadable(input);
    return {
      summary,
      throughMessageId: summary
        ? (conversation.summaryThroughMessageId ?? null)
        : null,
      updatedAt: summary
        ? (conversation.summaryUpdatedAt?.toISOString() ?? null)
        : null,
    };
  }

  async previousProviderResponseId(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
  }): Promise<string | null> {
    await this.resolveOwnedConversation({ ...input, question: '' });
    const row = await this.db().aiChatMessage.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        conversationId: input.conversationId,
        role: 'ASSISTANT',
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    await this.resolveOwnedConversation({ ...input, question: '' });
    const value = metadataObject(row?.metadata).providerResponseId;
    return typeof value === 'string' &&
      value.length <= 200 &&
      /^[A-Za-z0-9_-]+$/.test(value)
      ? value
      : null;
  }

  async appendUserMessage(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
    clientRequestId: string;
    question: string;
    deadlineAt?: Date;
    attachmentDigest?: string;
  }): Promise<{
    message: MessageRow;
    replay: ChatReply | null;
    requestLeaseToken: string | null;
  }> {
    const db = this.db();
    const now = new Date();
    const requestLeaseToken = randomUUID();
    try {
      const message = await db.aiChatMessage.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: input.conversationId,
          createdByUserId: input.subjectId,
          role: 'USER',
          content: redactAiText(input.question).slice(0, 1_000),
          clientRequestId: input.clientRequestId,
          ...(input.attachmentDigest
            ? { metadata: { attachmentDigest: input.attachmentDigest } }
            : {}),
          requestStatus: 'CLAIMED',
          requestLeaseToken,
          requestLeaseExpiresAt: requestLeaseExpiry(
            now,
            input.deadlineAt,
            this.config?.get<number>('AI_CHAT_DEEP_DEADLINE_MS'),
          ),
        },
      });
      await db.aiChatConversation.updateMany({
        where: {
          id: input.conversationId,
          tenantId: input.tenantId,
          branchId: input.branchId,
          createdByUserId: input.subjectId,
        },
        data: { updatedAt: new Date() },
      });
      return { message, replay: null, requestLeaseToken };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const message = await db.aiChatMessage.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: input.conversationId,
          createdByUserId: input.subjectId,
          clientRequestId: input.clientRequestId,
          role: 'USER',
        },
      });
      if (!message) throw error;
      if (
        message.content !== redactAiText(input.question).slice(0, 1_000) ||
        (metadataObject(message.metadata).attachmentDigest ?? null) !==
          (input.attachmentDigest ?? null)
      ) {
        throw new ConflictException({
          code: 'AI_CHAT_REQUEST_PAYLOAD_MISMATCH',
          message:
            'Este identificador já foi usado para outra pergunta ou outros anexos.',
        });
      }
      const reply = await db.aiChatMessage.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: input.conversationId,
          replyToMessageId: message.id,
          role: 'ASSISTANT',
        },
      });
      if (reply) {
        // A concurrent response can widen the footprint after context was
        // read; reconnects must authorize the persisted result again.
        await this.resolveOwnedConversation({ ...input, question: '' });
        return {
          message,
          replay: replyFromRow(reply),
          requestLeaseToken: null,
        };
      }
      const reclaimed = await db.aiChatMessage.updateMany({
        where: {
          id: message.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: input.conversationId,
          role: 'USER',
          OR: [
            { requestStatus: 'CANCEL_REQUESTED' },
            { requestStatus: 'ABORTED' },
            {
              requestStatus: 'CLAIMED',
              requestLeaseExpiresAt: { lte: now },
            },
          ],
        },
        data: {
          requestStatus: 'CLAIMED',
          requestLeaseToken,
          requestLeaseExpiresAt: requestLeaseExpiry(
            now,
            input.deadlineAt,
            this.config?.get<number>('AI_CHAT_DEEP_DEADLINE_MS'),
          ),
        },
      });
      if (reclaimed.count !== 1) {
        throw new ConflictException({
          code: 'AI_CHAT_REQUEST_IN_PROGRESS',
          message: 'Esta pergunta ainda esta sendo processada.',
        });
      }
      return { message, replay: null, requestLeaseToken };
    }
  }

  async appendAssistantMessage(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
    replyToMessageId: string;
    requestLeaseToken: string;
    reply: ChatReply;
    promptTokens?: number;
    providerResponseId?: string;
    requiredPermissions: readonly string[];
    decisionLog: {
      questionChars: number;
      answerChars: number;
      source: string;
      toolsUsed: string[];
      refs: string[];
      latencyMs: number;
      evidence?: import('./chat-evidence-policy').ChatEvidenceReceipt[];
      memoryContextChars?: number;
    };
  }): Promise<{ message: MessageRow; reply: ChatReply; created: boolean }> {
    const db = this.db();
    const existing = await db.aiChatMessage.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        conversationId: input.conversationId,
        replyToMessageId: input.replyToMessageId,
        role: 'ASSISTANT',
      },
    });
    if (existing) {
      await this.resolveOwnedConversation({ ...input, question: '' });
      return {
        message: existing,
        reply: replyFromRow(existing),
        created: false,
      };
    }
    try {
      return await db.$transaction(async (tx) => {
        const conversation = await tx.aiChatConversation.findFirst({
          where: {
            id: input.conversationId,
            tenantId: input.tenantId,
            branchId: input.branchId,
            createdByUserId: input.subjectId,
          },
        });
        if (!conversation) {
          throw new ConflictException({
            code: 'AI_CHAT_CONVERSATION_SCOPE_LOST',
            message: 'A conversa saiu do escopo autorizado.',
          });
        }
        const currentPermissions = footprintOf(conversation);
        if (!currentPermissions) {
          throw new ForbiddenException({
            code: 'AI_CHAT_PERMISSION_FOOTPRINT_MALFORMED',
            message: 'A conversa nao possui metadados de acesso validos.',
          });
        }
        const requiredPermissions = normalizePermissionFootprint([
          ...currentPermissions,
          ...input.requiredPermissions,
        ]);
        const actor = await tx.user.findFirst({
          where: {
            id: input.subjectId,
            tenantId: input.tenantId,
            branchId: input.branchId,
            status: 'ACTIVE',
          },
          select: permissionUserSelect,
        });
        if (
          !actor ||
          requiredPermissions.some(
            (permission) => !permissionKeysFromUser(actor).has(permission),
          )
        ) {
          throw new ForbiddenException({
            code: 'AI_CHAT_PERMISSION_FOOTPRINT_MISMATCH',
            message: 'As permissoes atuais nao cobrem os dados desta resposta.',
          });
        }
        const permissionsToAppend = requiredPermissions.filter(
          (permission) => !currentPermissions.includes(permission),
        );
        const decision = await tx.aiDecisionLog.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            decidedBy: input.subjectId,
            decisionType: 'chat',
            decisionData: input.decisionLog,
          },
          select: { id: true },
        });
        const reply = {
          ...input.reply,
          feedbackDecisionId: decision.id,
        };
        const message = await tx.aiChatMessage.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            conversationId: input.conversationId,
            createdByUserId: input.subjectId,
            role: 'ASSISTANT',
            // Claims are already bounded by the server before persistence.
            // Keep the rendered answer intact so replay, history and the next
            // provider turn receive exactly the answer that was displayed.
            content: reply.answer,
            source: reply.source,
            replyToMessageId: input.replyToMessageId,
            metadata: {
              ...(Number.isSafeInteger(input.promptTokens) &&
              input.promptTokens! > 0
                ? { promptTokens: input.promptTokens }
                : {}),
              ...(input.providerResponseId
                ? { providerResponseId: input.providerResponseId }
                : {}),
              toolsUsed: reply.toolsUsed,
              sources: reply.sources,
              claims: reply.claims,
              uncertainty: reply.uncertainty,
              feedbackDecisionId: reply.feedbackDecisionId,
              actions: reply.actions ?? [],
              followUps: reply.followUps ?? [],
              charts: reply.charts ?? [],
              places: reply.places ?? [],
              ...(reply.clarification
                ? { clarification: reply.clarification }
                : {}),
              ...(reply.memoryProposal
                ? { memoryProposal: reply.memoryProposal }
                : {}),
            } as unknown as Prisma.InputJsonValue,
          },
        });
        const updated = await tx.aiChatConversation.updateMany({
          where: {
            id: input.conversationId,
            tenantId: input.tenantId,
            branchId: input.branchId,
            createdByUserId: input.subjectId,
          },
          data: {
            updatedAt: new Date(),
            requiredPermissions: { push: permissionsToAppend },
          },
        });
        if (updated.count !== 1) {
          throw new ConflictException({
            code: 'AI_CHAT_CONVERSATION_SCOPE_LOST',
            message: 'A conversa saiu do escopo autorizado.',
          });
        }
        // Commit fence LAST: if deadline/cancellation won while any external
        // or persistence await was in flight, this CAS fails and the whole
        // transaction (decision, answer and footprint) rolls back.
        const claimed = await tx.aiChatMessage.updateMany({
          where: {
            id: input.replyToMessageId,
            tenantId: input.tenantId,
            branchId: input.branchId,
            conversationId: input.conversationId,
            createdByUserId: input.subjectId,
            role: 'USER',
            requestStatus: 'CLAIMED',
            requestLeaseToken: input.requestLeaseToken,
            requestLeaseExpiresAt: { gt: new Date() },
          },
          data: {
            requestStatus: 'COMPLETED',
            requestLeaseToken: null,
            requestLeaseExpiresAt: null,
          },
        });
        if (claimed.count !== 1) {
          throw new ConflictException({
            code: 'AI_CHAT_REQUEST_LEASE_LOST',
            message: 'O processamento desta pergunta perdeu o lease.',
          });
        }
        return { message, reply, created: true };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const message = await db.aiChatMessage.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: input.conversationId,
          replyToMessageId: input.replyToMessageId,
          role: 'ASSISTANT',
        },
      });
      if (!message) throw error;
      await this.resolveOwnedConversation({ ...input, question: '' });
      return { message, reply: replyFromRow(message), created: false };
    }
  }

  /**
   * Andamento ao vivo da pergunta (ver chat-progress.ts). So grava enquanto
   * ESTE processamento segura o lease: uma replica que perdeu a pergunta nao
   * sobrescreve o andamento de quem a retomou.
   */
  async recordProgress(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    clientRequestId: string;
    requestLeaseToken: string;
    progress: ChatProgressSnapshot;
  }) {
    const previous = await this.db().aiChatMessage.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        createdByUserId: input.subjectId,
        clientRequestId: input.clientRequestId,
        role: 'USER',
        requestStatus: 'CLAIMED',
        requestLeaseToken: input.requestLeaseToken,
      },
      select: { metadata: true },
    });
    return this.db().aiChatMessage.updateMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        createdByUserId: input.subjectId,
        clientRequestId: input.clientRequestId,
        role: 'USER',
        requestStatus: 'CLAIMED',
        requestLeaseToken: input.requestLeaseToken,
      },
      data: {
        metadata: {
          ...metadataObject(previous?.metadata),
          progress: input.progress,
        } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /** So o dono da pergunta le o andamento dela. */
  async readProgress(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    clientRequestId: string;
  }) {
    const row = await this.db().aiChatMessage.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        createdByUserId: input.subjectId,
        clientRequestId: input.clientRequestId,
        role: 'USER',
      },
      select: { requestStatus: true, metadata: true },
    });
    return {
      status: chatRequestPhase(row?.requestStatus),
      steps: parseChatProgress(row?.metadata),
    };
  }

  requestCancellation(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    clientRequestId: string;
  }) {
    return this.db().aiChatMessage.updateMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        createdByUserId: input.subjectId,
        clientRequestId: input.clientRequestId,
        role: 'USER',
        requestStatus: 'CLAIMED',
      },
      data: {
        requestStatus: 'CANCEL_REQUESTED',
        requestLeaseToken: null,
        requestLeaseExpiresAt: null,
      },
    });
  }

  abortRequest(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    clientRequestId: string;
    requestLeaseToken: string;
  }) {
    return this.db().aiChatMessage.updateMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        createdByUserId: input.subjectId,
        clientRequestId: input.clientRequestId,
        role: 'USER',
        requestStatus: 'CLAIMED',
        requestLeaseToken: input.requestLeaseToken,
      },
      data: {
        requestStatus: 'ABORTED',
        requestLeaseToken: null,
        requestLeaseExpiresAt: null,
      },
    });
  }

  async isCancellationRequested(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    clientRequestId: string;
  }) {
    const row = await this.db().aiChatMessage.findFirst({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        createdByUserId: input.subjectId,
        clientRequestId: input.clientRequestId,
        role: 'USER',
        requestStatus: 'CANCEL_REQUESTED',
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  async share(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
    targetUserId: string;
  }) {
    await this.resolveOwnedConversation({
      ...input,
      question: '',
    });
    if (input.targetUserId === input.subjectId) {
      throw new ForbiddenException('Nao e necessario compartilhar consigo.');
    }
    return this.db().$transaction(async (tx) => {
      const conversation = await tx.aiChatConversation.findFirst({
        where: {
          id: input.conversationId,
          tenantId: input.tenantId,
          branchId: input.branchId,
          createdByUserId: input.subjectId,
        },
      });
      if (!conversation) {
        throw new NotFoundException('Conversa nao encontrada.');
      }
      const actor = await tx.user.findFirst({
        where: {
          id: input.subjectId,
          tenantId: input.tenantId,
          branchId: input.branchId,
          status: 'ACTIVE',
        },
        select: permissionUserSelect,
      });
      if (!actor) {
        throw new ForbiddenException('Usuario sem acesso atual a conversa.');
      }
      this.assertFootprint(conversation, permissionKeysFromUser(actor));
      const target = await tx.user.findFirst({
        where: {
          id: input.targetUserId,
          tenantId: input.tenantId,
          branchId: input.branchId,
          status: 'ACTIVE',
        },
        select: permissionUserSelect,
      });
      if (!target) {
        throw new NotFoundException('Usuario de destino nao encontrado.');
      }
      this.assertFootprint(conversation, permissionKeysFromUser(target));
      const share = await tx.aiChatConversationShare.upsert({
        where: {
          tenantId_conversationId_sharedWithUserId: {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            sharedWithUserId: input.targetUserId,
          },
        },
        create: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: input.conversationId,
          sharedWithUserId: input.targetUserId,
          sharedByUserId: input.subjectId,
        },
        update: { revokedAt: null, sharedByUserId: input.subjectId },
      });
      await this.audit.createWithin(tx as never, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        userId: input.subjectId,
        action: 'ai.chat.conversation.shared',
        entity: 'AiChatConversation',
        entityId: conversation.id,
        metadata: { targetUserId: input.targetUserId },
      });
      return { id: share.id, shared: true as const };
    });
  }

  async revokeShare(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
    targetUserId: string;
  }) {
    const conversation = await this.resolveOwnedConversation({
      ...input,
      question: '',
    });
    return this.db().$transaction(async (tx) => {
      const revokedAt = new Date();
      const revoked = await tx.aiChatConversationShare.updateMany({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          conversationId: input.conversationId,
          sharedWithUserId: input.targetUserId,
          revokedAt: null,
        },
        data: { revokedAt },
      });
      if (revoked.count > 0) {
        await this.audit.createWithin(tx as never, {
          tenantId: input.tenantId,
          branchId: input.branchId,
          userId: input.subjectId,
          action: 'ai.chat.conversation.share_revoked',
          entity: 'AiChatConversation',
          entityId: conversation.id,
          metadata: { targetUserId: input.targetUserId },
        });
      }
      return { revoked: revoked.count > 0 };
    });
  }

  private async requireReadable(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
    conversationId: string;
  }) {
    const conversation = await this.db().aiChatConversation.findFirst({
      where: {
        id: input.conversationId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        OR: [
          { createdByUserId: input.subjectId },
          {
            shares: {
              some: { sharedWithUserId: input.subjectId, revokedAt: null },
            },
          },
        ],
      },
    });
    if (!conversation) throw new NotFoundException('Conversa nao encontrada.');
    await this.assertCurrentPermissions(input, conversation);
    return conversation;
  }

  private async currentPermissionKeys(input: {
    tenantId: string;
    branchId: string;
    subjectId: string;
  }): Promise<Set<string>> {
    const user = await this.db().user.findFirst({
      where: {
        id: input.subjectId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        status: 'ACTIVE',
      },
      select: permissionUserSelect,
    });
    if (!user) {
      throw new ForbiddenException({
        code: 'AI_CHAT_READER_INACTIVE',
        message: 'Usuario sem acesso atual a esta conversa.',
      });
    }
    return permissionKeysFromUser(user);
  }

  private async assertCurrentPermissions(
    input: { tenantId: string; branchId: string; subjectId: string },
    conversation: ChatRow,
  ) {
    this.assertFootprint(conversation, await this.currentPermissionKeys(input));
  }

  private assertFootprint(conversation: ChatRow, permissions: Set<string>) {
    if (!hasFootprint(conversation, permissions)) {
      throw new ForbiddenException({
        code: 'AI_CHAT_PERMISSION_FOOTPRINT_MISMATCH',
        message: 'As permissoes atuais nao cobrem os dados desta conversa.',
      });
    }
  }

  private db(): ChatPrisma {
    return this.prisma;
  }
}

const permissionUserSelect = {
  id: true,
  roles: {
    select: {
      role: {
        select: {
          permissions: {
            select: { permission: { select: { key: true } } },
          },
        },
      },
    },
  },
} as const;

function permissionKeysFromUser(user: PermissionUserRow): Set<string> {
  const keys = new Set<string>();
  for (const link of user.roles ?? []) {
    for (const entry of link.role?.permissions ?? []) {
      const key = entry.permission?.key;
      if (typeof key === 'string' && key.length > 0) keys.add(key);
    }
  }
  return keys;
}

function footprintOf(conversation: ChatRow): readonly string[] | null {
  if (!Array.isArray(conversation.requiredPermissions)) return null;
  if (
    conversation.requiredPermissions.length === 0 ||
    conversation.requiredPermissions.some(
      (permission) => typeof permission !== 'string' || !permission,
    ) ||
    !conversation.requiredPermissions.includes('report.view')
  ) {
    return null;
  }
  return conversation.requiredPermissions as string[];
}

function hasFootprint(conversation: ChatRow, permissions: Set<string>) {
  const required = footprintOf(conversation);
  return Boolean(
    required && required.every((permission) => permissions.has(permission)),
  );
}

function normalizePermissionFootprint(
  permissions: readonly string[],
): string[] {
  return [...new Set(['report.view', ...permissions])]
    .filter((permission) => typeof permission === 'string' && permission)
    .sort();
}

function titleFromQuestion(question: string) {
  return (
    redactAiText(question).replace(/\s+/g, ' ').trim().slice(0, 80) ||
    'Nova conversa'
  );
}

function requestLeaseExpiry(
  now: Date,
  absoluteDeadline?: Date,
  configuredDeepDeadlineMs?: number,
) {
  return new Date(
    Math.min(
      now.getTime() + chatDeepDeadlineMs(configuredDeepDeadlineMs),
      absoluteDeadline?.getTime() ?? Number.POSITIVE_INFINITY,
    ),
  );
}

function isUniqueViolation(error: unknown) {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002',
  );
}

function replyFromRow(row: MessageRow): ChatReply {
  const metadata =
    row.metadata &&
    typeof row.metadata === 'object' &&
    !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  const charts = parseStoredCharts(metadata.charts);
  const places = parseStoredPlaces(metadata.places);
  const clarification = parseChatClarification(metadata.clarification);
  const memoryProposal = parseStoredMemoryProposal(metadata.memoryProposal);
  // A previa nao muda depois de gravada: a resposta repetida a traz como era.
  // Acao preparada continua fora daqui (o estado dela e lido do banco).
  const previews = metadataPreviewCards(row.metadata);
  return {
    answer: row.content,
    source: row.source === 'llm' ? 'llm' : 'deterministic',
    toolsUsed: arrayOfStrings(metadata.toolsUsed),
    sources: Array.isArray(metadata.sources)
      ? metadata.sources.filter(isChatSource)
      : [],
    claims: Array.isArray(metadata.claims)
      ? metadata.claims.filter(isStructuredChatClaim).map(withClaimDefaults)
      : [],
    uncertainty:
      typeof metadata.uncertainty === 'string' ? metadata.uncertainty : '',
    feedbackDecisionId:
      typeof metadata.feedbackDecisionId === 'string'
        ? metadata.feedbackDecisionId
        : null,
    followUps: arrayOfStrings(metadata.followUps).slice(0, 3),
    // Resposta gravada antes dos graficos nao tem o campo: fica sem grafico.
    ...(charts.length > 0 ? { charts } : {}),
    ...(places.length > 0 ? { places } : {}),
    ...(previews.length > 0 ? { actions: previews } : {}),
    ...(clarification ? { clarification } : {}),
    ...(memoryProposal ? { memoryProposal } : {}),
  };
}

/**
 * As acoes gravadas na resposta, na ordem: o id de uma acao preparada (o
 * cartao vem do banco, com o estado de agora) ou o cartao inteiro de uma
 * previa, que nao tem linha no banco e nunca muda.
 */
function metadataActionEntries(
  metadata: unknown,
): Array<string | ChatActionCard> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return [];
  }
  const actions = (metadata as Record<string, unknown>).actions;
  if (!Array.isArray(actions)) return [];
  return actions.flatMap((action): Array<string | ChatActionCard> => {
    if (isPreviewCard(action)) return [action];
    return action &&
      typeof action === 'object' &&
      typeof (action as Record<string, unknown>).id === 'string' &&
      !((action as Record<string, unknown>).id as string).startsWith(
        PREVIEW_CARD_PREFIX,
      )
      ? [(action as Record<string, unknown>).id as string]
      : [];
  });
}

/** Previa gravada com a resposta: so a forma conhecida, sempre `PREVIEW`. */
function isPreviewCard(value: unknown): value is ChatActionCard {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const card = value as Record<string, unknown>;
  return (
    typeof card.id === 'string' &&
    card.id.startsWith(PREVIEW_CARD_PREFIX) &&
    card.status === 'PREVIEW' &&
    typeof card.actionKey === 'string' &&
    typeof card.titulo === 'string' &&
    arrayOfStrings(card.linhas).length ===
      (Array.isArray(card.linhas) ? card.linhas.length : -1) &&
    arrayOfStrings(card.avisos).length ===
      (Array.isArray(card.avisos) ? card.avisos.length : -1) &&
    (card.link === null || typeof card.link === 'string')
  );
}

function metadataActionIds(metadata: unknown): string[] {
  return metadataActionEntries(metadata).filter(
    (entry): entry is string => typeof entry === 'string',
  );
}

function metadataPreviewCards(metadata: unknown): ChatActionCard[] {
  return metadataActionEntries(metadata).filter(
    (entry): entry is ChatActionCard => typeof entry !== 'string',
  );
}

/** Respostas gravadas antes de existir sugestao eram todas fato. */
function withClaimDefaults(claim: StructuredChatClaim): StructuredChatClaim {
  return {
    ...claim,
    kind: claim.kind === 'suggestion' ? 'suggestion' : 'fact',
    proposedFigures: arrayOfStrings(claim.proposedFigures),
  };
}

function isStructuredChatClaim(value: unknown): value is StructuredChatClaim {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const claim = value as Record<string, unknown>;
  return (
    typeof claim.text === 'string' &&
    arrayOfStrings(claim.refs).length ===
      (Array.isArray(claim.refs) ? claim.refs.length : -1) &&
    Array.isArray(claim.figures) &&
    claim.figures.every(isChatClaimFigure) &&
    Array.isArray(claim.entities) &&
    claim.entities.every(
      (entity) =>
        Boolean(entity) &&
        typeof entity === 'object' &&
        !Array.isArray(entity) &&
        typeof (entity as Record<string, unknown>).ref === 'string' &&
        typeof (entity as Record<string, unknown>).path === 'string' &&
        typeof (entity as Record<string, unknown>).label === 'string',
    )
  );
}

function isChatClaimFigure(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const figure = value as Record<string, unknown>;
  return (
    typeof figure.ref === 'string' &&
    typeof figure.path === 'string' &&
    typeof figure.value === 'number' &&
    Number.isFinite(figure.value) &&
    typeof figure.display === 'string' &&
    ['count', 'number', 'currency_minor', 'percent', 'duration'].includes(
      String(figure.kind),
    ) &&
    (figure.unit === null || typeof figure.unit === 'string')
  );
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function isChatSource(
  value: unknown,
): value is { ref: string; label: string; url?: string } {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'ref' in value &&
    typeof value.ref === 'string' &&
    'label' in value &&
    typeof value.label === 'string' &&
    (!('url' in value) ||
      value.url === undefined ||
      (typeof value.url === 'string' && /^https?:\/\//i.test(value.url))),
  );
}

function metadataObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseStoredMemoryProposal(
  value: unknown,
): ChatReply['memoryProposal'] | undefined {
  const row = metadataObject(value);
  if (
    row.type !== 'memory' ||
    !RESTAURANT_MEMORY_SCOPES.includes(row.scope as never) ||
    !RESTAURANT_MEMORY_KINDS.includes(row.kind as never)
  )
    return undefined;
  try {
    return {
      type: 'memory',
      texto: validateRestaurantMemoryText(row.texto),
      scope: row.scope as 'BRANCH' | 'TENANT',
      kind: row.kind as 'META' | 'REGRA' | 'PREFERENCIA' | 'FATO',
    };
  } catch {
    return undefined;
  }
}
