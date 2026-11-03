import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { StorefrontSlugStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { courierPortalOrigin } from '../../delivery/courier-run';
import { MailService } from '../../mail/mail.service';
import {
  PASSWORD_INACTIVITY_ERASE_AFTER_DAYS,
  PASSWORD_INACTIVITY_NOTICE_LEAD_DAYS,
  StoreCustomerAccountService,
} from './store-customer-account.service';

const DAY_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_NOTICE_BATCH = 100;

/**
 * O AVISO ANTES DE APAGAR A CONTA PARADA (aviso de privacidade 2026-10-02,
 * onda R1): "Conta e pontos: apagados depois de 24 meses sem nenhum pedido ou
 * acesso" — e, para quem deixou um e-mail CONFIRMADO, um aviso 30 dias antes.
 *
 * SO COM E-MAIL CONFIRMADO, e isso e a regra inteira: o e-mail nao confirmado
 * pode ser de outra pessoa (foi digitado, nunca provado), e mandar "sua conta
 * na Pizzaria X" para um estranho e vazar que alguem tem conta ali. Sem e-mail
 * confirmado nao ha aviso, e a conta sai no prazo.
 *
 * UM AVISO POR CICLO: `inactivityNoticeSentAt` guarda quando saiu. Um aviso
 * mais velho que o ultimo acesso e de um ciclo anterior (a pessoa voltou depois
 * dele), e um novo ciclo de 24 meses ganha um aviso novo. O envio e idempotente
 * tambem no correio: a referencia e (conta, dia do ultimo acesso).
 *
 * A CONTA SO SAI 30 DIAS DEPOIS DO AVISO — quem decide isso e
 * `StoreCustomerAccountService.anonymizeInactivePasswordAccounts`, que le esta
 * mesma coluna.
 */
@Injectable()
export class StoreCustomerInactivityNoticeService {
  private readonly logger = new Logger(
    StoreCustomerInactivityNoticeService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly accounts: StoreCustomerAccountService,
    @Optional() private readonly mail?: MailService,
  ) {}

  /**
   * Avisa as contas do tenant que entram na janela de 30 dias. Paginado por
   * `id` pela mesma razao do relogio de eliminacao: a conta antiga que continua
   * pedindo e PULADA, e nao pode prender o lote.
   */
  async notifyInactivePasswordAccounts(input: {
    tenantId: string;
    now?: Date;
    batchSize?: number;
    afterId?: string | null;
  }): Promise<{
    scanned: number;
    notified: number;
    failures: number;
    nextAfterId: string | null;
  }> {
    const vazio = { scanned: 0, notified: 0, failures: 0, nextAfterId: null };
    if (!this.mail?.isEnabled()) return vazio;
    const now = input.now ?? new Date();
    const noticeCutoff = new Date(
      now.getTime() -
        (PASSWORD_INACTIVITY_ERASE_AFTER_DAYS -
          PASSWORD_INACTIVITY_NOTICE_LEAD_DAYS) *
          DAY_MS,
    );
    const take = Math.max(
      1,
      Math.min(500, input.batchSize ?? DEFAULT_NOTICE_BATCH),
    );
    const candidates = await this.prisma.storeCustomerAccount.findMany({
      where: {
        tenantId: input.tenantId,
        lastLoginAt: { lt: noticeCutoff },
        erasedAt: null,
        passwordHash: { not: null },
        recoveryEmailVerifiedAt: { not: null },
        ...(input.afterId ? { id: { gt: input.afterId } } : {}),
      },
      select: {
        id: true,
        name: true,
        recoveryEmail: true,
        lastLoginAt: true,
        inactivityNoticeSentAt: true,
        preferredBranchId: true,
      },
      orderBy: { id: 'asc' },
      take,
    });
    const nextAfterId =
      candidates.length === take ? candidates[candidates.length - 1].id : null;
    const pending = candidates.filter(
      (candidate) =>
        candidate.recoveryEmail !== null &&
        candidate.lastLoginAt !== null &&
        (candidate.inactivityNoticeSentAt === null ||
          candidate.inactivityNoticeSentAt <= candidate.lastLoginAt),
    );
    const active = await this.accounts.activeSince(
      input.tenantId,
      pending.map((candidate) => candidate.id),
      noticeCutoff,
    );
    let notified = 0;
    let failures = 0;
    for (const candidate of pending) {
      if (active.has(candidate.id)) continue;
      try {
        const sent = await this.notify(input.tenantId, candidate, now);
        if (sent) notified += 1;
      } catch (error) {
        failures += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'store_customer_inactivity_notice_failed',
            detail: error instanceof Error ? error.name : 'unknown',
          }),
        );
      }
    }
    return { scanned: candidates.length, notified, failures, nextAfterId };
  }

  private async notify(
    tenantId: string,
    account: {
      id: string;
      name: string | null;
      recoveryEmail: string | null;
      lastLoginAt: Date | null;
      preferredBranchId: string | null;
    },
    now: Date,
  ): Promise<boolean> {
    if (!this.mail || !account.recoveryEmail || !account.lastLoginAt)
      return false;
    const lastAccess = account.lastLoginAt;
    const erasesAt = new Date(
      Math.max(
        lastAccess.getTime() + PASSWORD_INACTIVITY_ERASE_AFTER_DAYS * DAY_MS,
        now.getTime() + PASSWORD_INACTIVITY_NOTICE_LEAD_DAYS * DAY_MS,
      ),
    );
    const store = await this.storeOf(
      tenantId,
      account.preferredBranchId,
      account.id,
    );
    const outcome = await this.mail.send({
      tenantId,
      recipient: account.recoveryEmail,
      // Um aviso por ciclo, tambem no journal do correio: o dia do ultimo
      // acesso identifica o ciclo.
      referenceId: `inactivity:${account.id}:${lastAccess.toISOString().slice(0, 10)}`,
      regionalization: store.regionalization,
      template: 'customer-account-inactivity-notice',
      data: {
        recipientName: account.name ?? 'Cliente',
        storeName: store.name,
        storeUrl: store.url,
        erasesAt,
      },
    });
    if (outcome.status !== 'SENT' && outcome.status !== 'DEDUPLICATED')
      return false;
    // So depois do envio: um aviso que nao saiu nao pode adiar a contagem dos
    // 30 dias. CAS na lapide: a conta apagada no meio nao ganha carimbo.
    const marked = await this.prisma.storeCustomerAccount.updateMany({
      where: { tenantId, id: account.id, erasedAt: null },
      data: { inactivityNoticeSentAt: now },
    });
    return marked.count === 1;
  }

  /**
   * Nome, regionalizacao e endereco da loja PREFERIDA da conta. Sem filial
   * preferida (ou ela sumiu), o nome da rede e o fuso de Sao Paulo, que e o da
   * plataforma — o texto continua certo, so sem botao.
   */
  private async storeOf(
    tenantId: string,
    branchId: string | null,
    accountId: string,
  ): Promise<{
    name: string;
    url: string | null;
    regionalization: { locale: string; timeZone: string };
  }> {
    const branch = branchId
      ? await this.prisma.branch.findFirst({
          where: { tenantId, id: branchId },
          select: { id: true, name: true, timezone: true, locale: true },
        })
      : null;
    // O cliente conhece a loja onde comprou: a marca do ultimo pedido, se houver.
    const lastTicket = branch
      ? await this.prisma.publicOrderTicket.findFirst({
          where: {
            tenantId,
            branchId: branch.id,
            storeCustomerAccountId: accountId,
          },
          orderBy: { createdAt: 'desc' },
          select: {
            brand: { select: { name: true, isActive: true } },
            brandId: true,
          },
        })
      : null;
    // Marca fora do ar responde 404: o aviso aponta para a loja principal.
    const liveBrand = lastTicket?.brand?.isActive ? lastTicket : null;
    const slug = branch
      ? await this.prisma.branchStorefrontSlug.findFirst({
          where: {
            tenantId,
            branchId: branch.id,
            brandId: liveBrand?.brandId ?? null,
            status: StorefrontSlugStatus.ACTIVE,
          },
          select: { slug: true },
          orderBy: [{ createdAt: 'asc' }],
        })
      : null;
    const origin =
      courierPortalOrigin(
        this.config.get<string>('CUSTOMER_ACCOUNT_PUBLIC_ORIGIN'),
      ) ?? courierPortalOrigin(this.config.get<string>('PUBLIC_STORE_ORIGIN'));
    return {
      name: liveBrand?.brand?.name ?? branch?.name ?? 'loja',
      url:
        slug && origin
          ? new URL(
              `/pedir/${encodeURIComponent(slug.slug)}`,
              origin,
            ).toString()
          : null,
      regionalization: {
        locale: branch?.locale ?? 'pt-BR',
        timeZone: branch?.timezone ?? 'America/Sao_Paulo',
      },
    };
  }
}
