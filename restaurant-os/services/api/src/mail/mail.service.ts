import { createHash } from 'node:crypto';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailDeliveryStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  MAILER_PORT,
  type MailerPort,
  type MailSendReceipt,
  type OutboundMail,
} from './mailer.port';
import {
  MailSuppressionService,
  normalizeEmailAddress,
} from './mail-suppression.service';
import { MailTimeoutError, MailTransportError } from './mail-transport.errors';
import {
  MAIL_TEMPLATE_VERSIONS,
  renderMailTemplate,
  type MailRegionalization,
  type MailRenderRequest,
} from './templates/mail-templates';

/** Validacao minima; o provedor real fara a validacao definitiva. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * PENDING mais velho que isto e considerado orfao de um processo que morreu no
 * meio do envio e pode ser reivindicado por um retry. Antes disso, PENDING e
 * tratado como envio em voo e o retry NAO dispara segunda entrega.
 */
export const PENDING_STALE_MS = 10 * 60_000;

/**
 * Teto de transporte de UM envio. ESTRITAMENTE menor que PENDING_STALE_MS
 * (provado em spec): nenhum send vivo pode cruzar a janela de reclaim. Quando
 * um retry reivindica um PENDING orfao, o envio original ja foi abortado —
 * sem esta relacao, dois processos entregariam o mesmo e-mail fisico.
 */
export const MAIL_SEND_TIMEOUT_MS = 60_000;

const ERROR_MAX_LENGTH = 500;

export type SendTransactionalMailInput = MailRenderRequest & {
  tenantId: string;
  recipient: string;
  /** Identificador estavel da origem (token de convite, invoice, alerta). */
  referenceId: string;
  /**
   * MONEY-01: locale/timeZone resolvidos PELO CHAMADOR a partir da
   * regionalizacao da filial (branch-regionalization) — o template nao tem
   * acesso a filial e nunca deve cair num default hardcoded.
   */
  regionalization: MailRegionalization;
};

export type MailOutcomeStatus =
  | 'SENT'
  | 'FAILED'
  | 'SUPPRESSED'
  | 'SKIPPED_DISABLED'
  | 'DEDUPLICATED'
  | 'IN_FLIGHT'
  /**
   * Este processo perdeu a reivindicacao da linha (outro retry a reivindicou
   * com epoca maior) e por isso NAO gravou desfecho nenhum: o journal
   * pertence a quem detem a reivindicacao atual.
   */
  | 'SUPERSEDED';

export interface MailSendOutcome {
  status: MailOutcomeStatus;
  attemptId: string;
  idempotencyKey: string;
  providerMessageId: string | null;
}

/**
 * MAIL-001 — orquestrador de envio transacional (DEFAULT-OFF).
 *
 * Ordem fixa e inegociavel do fluxo:
 *   1. reserva da chave de idempotencia no journal (PENDING) — e o banco, via
 *      indice unico, quem garante no maximo UMA linha por chave sob corrida;
 *   2. SUPPRESSION — consultada antes de QUALQUER envio, na frente inclusive
 *      do kill switch: endereco suprimido nunca chega ao transporte;
 *   3. kill switch MAIL_ENABLED (default false) — desligado registra
 *      SKIPPED_DISABLED no journal e nao renderiza nada;
 *   4. render do template versionado + entrega pela porta.
 *
 * "No maximo UM envio fisico por chave" se sustenta em TRES pecas, nao so no
 * indice unico:
 *   - o indice unico garante uma linha unica por chave (reserva);
 *   - o teto de transporte (MAIL_SEND_TIMEOUT_MS < PENDING_STALE_MS) garante
 *     que nenhum send continua vivo quando a linha vira reivindicavel, entao
 *     um reclaim de PENDING orfao nunca compete com um envio em andamento;
 *   - o fencing token (claimEpoch, incrementado a cada reclaim) garante que
 *     um processo que perdeu a reivindicacao nao grava desfecho nenhum
 *     (finalize exige {claimEpoch proprio, status PENDING}); ele reporta
 *     SUPERSEDED e o journal fica com o dono atual.
 * O repasse do idempotencyKey ao provedor (na porta) e a segunda linha de
 * defesa quando o provedor real honrar dedupe.
 *
 * O journal NUNCA recebe corpo, HTML ou actionUrl: so template, versao,
 * destinatario, referencia, subject e desfecho. Token de convite/reset
 * persistido aqui seria um segredo de uso unico gravado sem necessidade.
 */
@Injectable()
export class MailService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(MAILER_PORT) private readonly mailer: MailerPort,
    private readonly suppression: MailSuppressionService,
  ) {}

  isEnabled(): boolean {
    return this.config.get<string>('MAIL_ENABLED', 'false') === 'true';
  }

  async send(input: SendTransactionalMailInput): Promise<MailSendOutcome> {
    const recipient = normalizeEmailAddress(input.recipient);
    if (!EMAIL_PATTERN.test(recipient)) {
      throw new BadRequestException('Destinatario de e-mail invalido.');
    }
    const referenceId = input.referenceId.trim();
    if (!referenceId) {
      throw new BadRequestException(
        'referenceId e obrigatorio para idempotencia de envio.',
      );
    }
    const idempotencyKey = computeMailIdempotencyKey(
      input.tenantId,
      input.template,
      recipient,
      referenceId,
    );

    const claim = await this.claimAttempt(
      input,
      recipient,
      referenceId,
      idempotencyKey,
    );
    if (claim.outcome) return claim.outcome;
    const { attemptId, claimEpoch } = claim;

    // Suppression vem ANTES do kill switch: mesmo que alguem ligue o envio no
    // futuro, o desfecho persistido de um endereco suprimido ja e SUPPRESSED.
    if (await this.suppression.isSuppressed(recipient)) {
      return this.finalize(
        input.tenantId,
        attemptId,
        claimEpoch,
        idempotencyKey,
        {
          status: EmailDeliveryStatus.SUPPRESSED,
        },
      );
    }

    if (!this.isEnabled()) {
      return this.finalize(
        input.tenantId,
        attemptId,
        claimEpoch,
        idempotencyKey,
        {
          status: EmailDeliveryStatus.SKIPPED_DISABLED,
        },
      );
    }

    const rendered = renderMailTemplate(input, input.regionalization);
    const from =
      this.config.get<string>('MAIL_FROM_ADDRESS') ?? 'nao-responda@localhost';
    const fromName = this.config.get<string>('MAIL_FROM_NAME');

    try {
      const receipt = await this.deliverWithinDeadline({
        to: recipient,
        from,
        ...(fromName ? { fromName } : {}),
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        idempotencyKey,
      });
      return await this.finalize(
        input.tenantId,
        attemptId,
        claimEpoch,
        idempotencyKey,
        {
          status: EmailDeliveryStatus.SENT,
          subject: rendered.subject,
          provider: receipt.provider,
          providerMessageId: receipt.providerMessageId,
          sentAt: new Date(),
        },
      );
    } catch (error) {
      return this.finalize(
        input.tenantId,
        attemptId,
        claimEpoch,
        idempotencyKey,
        {
          status: EmailDeliveryStatus.FAILED,
          subject: rendered.subject,
          error: describeError(error),
        },
      );
    }
  }

  /**
   * Entrega com teto de transporte. O adapter recebe um AbortSignal para
   * cancelar o request no provedor; o Promise.race garante que, mesmo com um
   * adapter que ignore o sinal, o MailService desiste (FAILED) muito antes de
   * PENDING_STALE_MS — entao um retry que reivindique a linha nunca compete
   * com um send ainda vivo deste processo.
   */
  private deliverWithinDeadline(
    message: Omit<OutboundMail, 'signal'>,
  ): Promise<MailSendReceipt> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const timeout = new MailTimeoutError(
          `Transporte de e-mail estourou o teto de ${MAIL_SEND_TIMEOUT_MS}ms e foi abortado.`,
        );
        controller.abort(timeout);
        reject(timeout);
      }, MAIL_SEND_TIMEOUT_MS);
    });
    const sending = this.mailer.send({
      ...message,
      signal: controller.signal,
    });
    // Se o deadline vencer a corrida, a promise do adapter continua viva; o
    // catch vazio impede unhandledRejection quando ela por fim falhar.
    sending.catch(() => undefined);
    return Promise.race([sending, deadline]).finally(() => {
      if (timer !== undefined) clearTimeout(timer);
    });
  }

  /**
   * Reserva (ou re-reserva) a linha do journal para esta chave. Devolve um
   * outcome pronto quando a chave ja foi consumida (SENT) ou esta em voo.
   */
  private async claimAttempt(
    input: SendTransactionalMailInput,
    recipient: string,
    referenceId: string,
    idempotencyKey: string,
  ): Promise<{
    attemptId: string;
    claimEpoch: number;
    outcome?: MailSendOutcome;
  }> {
    try {
      const created = await this.prisma.emailDeliveryAttempt.create({
        data: {
          tenantId: input.tenantId,
          template: input.template,
          templateVersion: MAIL_TEMPLATE_VERSIONS[input.template],
          recipient,
          referenceId,
          idempotencyKey,
          status: EmailDeliveryStatus.PENDING,
          provider: this.mailer.provider,
        },
        select: { id: true },
      });
      // Linha recem-criada nasce na epoca 0 (default do schema).
      return { attemptId: created.id, claimEpoch: 0 };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }

    const existing = await this.prisma.emailDeliveryAttempt.findFirst({
      where: { tenantId: input.tenantId, idempotencyKey },
      select: {
        id: true,
        status: true,
        claimEpoch: true,
        providerMessageId: true,
        updatedAt: true,
      },
    });
    if (!existing) {
      // Chave existe (P2002) mas nao aparece para este tenant: colisao de
      // chave entre tenants, que a derivacao inclui de proposito para impedir.
      throw new BadRequestException(
        'Chave de idempotencia de e-mail em conflito.',
      );
    }

    if (existing.status === EmailDeliveryStatus.SENT) {
      return {
        attemptId: existing.id,
        claimEpoch: existing.claimEpoch,
        outcome: {
          status: 'DEDUPLICATED',
          attemptId: existing.id,
          idempotencyKey,
          providerMessageId: existing.providerMessageId,
        },
      };
    }

    if (existing.status === EmailDeliveryStatus.PENDING) {
      const staleBefore = new Date(Date.now() - PENDING_STALE_MS);
      if (existing.updatedAt > staleBefore) {
        return {
          attemptId: existing.id,
          claimEpoch: existing.claimEpoch,
          outcome: {
            status: 'IN_FLIGHT',
            attemptId: existing.id,
            idempotencyKey,
            providerMessageId: null,
          },
        };
      }
    }

    // Retry legitimo (FAILED/SUPPRESSED/SKIPPED_DISABLED ou PENDING orfao):
    // reivindica a MESMA linha incrementando a epoca da cerca. A epoca antiga
    // no WHERE e o CAS: se outra corrida reivindicar entre o findFirst e
    // aqui, count vem 0 e ninguem duplica. A epoca nova invalida o finalize
    // de qualquer processo que ainda detenha a reivindicacao anterior.
    const nextEpoch = existing.claimEpoch + 1;
    const claimed = await this.prisma.emailDeliveryAttempt.updateMany({
      where: {
        tenantId: input.tenantId,
        id: existing.id,
        status: existing.status,
        claimEpoch: existing.claimEpoch,
      },
      data: {
        status: EmailDeliveryStatus.PENDING,
        claimEpoch: nextEpoch,
        provider: this.mailer.provider,
        providerMessageId: null,
        error: null,
        sentAt: null,
      },
    });
    if (claimed.count !== 1) {
      return {
        attemptId: existing.id,
        claimEpoch: existing.claimEpoch,
        outcome: {
          status: 'IN_FLIGHT',
          attemptId: existing.id,
          idempotencyKey,
          providerMessageId: null,
        },
      };
    }
    return { attemptId: existing.id, claimEpoch: nextEpoch };
  }

  /**
   * Grava o desfecho SO se este processo ainda detem a reivindicacao: o WHERE
   * exige a epoca da propria claim E status PENDING. count 0 significa que um
   * retry reivindicou a linha (epoca maior) enquanto este processo terminava;
   * nesse caso NADA e gravado — sobrescrever aqui poderia trocar o SENT do
   * vencedor por FAILED (ou estourar o CHECK de shape) — e o chamador recebe
   * SUPERSEDED.
   */
  private async finalize(
    tenantId: string,
    attemptId: string,
    claimEpoch: number,
    idempotencyKey: string,
    data: {
      status: Exclude<EmailDeliveryStatus, 'PENDING'>;
      subject?: string;
      provider?: string;
      providerMessageId?: string | null;
      error?: string;
      sentAt?: Date;
    },
  ): Promise<MailSendOutcome> {
    const updated = await this.prisma.emailDeliveryAttempt.updateMany({
      where: {
        tenantId,
        id: attemptId,
        claimEpoch,
        status: EmailDeliveryStatus.PENDING,
      },
      data: {
        status: data.status,
        ...(data.subject !== undefined ? { subject: data.subject } : {}),
        ...(data.provider !== undefined ? { provider: data.provider } : {}),
        ...(data.providerMessageId !== undefined
          ? { providerMessageId: data.providerMessageId }
          : {}),
        ...(data.error !== undefined ? { error: data.error } : {}),
        ...(data.sentAt !== undefined ? { sentAt: data.sentAt } : {}),
      },
    });
    if (updated.count !== 1) {
      return {
        status: 'SUPERSEDED',
        attemptId,
        idempotencyKey,
        providerMessageId: null,
      };
    }
    return {
      status: data.status,
      attemptId,
      idempotencyKey,
      providerMessageId: data.providerMessageId ?? null,
    };
  }
}

/**
 * sha256(tenant, template, destinatario, referencia). O tenant entra na
 * derivacao de proposito: a exigencia da capability e "um envio por (template,
 * destinatario, referencia)", e como toda referencia e tenant-scoped, incluir
 * o tenant preserva a garantia e elimina colisao de chave entre tenants.
 */
export function computeMailIdempotencyKey(
  tenantId: string,
  template: string,
  recipient: string,
  referenceId: string,
): string {
  // Quebra de linha como separador e inambiguo aqui: tenant (uuid), template
  // (chave fixa) e destinatario (regex proibe whitespace) nunca a contem.
  return createHash('sha256')
    .update([tenantId, template, recipient, referenceId].join('\n'))
    .digest('hex');
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}

/**
 * Texto do desfecho no journal.
 *
 * Falha tipada de transporte entra CARIMBADA com a classe e com RETRYABLE /
 * PERMANENT: sem esse carimbo, "o provedor caiu" (repetir) e "o provedor
 * recusou esta mensagem" (nunca vai passar) ficam indistinguiveis no journal e
 * o operador so tem uma string livre para adivinhar. A mensagem em si ja nasce
 * sanitizada no adapter — nunca corpo do provedor, nunca destinatario, nunca
 * credencial.
 */
function describeError(error: unknown): string {
  if (error instanceof MailTransportError) {
    const status = error.status === null ? '' : ` status=${error.status}`;
    return `${error.code} ${error.kind}${status}: ${error.message}`.slice(
      0,
      ERROR_MAX_LENGTH,
    );
  }
  const message =
    error instanceof Error ? error.message : JSON.stringify(error);
  return (message || 'Erro desconhecido de entrega').slice(0, ERROR_MAX_LENGTH);
}
