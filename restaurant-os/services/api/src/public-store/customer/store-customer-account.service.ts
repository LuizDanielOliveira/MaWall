import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
// Importe de VALOR, e nao `import type`: o Nest injeta por `design:paramtypes`.
import { ConfigService } from '@nestjs/config';
import { Prisma, StorefrontSlugStatus } from '@prisma/client';
import { anonymizeStoreCustomerAccount } from '../../customers/data-subject.service';
import { PrismaService } from '../../database/prisma.service';
import {
  LOYALTY_SUMMARY_PROVIDER,
  type LoyaltySummary,
  type LoyaltySummaryProvider,
} from './loyalty-summary.provider';
import { maskPhoneE164 } from './store-customer-phone';
import {
  preferredBranchUnknown,
  privacyNoticeRequired,
  sessionInvalid,
} from './store-customer.errors';
import { newSessionToken } from './store-customer.guard';
import { customerContextRefOf } from '../public-order-context';
import type { UpdateMeDto } from './dto/store-customer.dto';

/** Validade ABSOLUTA do bearer, quando `CUSTOMER_SESSION_DAYS` nao vem. */
const DEFAULT_SESSION_DAYS = 90;
const MIN_SESSION_DAYS = 7;
const MAX_SESSION_DAYS = 365;

/**
 * REATIVACAO (S-08, item 2): uma conta parada ha mais de 180 dias que volta a
 * fazer login pode estar na mao de OUTRA pessoa — operadoras reciclam numero.
 * O login segue, mas os enderecos somem e o aviso de privacidade e pedido de
 * novo; a tela diz "Conta reativada — enderecos apagados por seguranca".
 */
export const REACTIVATION_AFTER_MS = 180 * 24 * 60 * 60 * 1_000;

/**
 * ANONIMIZACAO POR INATIVIDADE: 730 dias sem login (recurso de retencao
 * `store-customer-account`, `retention-policy.ts`). O motor de retencao nao
 * sabe anonimizar coluna; o executor declarado la e `anonymizeInactiveAccounts`
 * daqui, e `retention-policy.spec.ts` confere que o simbolo existe.
 */
export const INACTIVITY_ANONYMIZE_AFTER_DAYS = 730;
const DEFAULT_ANONYMIZE_BATCH = 200;

export type StoreCustomerProfileView = {
  /** Identidade estavel da conta, NAO uma credencial. */
  customerContextRef: string;
  name: string | null;
  phoneMasked: string;
  /** Own authenticated profile only; never returned from OTP/login discovery. */
  phone: string;
  /** ISO de `createdAt` — "cliente desde". */
  since: string;
  preferredBranchSlug: string | null;
  /** `null` ate a B3 plugar `LOYALTY_SUMMARY_PROVIDER`, ou com o clube desligado. */
  loyalty: LoyaltySummary | null;
  /** Escondido na tela ate existir provedor (D9): os dois `false`. */
  notifications: { whatsapp: false; push: false };
  recoveryEmailVerified: boolean;
  recoveryEmailMasked: string | null;
  /** Explicit optional permission for store offers, independent of login/SMS. */
  marketingOptIn: boolean;
};

export type VerifiedLogin = {
  sessionToken: string;
  account: {
    customerContextRef: string;
    name: string | null;
    phoneMasked: string;
    since: string;
    isNew: boolean;
  };
  /** A conta voltou depois de 180 d e teve os enderecos apagados (S-08). */
  reactivated: boolean;
};

/**
 * A CONTA DO CLIENTE DA LOJA — uma pessoa, um telefone, varias filiais da rede.
 *
 * Modelo `tenant`-class (sem `branchId`) por definicao: quem pede em duas
 * unidades da mesma rede e UMA conta. Toda consulta deste arquivo leva
 * `tenantId` literal e uma chave de identidade (`id`, `phoneE164`,
 * `accountId`), e cada uma esta declarada em `TENANT_WIDE_ALLOWLIST`
 * (`scripts/check-public-store-isolation.mjs`, D24).
 *
 * O QUE ESTE SERVICO NAO FAZ: nao envia codigo nem confere codigo — isso e
 * `StoreCustomerOtpService`. Ele comeca onde o codigo ja foi provado
 * (`loginVerified`) e cuida da conta, da sessao e do perfil.
 */
@Injectable()
export class StoreCustomerAccountService {
  private readonly logger = new Logger(StoreCustomerAccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    /*
     * A TOMADA DO CLUBE (B3). `@Optional()` porque o clube nasce depois desta
     * frente e porque um `GET /me` sem clube e um `GET /me` valido: `loyalty:
     * null`. Ver `loyalty-summary.provider.ts`.
     */
    @Optional()
    @Inject(LOYALTY_SUMMARY_PROVIDER)
    private readonly loyalty?: LoyaltySummaryProvider,
  ) {}

  sessionAbsoluteDays(): number {
    const raw = Number(
      this.config.get<string | number>(
        'CUSTOMER_SESSION_DAYS',
        DEFAULT_SESSION_DAYS,
      ),
    );
    if (!Number.isFinite(raw)) return DEFAULT_SESSION_DAYS;
    return Math.min(
      MAX_SESSION_DAYS,
      Math.max(MIN_SESSION_DAYS, Math.trunc(raw)),
    );
  }

  /**
   * A SEGUNDA METADE DO `verify`: o codigo ja foi provado para `phoneE164`.
   *
   * ORDEM, e por que ela importa:
   *   1. decide se o aviso de privacidade e obrigatorio (conta nova ou
   *      reativada) ANTES de qualquer escrita — a recusa 400 deixa o desafio
   *      intacto, e a tela reenvia com o aceite marcado;
   *   2. numa transacao: cria/atualiza a conta (consentimento com carimbo do
   *      SERVIDOR, nunca do corpo), apaga os enderecos na reativacao, emite a
   *      sessao nova e revoga a que o aparelho apresentou (rotacao, S-07).
   *
   * A CORRIDA DA CRIACAO (revisao adversarial 1b, M4b): dois `verify` para o
   * MESMO telefone novo ao mesmo tempo (duas filiais, dois aparelhos) leem
   * `existing = null` os dois e os dois tentam `create`. O segundo estoura o
   * `@@unique([tenantId, phoneE164])` (P2002) — e no Postgres um erro dentro
   * da transacao ABORTA a transacao: reler a conta "dentro" nao funciona,
   * toda instrucao seguinte falha com 25P02. Por isso a saida e refazer a
   * decisao INTEIRA uma vez: o rollback desfez tudo (inclusive o consumo do
   * codigo, que e por CAS no `beforeIssue` e volta a valer), a releitura
   * encontra a conta que o vencedor criou, e o perdedor segue pelo ramo
   * `existing` — uma conta, duas sessoes, nenhum 500.
   */
  async loginVerified(input: {
    tenantId: string;
    branchId: string;
    phoneE164: string;
    privacyNoticeVersion?: string | null;
    /** Sessao que o aparelho ja tinha (Bearer no `verify`); e revogada. */
    rotateSessionId?: string | null;
    now?: Date;
    /**
     * Gancho DENTRO da transacao, antes de a sessao nascer: e por ele que o
     * `StoreCustomerOtpService` consome o desafio por CAS. Se lancar, nada
     * (conta, sessao, consumo) e gravado.
     */
    beforeIssue?: (tx: Prisma.TransactionClient) => Promise<void>;
  }): Promise<VerifiedLogin> {
    try {
      return await this.loginVerifiedOnce(input);
    } catch (error) {
      // So a colisao da criacao merece a segunda passagem; e so uma: na
      // segunda a conta existe, e qualquer outro erro sobe intacto.
      if (!isUniquePhoneCollision(error)) throw error;
      return this.loginVerifiedOnce(input);
    }
  }

  private async loginVerifiedOnce(
    input: Parameters<StoreCustomerAccountService['loginVerified']>[0],
  ): Promise<VerifiedLogin> {
    const now = input.now ?? new Date();
    const existing = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: input.tenantId, phoneE164: input.phoneE164 },
      select: {
        id: true,
        name: true,
        createdAt: true,
        lastLoginAt: true,
        erasedAt: true,
      },
    });

    const isNew = !existing;
    const reactivated =
      !!existing &&
      existing.lastLoginAt !== null &&
      now.getTime() - existing.lastLoginAt.getTime() > REACTIVATION_AFTER_MS;
    const noticeVersion = input.privacyNoticeVersion?.trim() || null;
    if ((isNew || reactivated) && !noticeVersion) {
      throw privacyNoticeRequired(reactivated);
    }

    const expiresAt = new Date(
      now.getTime() + this.sessionAbsoluteDays() * 24 * 60 * 60 * 1_000,
    );
    const session = newSessionToken();

    const account = await this.prisma.$transaction(async (tx) => {
      if (input.beforeIssue) await input.beforeIssue(tx);
      let accountId: string;
      let name: string | null;
      let createdAt: Date;
      if (!existing) {
        const created = await tx.storeCustomerAccount.create({
          data: {
            tenantId: input.tenantId,
            phoneE164: input.phoneE164,
            privacyNoticeVersion: noticeVersion,
            // O INSTANTE e do servidor: um carimbo escolhido pelo interessado
            // nao prova nada (mesma regra do aceite do pedido, LGPD-05).
            privacyConsentAt: now,
            preferredBranchId: input.branchId,
            lastLoginAt: now,
          },
          select: { id: true, name: true, createdAt: true },
        });
        accountId = created.id;
        name = created.name;
        createdAt = created.createdAt;
      } else {
        accountId = existing.id;
        name = existing.name;
        createdAt = existing.createdAt;
        await tx.storeCustomerAccount.updateMany({
          where: { tenantId: input.tenantId, id: existing.id },
          data: {
            lastLoginAt: now,
            ...(noticeVersion
              ? { privacyNoticeVersion: noticeVersion, privacyConsentAt: now }
              : {}),
          },
        });
        if (reactivated) {
          await tx.storeCustomerAddress.deleteMany({
            where: { tenantId: input.tenantId, accountId: existing.id },
          });
        }
      }

      if (input.rotateSessionId) {
        // So a sessao DESTA conta: um Bearer de outra conta no `verify` nao
        // pode revogar nada alheio.
        await tx.storeCustomerSession.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.rotateSessionId,
            accountId,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
      }

      await tx.storeCustomerSession.create({
        data: {
          tenantId: input.tenantId,
          accountId,
          tokenHash: session.hash,
          expiresAt,
          lastSeenAt: now,
          rotatedFromId: input.rotateSessionId ?? null,
        },
        select: { id: true },
      });

      return { id: accountId, name, createdAt };
    });

    return {
      sessionToken: session.token,
      account: {
        customerContextRef: customerContextRefOf(account.id),
        name: account.name,
        phoneMasked: maskPhoneE164(input.phoneE164),
        since: account.createdAt.toISOString(),
        isNew,
      },
      reactivated,
    };
  }

  /** `POST /auth/logout`: revoga a sessao apresentada. Idempotente. */
  async revokeSession(input: {
    tenantId: string;
    sessionId: string;
    now?: Date;
  }): Promise<void> {
    await this.prisma.storeCustomerSession.updateMany({
      where: {
        tenantId: input.tenantId,
        id: input.sessionId,
        revokedAt: null,
      },
      data: { revokedAt: input.now ?? new Date() },
    });
  }

  /** O perfil do `GET /me` — sem os enderecos, que `StoreCustomerAddressService` traz. */
  async profile(input: {
    tenantId: string;
    accountId: string;
  }): Promise<StoreCustomerProfileView | null> {
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: input.tenantId, id: input.accountId },
      select: {
        name: true,
        phoneE164: true,
        createdAt: true,
        preferredBranchId: true,
        erasedAt: true,
        recoveryEmail: true,
        recoveryEmailVerifiedAt: true,
        marketingOptInAt: true,
      },
    });
    if (!account || account.erasedAt !== null) return null;

    const preferredBranchSlug = account.preferredBranchId
      ? await this.slugOfBranch(input.tenantId, account.preferredBranchId)
      : null;

    let loyalty: LoyaltySummary | null = null;
    if (this.loyalty) {
      try {
        loyalty = await this.loyalty.summaryFor({
          tenantId: input.tenantId,
          accountId: input.accountId,
        });
      } catch (error) {
        // O clube nunca derruba o perfil: sem resumo a tela mostra "sem clube".
        this.logger.warn(
          JSON.stringify({
            event: 'store_customer_loyalty_summary_failed',
            detail: error instanceof Error ? error.name : 'unknown',
          }),
        );
      }
    }

    return {
      customerContextRef: customerContextRefOf(input.accountId),
      name: account.name,
      phoneMasked: maskPhoneE164(account.phoneE164),
      phone: account.phoneE164,
      since: account.createdAt.toISOString(),
      preferredBranchSlug,
      loyalty,
      notifications: { whatsapp: false, push: false },
      recoveryEmailVerified: account.recoveryEmailVerifiedAt != null,
      recoveryEmailMasked: account.recoveryEmail
        ? account.recoveryEmail.replace(/^(.).*(@.*)$/, '$1••••$2')
        : null,
      marketingOptIn: account.marketingOptInAt != null,
    };
  }

  /** `PUT /me`: nome e filial preferida. Devolve o perfil atualizado. */
  async updateProfile(input: {
    tenantId: string;
    accountId: string;
    dto: UpdateMeDto;
  }): Promise<StoreCustomerProfileView | null> {
    const data: { name?: string | null; preferredBranchId?: string | null } =
      {};
    if (input.dto.name !== undefined) {
      const name = input.dto.name?.replace(/\s+/g, ' ').trim() ?? '';
      data.name = name.length > 0 ? name.slice(0, 60) : null;
    }
    if (input.dto.preferredBranchSlug !== undefined) {
      if (input.dto.preferredBranchSlug === null) {
        data.preferredBranchId = null;
      } else {
        const branchId = await this.branchIdOfSlug(
          input.tenantId,
          input.dto.preferredBranchSlug,
        );
        if (!branchId) throw preferredBranchUnknown();
        data.preferredBranchId = branchId;
      }
    }
    if (input.dto.marketingOptIn !== undefined) {
      if (typeof input.dto.marketingOptIn !== 'boolean')
        throw new BadRequestException('Confira sua preferencia de ofertas.');
      const optedIn = input.dto.marketingOptIn;
      const now = new Date();
      await this.prisma.$transaction(async (tx) => {
        // The update locks the account before reading its explicit CRM binding,
        // serializing consent with erasure; no phone lookup/adoption is allowed.
        const changed = await tx.storeCustomerAccount.updateMany({
          where: {
            tenantId: input.tenantId,
            id: input.accountId,
            erasedAt: null,
          },
          data: { ...data, marketingOptInAt: optedIn ? now : null },
        });
        if (changed.count !== 1) throw sessionInvalid();
        const bound = await tx.storeCustomerAccount.findFirst({
          where: {
            tenantId: input.tenantId,
            id: input.accountId,
            erasedAt: null,
          },
          select: {
            crmCustomerId: true,
            crmCustomer: {
              select: { branchId: true, preferences: true, updatedAt: true },
            },
          },
        });
        if (!bound?.crmCustomerId || !bound.crmCustomer) return;
        const previous = bound.crmCustomer.preferences;
        const preferences: Prisma.InputJsonObject = {
          ...(previous &&
          typeof previous === 'object' &&
          !Array.isArray(previous)
            ? previous
            : {}),
          marketingOptIn: optedIn,
          marketingConsentAt: optedIn ? now.toISOString() : null,
          marketingRevokedAt: optedIn ? null : now.toISOString(),
          marketingNoticeVersion: 'store-offers-v1',
        };
        const mirrored = await tx.customer.updateMany({
          where: {
            tenantId: input.tenantId,
            branchId: bound.crmCustomer.branchId,
            id: bound.crmCustomerId,
            updatedAt: bound.crmCustomer.updatedAt,
          },
          data: { preferences },
        });
        // Preserve a concurrent owner edit to CRM metadata instead of replacing
        // it with the earlier JSON snapshot; account and CRM roll back together.
        if (mirrored.count !== 1)
          throw new ConflictException({
            code: 'CUSTOMER_PREFERENCE_CHANGED',
            message:
              'Seus dados mudaram. Confira a preferencia e salve novamente.',
          });
      });
    } else if (Object.keys(data).length > 0) {
      await this.prisma.storeCustomerAccount.updateMany({
        where: {
          tenantId: input.tenantId,
          id: input.accountId,
          erasedAt: null,
        },
        data,
      });
    }
    return this.profile(input);
  }

  /**
   * O EXECUTOR DA RETENCAO (`retention-policy.ts`, recurso
   * `store-customer-account`; job `store-customer.anonymize`, diario):
   * toda conta do tenant sem login ha 730 dias vira lapide.
   *
   * O QUE ACONTECE com cada uma esta em `anonymizeStoreCustomerAccount`
   * (`customers/data-subject.service.ts`), a MESMA rotina do pedido do titular
   * — uma so escrita para as duas saidas, para que "anonimizar" signifique a
   * mesma coisa nos dois caminhos. Aqui o saldo sai por `EXPIRE` (venceu com a
   * inatividade); no pedido do titular sai por `ADJUST`.
   *
   * IDEMPOTENTE: a conta ja anonimizada tem `erasedAt` e o `where` a exclui;
   * a segunda passagem devolve `anonymized: 0`. UMA TRANSACAO POR CONTA, e nao
   * uma para o lote: uma conta que falha (lock, timeout) nao segura as outras
   * e nao desfaz o que ja foi feito.
   */
  async anonymizeInactiveAccounts(input: {
    tenantId: string;
    now?: Date;
    batchSize?: number;
  }): Promise<{ scanned: number; anonymized: number; failures: number }> {
    const now = input.now ?? new Date();
    const cutoff = new Date(
      now.getTime() - INACTIVITY_ANONYMIZE_AFTER_DAYS * 24 * 60 * 60 * 1_000,
    );
    const take = Math.max(
      1,
      Math.min(1_000, input.batchSize ?? DEFAULT_ANONYMIZE_BATCH),
    );
    const candidates = await this.prisma.storeCustomerAccount.findMany({
      where: {
        tenantId: input.tenantId,
        erasedAt: null,
        lastLoginAt: { lt: cutoff },
      },
      select: { id: true },
      orderBy: { lastLoginAt: 'asc' },
      take,
    });

    let anonymized = 0;
    let failures = 0;
    for (const candidate of candidates) {
      try {
        const result = await this.prisma.$transaction((tx) =>
          anonymizeStoreCustomerAccount(tx, {
            tenantId: input.tenantId,
            accountId: candidate.id,
            now,
            ledgerKind: 'EXPIRE',
          }),
        );
        if (!result.skipped) anonymized += 1;
      } catch (error) {
        failures += 1;
        // Sem o id da conta: o log e da plataforma e um identificador de
        // cliente nele nao ajuda a diagnosticar nada que o erro ja nao diga.
        this.logger.warn(
          JSON.stringify({
            event: 'store_customer_anonymize_failed',
            detail: error instanceof Error ? error.name : 'unknown',
          }),
        );
      }
    }
    return { scanned: candidates.length, anonymized, failures };
  }

  private async slugOfBranch(
    tenantId: string,
    branchId: string,
  ): Promise<string | null> {
    const row = await this.prisma.branchStorefrontSlug.findFirst({
      where: { tenantId, branchId, status: StorefrontSlugStatus.ACTIVE },
      select: { slug: true },
    });
    return row?.slug ?? null;
  }

  /**
   * O slug PUBLICO vira `branchId` — dentro do tenant. A tabela de slugs e
   * `branchRequired`, mas aqui a filial e o que se procura: a chave de
   * identidade e o `slug` (unico global), declarada na allowlist.
   */
  private async branchIdOfSlug(
    tenantId: string,
    slug: string,
  ): Promise<string | null> {
    const row = await this.prisma.branchStorefrontSlug.findFirst({
      where: { tenantId, slug, status: StorefrontSlugStatus.ACTIVE },
      select: { branchId: true },
    });
    return row?.branchId ?? null;
  }
}

/**
 * O P2002 do `@@unique([tenantId, phoneE164])` na criacao da conta — e SO
 * ele: um P2002 de outra tabela (sessao, endereco) nao e a corrida da
 * criacao e nao ganha segunda passagem. O `target` vem do Prisma como a
 * lista de colunas do indice violado.
 */
function isUniquePhoneCollision(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code !== 'P2002') return false;
  const target = (error.meta as { target?: unknown } | undefined)?.target;
  const columns = Array.isArray(target)
    ? target.map(String)
    : typeof target === 'string'
      ? [target]
      : [];
  return columns.length === 0 || columns.includes('phoneE164');
}
