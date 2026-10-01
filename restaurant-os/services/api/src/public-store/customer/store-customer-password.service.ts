import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type StoreCustomerAccount } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { CaptchaService } from '../../antifraud/captcha.service';
import type { QuoteQuotaStore } from '../../common/quota-window.store';
import { PrismaService } from '../../database/prisma.service';
import { MailService } from '../../mail/mail.service';
import { resolvePublicStoreIpHashSalt } from '../../rate-limit/account-rate-limit.tracker';
import { customerContextRefOf } from '../public-order-context';
import type { ResolvedStore } from '../public-store-resolver.service';
import { QUOTE_QUOTA_STORE } from '../quote-quota.service';
import type {
  CustomerPasswordForgotDto,
  CustomerPasswordLoginDto,
  CustomerPasswordRegisterDto,
} from './dto/store-customer-password.dto';
import {
  StoreCustomerAccountService,
  type VerifiedLogin,
} from './store-customer-account.service';
import {
  maskPhoneE164,
  normalizeBrazilianMobile,
} from './store-customer-phone';
import { newSessionToken } from './store-customer.guard';
import {
  ensureCustomerBranchContact,
  lockCustomerStoreIdentity,
} from './store-customer-crm';

export type CustomerEmailDelivery = 'SENT' | 'UNAVAILABLE' | 'FAILED';
type TokenKind = 'VERIFY_EMAIL' | 'PASSWORD_RESET';
type PasswordLogin = VerifiedLogin & {
  recoveryEmailVerified: boolean;
  recoveryEmailDelivery?: CustomerEmailDelivery;
};
const HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
};
const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
const invalidCredentials = () =>
  new UnauthorizedException({
    code: 'CUSTOMER_CREDENTIALS_INVALID',
    message: 'Telefone ou senha incorretos.',
  });
const invalidToken = () =>
  new BadRequestException({
    code: 'CUSTOMER_AUTH_TOKEN_INVALID',
    message: 'Este link expirou ou ja foi utilizado. Solicite outro.',
  });

/** Password possession authorizes this account; phone is only its tenant-scoped identifier. */
@Injectable()
export class StoreCustomerPasswordService {
  private decoyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(QUOTE_QUOTA_STORE) private readonly quota: QuoteQuotaStore,
    private readonly captcha: CaptchaService,
    private readonly accounts: StoreCustomerAccountService,
    private readonly mail: MailService,
  ) {}

  async register(
    store: ResolvedStore,
    dto: CustomerPasswordRegisterDto,
    ip: string,
  ): Promise<PasswordLogin> {
    const phone = await this.admit(store, dto, ip, 'register', 5);
    const passwordHash = await this.hashPassword(dto.password);
    const name = dto.name?.replace(/\s+/g, ' ').trim() || null;
    const email = dto.email?.trim().toLowerCase() || null;
    if (
      (dto.name !== undefined && !name) ||
      (dto.email !== undefined &&
        (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    )
      throw new BadRequestException('Confira seu nome e e-mail.');
    if (!dto.privacyNoticeVersion && !dto.privacyNoticePresentedVersion)
      throw new BadRequestException(
        'O aviso de privacidade precisa ser apresentado.',
      );
    const now = new Date();
    let result: { account: StoreCustomerAccount; login: VerifiedLogin };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        await lockCustomerStoreIdentity(tx, store.tenantId, store.branchId);
        // Never adopt an OTP account, CRM row or guest order solely from a claimed phone.
        const contact = await tx.customer.create({
          data: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            name: name ?? 'Cliente da loja',
            phone,
            privacyConsentAt: dto.privacyNoticeVersion ? now : null,
            preferences: {
              source: 'PUBLIC_CUSTOMER_PASSWORD',
              phoneVerified: false,
              marketingOptIn: dto.marketingOptIn === true,
              marketingConsentAt:
                dto.marketingOptIn === true ? now.toISOString() : null,
              privacyNoticeVersion: dto.privacyNoticeVersion,
              privacyNoticePresentedVersion: dto.privacyNoticePresentedVersion,
              privacyNoticePresentedAt: dto.privacyNoticePresentedVersion
                ? now.toISOString()
                : null,
            },
          },
        });
        const account = await tx.storeCustomerAccount.create({
          data: {
            tenantId: store.tenantId,
            phoneE164: phone,
            name,
            passwordHash,
            recoveryEmail: email,
            passwordChangedAt: now,
            crmCustomerId: contact.id,
            preferredBranchId: store.branchId,
            privacyNoticeVersion: dto.privacyNoticeVersion,
            privacyConsentAt: dto.privacyNoticeVersion ? now : null,
            privacyNoticePresentedVersion: dto.privacyNoticePresentedVersion,
            privacyNoticePresentedAt: dto.privacyNoticePresentedVersion
              ? now
              : null,
            marketingOptInAt: dto.marketingOptIn === true ? now : null,
            lastLoginAt: now,
          },
        });
        await ensureCustomerBranchContact(
          tx,
          store.tenantId,
          store.branchId,
          account.id,
        );
        return {
          account,
          login: await this.issueSession(tx, account, true, now),
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'REGISTRATION_UNAVAILABLE',
          message:
            'Nao foi possivel criar esta conta. Tente entrar ou recuperar sua senha.',
        });
      }
      throw error;
    }
    const delivery = email
      ? await this.sendLink(store, result.account, 'VERIFY_EMAIL')
      : undefined;
    return {
      ...result.login,
      recoveryEmailVerified: false,
      ...(delivery ? { recoveryEmailDelivery: delivery } : {}),
    };
  }

  async login(
    store: ResolvedStore,
    dto: CustomerPasswordLoginDto,
    ip: string,
  ): Promise<PasswordLogin> {
    const phone = await this.admit(store, dto, ip, 'login', 10);
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: store.tenantId, phoneE164: phone, erasedAt: null },
    });
    this.decoyHash ??= argon2.hash(randomBytes(32), HASH_OPTIONS);
    const hash = account?.passwordHash ?? (await this.decoyHash);
    let valid = false;
    try {
      valid = await argon2.verify(hash, dto.password);
    } catch {
      /* Uniform refusal; never log credentials. */
    }
    if (!valid || !account?.passwordHash) throw invalidCredentials();
    return this.prisma.$transaction(async (tx) => {
      await lockCustomerStoreIdentity(tx, store.tenantId, store.branchId);
      await this.lockAccount(tx, store.tenantId, account.id);
      // Password reset/erasure raced with expensive hashing: the old proof must not issue a session.
      const current = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: account.id,
          passwordHash: hash,
          erasedAt: null,
        },
      });
      if (!current) throw invalidCredentials();
      const now = new Date();
      const refreshed = await tx.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: current.id, erasedAt: null },
        data: { lastLoginAt: now },
      });
      if (refreshed.count !== 1) throw invalidCredentials();
      await ensureCustomerBranchContact(
        tx,
        store.tenantId,
        store.branchId,
        current.id,
      );
      return {
        ...(await this.issueSession(tx, current, false, now)),
        recoveryEmailVerified: current.recoveryEmailVerifiedAt !== null,
      };
    });
  }

  async forgot(
    store: ResolvedStore,
    dto: CustomerPasswordForgotDto,
    ip: string,
  ): Promise<{ accepted: true }> {
    const phone = await this.admit(store, dto, ip, 'forgot', 3);
    // This check is global and precedes the lookup, so availability never reveals an account.
    if (!this.mailAvailable())
      throw new ServiceUnavailableException({
        code: 'MAIL_UNAVAILABLE',
        message:
          'A recuperacao por e-mail ainda nao esta disponivel. Tente novamente mais tarde.',
      });
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: {
        tenantId: store.tenantId,
        phoneE164: phone,
        erasedAt: null,
        recoveryEmailVerifiedAt: { not: null },
        passwordHash: { not: null },
      },
    });
    if (account) await this.sendLink(store, account, 'PASSWORD_RESET');
    return { accepted: true };
  }

  async resend(
    store: ResolvedStore,
    accountId: string,
  ): Promise<{ accepted: true; delivery: CustomerEmailDelivery }> {
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: store.tenantId, id: accountId, erasedAt: null },
    });
    if (!account) throw invalidCredentials();
    if (account.recoveryEmailVerifiedAt)
      throw new ConflictException({
        code: 'CUSTOMER_EMAIL_ALREADY_VERIFIED',
        message: 'Seu e-mail ja esta confirmado.',
      });
    return {
      accepted: true,
      delivery: await this.sendLink(store, account, 'VERIFY_EMAIL'),
    };
  }

  /** Adding recovery is optional and needs the current password; an established address is immutable here. */
  async addRecoveryEmail(
    store: ResolvedStore,
    accountId: string,
    emailInput: string,
    password: string,
  ) {
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: store.tenantId, id: accountId, erasedAt: null },
    });
    if (
      !account?.passwordHash ||
      !(await argon2.verify(account.passwordHash, password).catch(() => false))
    )
      throw invalidCredentials();
    const email = emailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
      throw new BadRequestException('Confira seu e-mail.');
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, store.tenantId, accountId);
      const current = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: accountId,
          erasedAt: null,
          passwordHash: account.passwordHash,
        },
      });
      if (!current) throw invalidCredentials();
      if (current.recoveryEmail && current.recoveryEmail !== email)
        throw new ConflictException({
          code: 'CUSTOMER_EMAIL_ALREADY_SET',
          message:
            'Este cadastro já possui um e-mail de recuperação. Preserve o endereço existente.',
        });
      if (current.recoveryEmailVerifiedAt) return current;
      await tx.storeCustomerAccount.updateMany({
        where: {
          tenantId: store.tenantId,
          id: accountId,
          erasedAt: null,
          recoveryEmail: current.recoveryEmail,
        },
        data: { recoveryEmail: email },
      });
      return { ...current, recoveryEmail: email };
    });
    return {
      accepted: true as const,
      delivery: updated.recoveryEmailVerifiedAt
        ? undefined
        : await this.sendLink(store, updated, 'VERIFY_EMAIL'),
    };
  }

  async consumeLink(
    store: ResolvedStore,
    token: string,
    kind: TokenKind,
    password?: string,
  ): Promise<void> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalidToken();
    const hash = tokenHash(token);
    const row = await this.prisma.storeCustomerAuthToken.findFirst({
      where: {
        tenantId: store.tenantId,
        tokenHash: hash,
        kind,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (!row) throw invalidToken();
    const passwordHash =
      kind === 'PASSWORD_RESET'
        ? await this.hashPassword(password ?? '')
        : null;
    await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, store.tenantId, row.accountId);
      const now = new Date();
      const account = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: row.accountId,
          erasedAt: null,
          recoveryEmail: { not: null },
          ...(kind === 'PASSWORD_RESET'
            ? { recoveryEmailVerifiedAt: { not: null } }
            : {}),
        },
      });
      if (!account) throw invalidToken();
      const consumed = await tx.storeCustomerAuthToken.updateMany({
        where: {
          tenantId: store.tenantId,
          accountId: row.accountId,
          id: row.id,
          kind,
          tokenHash: hash,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) throw invalidToken();
      await tx.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: row.accountId, erasedAt: null },
        data:
          kind === 'VERIFY_EMAIL'
            ? { recoveryEmailVerifiedAt: now }
            : { passwordHash, passwordChangedAt: now },
      });
      if (kind === 'PASSWORD_RESET') {
        await tx.storeCustomerDeviceSession.updateMany({
          where: {
            tenantId: store.tenantId,
            accountId: row.accountId,
            revokedAt: null,
          },
          data: {
            revokedAt: now,
            rotationSecretRef: null,
            rotationValidUntil: null,
          },
        });
        await tx.storeCustomerSession.updateMany({
          where: {
            tenantId: store.tenantId,
            accountId: row.accountId,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        await tx.storeCustomerAuthToken.updateMany({
          where: {
            tenantId: store.tenantId,
            accountId: row.accountId,
            consumedAt: null,
          },
          data: { consumedAt: now },
        });
      }
    });
  }

  private async admit(
    store: ResolvedStore,
    dto: CustomerPasswordForgotDto,
    ip: string,
    action: string,
    limit: number,
  ): Promise<string> {
    const phone = normalizeBrazilianMobile(dto.phone);
    const salt = resolvePublicStoreIpHashSalt(this.config);
    // Count before Argon/captcha network requests. Redis degradation fails closed.
    for (const [subject, cap] of [
      [`ip:${ip}`, 30],
      [`phone:${phone ?? dto.phone}`, limit],
    ] as const) {
      const digest = createHmac('sha256', salt).update(subject).digest('hex');
      const reservation = await this.quota.reserve(
        `closed:customer-password:${store.tenantId}:${action}:${digest}`,
        cap,
        3600_000,
      );
      if (reservation.degraded)
        throw new ServiceUnavailableException({
          code: 'CUSTOMER_AUTH_UNAVAILABLE',
          message: 'Nao foi possivel entrar agora. Tente novamente.',
        });
      if (!reservation.allowed) throw invalidCredentials();
    }
    if (
      (await this.captcha.verify(dto.captchaToken, ip, 'customer-login')) !==
      'passed'
    ) {
      throw new BadRequestException({
        code: 'CAPTCHA_FAILED',
        message: 'Confirme a verificacao de seguranca e tente novamente.',
      });
    }
    if (!phone) throw invalidCredentials();
    return phone;
  }

  private hashPassword(password: string): Promise<string> {
    const characterCount = Array.from(password).length;
    if (characterCount < 5 || characterCount > 128)
      throw new BadRequestException({
        code: 'CUSTOMER_PASSWORD_INVALID',
        message: 'Use uma senha de 5 a 128 caracteres.',
      });
    return argon2.hash(password, HASH_OPTIONS);
  }

  private async lockAccount(
    tx: Prisma.TransactionClient,
    tenantId: string,
    accountId: string,
  ): Promise<void> {
    const key = `customer-password:${tenantId}:${accountId}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL AS "locked"`;
    await tx.$queryRaw`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId"=${tenantId} AND "id"=${accountId} FOR UPDATE`;
  }

  private async issueSession(
    tx: Prisma.TransactionClient,
    account: StoreCustomerAccount,
    isNew: boolean,
    now: Date,
  ): Promise<VerifiedLogin> {
    const session = newSessionToken();
    await tx.storeCustomerSession.create({
      data: {
        tenantId: account.tenantId,
        accountId: account.id,
        tokenHash: session.hash,
        expiresAt: new Date(
          now.getTime() + this.accounts.sessionAbsoluteDays() * 86400_000,
        ),
        lastSeenAt: now,
      },
    });
    return {
      sessionToken: session.token,
      account: {
        customerContextRef: customerContextRefOf(account.id),
        name: account.name,
        phoneMasked: maskPhoneE164(account.phoneE164),
        since: account.createdAt.toISOString(),
        isNew,
      },
      reactivated: false,
    };
  }

  private mailAvailable(): boolean {
    if (
      !this.mail.isEnabled() ||
      this.config.get('MAIL_PROVIDER') !== 'resend' ||
      !/^(sealed|scoped):v\d+:/.test(
        this.config.get<string>('MAIL_PROVIDER_SECRET_REF') ?? '',
      )
    )
      return false;
    try {
      const origin = new URL(
        this.config.get<string>('CUSTOMER_ACCOUNT_PUBLIC_ORIGIN') ?? '',
      );
      return (
        origin.protocol === 'https:' &&
        !origin.username &&
        !origin.password &&
        origin.pathname === '/' &&
        !origin.search &&
        !origin.hash
      );
    } catch {
      return false;
    }
  }

  private async sendLink(
    store: ResolvedStore,
    account: StoreCustomerAccount,
    kind: TokenKind,
  ): Promise<CustomerEmailDelivery> {
    if (!this.mailAvailable() || !account.recoveryEmail) return 'UNAVAILABLE';
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + (kind === 'PASSWORD_RESET' ? 30 * 60_000 : 24 * 3600_000),
    );
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, store.tenantId, account.id);
      const current = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: account.id,
          recoveryEmail: account.recoveryEmail,
          erasedAt: null,
        },
      });
      if (!current) return null;
      await tx.storeCustomerAuthToken.updateMany({
        where: {
          tenantId: store.tenantId,
          accountId: account.id,
          kind,
          consumedAt: null,
        },
        data: { consumedAt: now },
      });
      return tx.storeCustomerAuthToken.create({
        data: {
          tenantId: store.tenantId,
          accountId: account.id,
          kind,
          tokenHash: tokenHash(token),
          expiresAt,
        },
      });
    });
    if (!row) return 'FAILED';
    const url = new URL(
      `/pedir/${encodeURIComponent(store.slug)}`,
      this.config.get<string>('CUSTOMER_ACCOUNT_PUBLIC_ORIGIN'),
    );
    url.hash = `customer-action=${kind === 'PASSWORD_RESET' ? 'reset-password' : 'verify-email'}&token=${token}`;
    try {
      const outcome = await this.mail.send({
        tenantId: store.tenantId,
        recipient: account.recoveryEmail,
        referenceId: row.id,
        regionalization: { locale: store.locale, timeZone: store.timezone },
        template:
          kind === 'PASSWORD_RESET'
            ? 'password-recovery'
            : 'customer-email-verification',
        data: {
          recipientName: account.name ?? 'Cliente',
          actionUrl: url.toString(),
          expiresAt,
        },
      });
      return outcome.status === 'SENT'
        ? 'SENT'
        : outcome.status === 'SKIPPED_DISABLED'
          ? 'UNAVAILABLE'
          : 'FAILED';
    } catch {
      return 'FAILED';
    }
  }
}
