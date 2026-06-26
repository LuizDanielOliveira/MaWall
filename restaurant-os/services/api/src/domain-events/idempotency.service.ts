import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { IdempotencyKeyStatus, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';

type IdempotencyRunOptions<TResult> = {
  tenantId: string;
  branchId?: string | null;
  scope: string;
  key: string;
  request: unknown;
  ttlMs?: number;
  resourceType?: string;
  resourceId?: string;
  handler: () => Promise<TResult>;
};

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<TResult>(
    options: IdempotencyRunOptions<TResult>,
  ): Promise<TResult> {
    const requestHash = this.hash(options.request);
    const expiresAt = new Date(Date.now() + (options.ttlMs ?? 24 * 60 * 60_000));
    const now = new Date();

    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        tenantId_scope_key: {
          tenantId: options.tenantId,
          scope: options.scope,
          key: options.key,
        },
      },
    });

    if (existing) {
      if (existing.requestHash && existing.requestHash !== requestHash) {
        throw new BadRequestException(
          'Chave de idempotencia reutilizada com payload diferente.',
        );
      }

      if (existing.status === IdempotencyKeyStatus.COMPLETED) {
        return existing.response as TResult;
      }

      if (
        existing.status === IdempotencyKeyStatus.IN_PROGRESS &&
        existing.expiresAt > now
      ) {
        throw new ConflictException(
          'Comando idempotente ainda esta em processamento.',
        );
      }

      const acquired = await this.prisma.idempotencyKey.updateMany({
        where: {
          id: existing.id,
          status: existing.status,
          updatedAt: existing.updatedAt,
        },
        data: {
          status: IdempotencyKeyStatus.IN_PROGRESS,
          requestHash,
          response: Prisma.JsonNull,
          expiresAt,
          lockedAt: now,
          resourceType: options.resourceType ?? existing.resourceType,
          resourceId: options.resourceId ?? existing.resourceId,
        },
      });

      if (acquired.count === 0) {
        return this.run(options);
      }
    } else {
      try {
        await this.prisma.idempotencyKey.create({
          data: {
            tenantId: options.tenantId,
            branchId: options.branchId ?? null,
            scope: options.scope,
            key: options.key,
            requestHash,
            expiresAt,
            resourceType: options.resourceType ?? null,
            resourceId: options.resourceId ?? null,
          },
        });
      } catch (error) {
        if (this.isUniqueViolation(error)) {
          return this.run(options);
        }
        throw error;
      }
    }

    try {
      const result = await options.handler();

      await this.prisma.idempotencyKey.update({
        where: {
          tenantId_scope_key: {
            tenantId: options.tenantId,
            scope: options.scope,
            key: options.key,
          },
        },
        data: {
          status: IdempotencyKeyStatus.COMPLETED,
          response: this.toJson(result),
          resourceType: options.resourceType ?? null,
          resourceId: options.resourceId ?? null,
        },
      });

      return result;
    } catch (error) {
      await this.prisma.idempotencyKey.update({
        where: {
          tenantId_scope_key: {
            tenantId: options.tenantId,
            scope: options.scope,
            key: options.key,
          },
        },
        data: {
          status: IdempotencyKeyStatus.FAILED,
        },
      });

      throw error;
    }
  }

  private hash(value: unknown) {
    return createHash('sha256')
      .update(JSON.stringify(value))
      .digest('hex');
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private isUniqueViolation(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }
}
