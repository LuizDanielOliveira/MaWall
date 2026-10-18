import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { isEmail } from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { requireIdempotencyKey } from '../domain-events/idempotency-key';
import { activeBranchRequired } from './fiscal-errors';
import { FISCAL_ISSUER } from './emission/fiscal-emission.service';
import {
  FISCAL_ISSUER_CREDENTIALS,
  type FiscalIssuerCredentials,
} from './emission/fiscal-issuer-credentials';
import {
  FocusNfeError,
  type FiscalIssuerPort,
} from './emission/focus-nfe.port';

/** Envio solicitado pelo operador. Enderecos nunca entram no diario fiscal. */
@Injectable()
export class FiscalEmailService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FISCAL_ISSUER) private readonly issuer: FiscalIssuerPort,
    @Inject(FISCAL_ISSUER_CREDENTIALS)
    private readonly credentials: FiscalIssuerCredentials,
    private readonly idempotency: IdempotencyService,
  ) {}

  async send(
    user: JwtPayload,
    documentId: string,
    input: unknown,
    idempotencyKey: string,
  ): Promise<{ queued: true }> {
    if (this.prisma.hasAmbientTransaction())
      throw new Error('FISCAL_EMAIL_REQUIRES_DURABLE_CLAIM');
    if (!user.branchId) throw activeBranchRequired();
    const key = requireIdempotencyKey(idempotencyKey);
    if (
      !Array.isArray(input) ||
      input.length < 1 ||
      input.length > 10 ||
      input.some(
        (item) =>
          typeof item !== 'string' ||
          item.length > 254 ||
          !isEmail(item.trim()),
      )
    ) {
      throw new BadRequestException({
        code: 'FISCAL_EMAIL_INVALID',
        message: 'Informe de 1 a 10 emails validos.',
      });
    }
    const emails = [
      ...new Set(input.map((item: string) => item.trim())),
    ].sort();
    const scope = { tenantId: user.tenantId, branchId: user.branchId };
    const document = await this.prisma.fiscalDocument.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: documentId,
      },
    });
    if (!document)
      throw new NotFoundException({
        code: 'FISCAL_DOCUMENT_NOT_FOUND',
        message: 'Nota fiscal nao encontrada.',
      });
    if (!['AUTHORIZED', 'CANCELLED'].includes(document.status)) {
      throw new ConflictException({
        code: 'FISCAL_EMAIL_NOT_AUTHORIZED',
        message: 'Aguarde a autorizacao da nota antes de enviar por email.',
      });
    }
    const profile = await this.prisma.branchFiscalProfile.findUnique({
      where: { tenantId_branchId: scope },
    });
    const environment = document.sefazEnvironment;
    if (environment !== 'HOMOLOGACAO' && environment !== 'PRODUCAO') {
      throw new ConflictException({
        code: 'FISCAL_EMAIL_ENVIRONMENT_INVALID',
        message: 'Ambiente da nota invalido.',
      });
    }
    const credential = await this.credentials.tokenFor({
      companyRef: profile?.issuerCompanyRef ?? null,
      environment,
      expectedCnpj: profile?.cnpj ?? null,
    });
    if (!credential)
      throw new ServiceUnavailableException({
        code: 'FISCAL_EMAIL_UNAVAILABLE',
        message: 'O envio da nota esta indisponivel. Fale com o suporte.',
      });
    let dispatched = false;
    let accepted = false;
    try {
      // O claim confirma ANTES da rede. O kernel transacional HTTP nao pode
      // proteger e-mail: rollback local nao desfaz a fila externa da Focus.
      return await this.idempotency.run<{ queued: true }>({
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        scope: 'fiscal.email',
        key: createHash('sha256')
          .update(JSON.stringify([scope.branchId, user.sub, documentId, key]))
          .digest('hex'),
        request: {
          ...scope,
          actorId: user.sub,
          documentId,
          providerRef: document.providerRef,
          environment,
          recipientsHash: createHash('sha256')
            .update(JSON.stringify(emails))
            .digest('hex'),
        },
        resourceType: 'FiscalDocument',
        resourceId: documentId,
        serializeResult: () => ({ queued: true }),
        handler: async () => {
          dispatched = true;
          try {
            await this.issuer.emailNfce(
              credential,
              environment,
              document.providerRef,
              emails,
            );
            accepted = true;
          } catch (error) {
            // Nem corpo do provedor nem destinatarios atravessam a resposta.
            if (
              !(error instanceof FocusNfeError) ||
              error.kind === 'UNKNOWN_OUTCOME'
            )
              throw outcomeUnknown();
            throw new ServiceUnavailableException({
              code: 'FISCAL_EMAIL_UNAVAILABLE',
              message: 'Nao foi possivel enviar a nota agora. Tente novamente.',
            });
          }
          await this.prisma.fiscalDocumentEvent.create({
            data: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              documentId,
              type: 'DANFE_SENT',
              actorId: user.sub,
              detail: {
                channel: 'EMAIL',
                recipients: emails.length,
                delivery: 'QUEUED_BY_PROVIDER',
              },
            },
          });
          return { queued: true };
        },
      });
    } catch (error) {
      if (accepted) throw outcomeUnknown();
      if (error instanceof HttpException) {
        const response = error.getResponse();
        const code =
          response && typeof response === 'object' && 'code' in response
            ? response.code
            : null;
        if (
          code === 'IDEMPOTENCY_COMMAND_PENDING' ||
          code === 'IDEMPOTENCY_OUTCOME_UNKNOWN' ||
          code === 'IDEMPOTENCY_RECONCILED_NO_RETRY'
        )
          throw outcomeUnknown();
        throw error;
      }
      // Inclui falha no evento ou no recibo depois que a Focus pode ter aceito.
      if (dispatched) throw outcomeUnknown();
      throw error;
    }
  }
}

function outcomeUnknown() {
  return new ServiceUnavailableException({
    code: 'FISCAL_EMAIL_UNKNOWN',
    message:
      'O envio nao foi confirmado. O email pode ter sido enviado; confira antes de repetir. A mesma solicitacao nao sera reenviada.',
  });
}
