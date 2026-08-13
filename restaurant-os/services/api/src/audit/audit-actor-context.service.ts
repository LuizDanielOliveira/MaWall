import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { CreateAuditLogInput } from './audit.service';

export type SupportAuditActor = {
  sessionId: string;
  actorUserId: string;
  subjectUserId: string;
};

type AuditActorContext = {
  support: SupportAuditActor | null;
};

const storage = new AsyncLocalStorage<AuditActorContext>();

/**
 * Contexto de autoria por request. O JwtAuthGuard vincula a sessao support
 * depois de validar JWT, sujeito e journal; o AuditLogService aplica a autoria
 * em um unico ponto para que nenhum dominio possa esquecer actor/subject.
 */
@Injectable()
export class AuditActorContextService {
  open<T>(callback: () => T): T {
    return storage.run({ support: null }, callback);
  }

  bindSupportSession(support: SupportAuditActor) {
    const normalized = {
      sessionId: support.sessionId.trim(),
      actorUserId: support.actorUserId.trim(),
      subjectUserId: support.subjectUserId.trim(),
    };
    if (Object.values(normalized).some((value) => value.length === 0)) {
      throw new Error('SUPPORT_AUDIT_CONTEXT_INVALID');
    }

    const current = storage.getStore();
    if (current) current.support = normalized;
    else storage.enterWith({ support: normalized });
  }

  currentSupport(): SupportAuditActor | null {
    return storage.getStore()?.support ?? null;
  }

  attribute(input: CreateAuditLogInput): CreateAuditLogInput {
    const support = this.currentSupport();
    if (!support) return input;

    return {
      ...input,
      userId: support.actorUserId,
      metadata: withSupportAttribution(input.metadata, support),
    };
  }
}

function withSupportAttribution(
  metadata: Prisma.InputJsonValue | undefined,
  support: SupportAuditActor,
): Prisma.InputJsonValue {
  const base =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? metadata
      : metadata === undefined
        ? {}
        : { recordedMetadata: metadata };

  return {
    ...base,
    supportSessionId: support.sessionId,
    actorUserId: support.actorUserId,
    subjectUserId: support.subjectUserId,
  };
}
