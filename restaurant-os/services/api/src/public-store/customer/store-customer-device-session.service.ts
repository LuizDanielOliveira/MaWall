import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { CookieOptions, Request, Response } from 'express';
import { PrismaService } from '../../database/prisma.service';
import { SecretResolverService } from '../../secrets/secret-resolver.service';
import { BrowserOriginPolicy } from '../../security/browser-origin-policy';
import { customerContextRefOf } from '../public-order-context';
import type { ResolvedStore } from '../public-store-resolver.service';
import { publicStoreTokenKeyring } from '../public-store-token-keyring';
import { tenantRefOf } from '../storefront-vitrine';
import type { VerifiedLogin } from './store-customer-account.service';
import {
  ensureCustomerBranchContact,
  lockCustomerStoreIdentity,
} from './store-customer-crm';
import { sessionInvalid } from './store-customer.errors';
import { hashSessionToken, newSessionToken } from './store-customer.guard';
import { maskPhoneE164 } from './store-customer-phone';

export const CUSTOMER_ACCESS_MS = 15 * 60_000;
export const CUSTOMER_DEVICE_MS = 365 * 24 * 3600_000;
export const CUSTOMER_ROTATION_RETRY_MS = 30_000;
type Rotation = {
  refreshToken: string;
  sessionToken: string;
  sessionExpiresAt: string;
};
const validToken = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const equal = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Separate from staff identity: the cookie can only issue short-lived public-customer bearers. */
@Injectable()
export class StoreCustomerDeviceSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
  ) {}

  assertTransport(request: Pick<Request, 'headers'>): void {
    const origin = request.headers.origin;
    if (
      typeof origin !== 'string' ||
      !new BrowserOriginPolicy(this.config).isPublicOrigin(origin) ||
      request.headers['sec-fetch-site'] === 'cross-site' ||
      request.headers['x-customer-session-transport'] !== 'cookie-v1'
    )
      throw new ForbiddenException({
        code: 'CUSTOMER_SESSION_ORIGIN_INVALID',
        message: 'Abra a loja novamente para entrar.',
      });
  }

  private names(tenantId: string, secret: string) {
    const prefix =
      this.config.get('NODE_ENV') === 'production' ? '__Secure-' : '';
    const ref = tenantRefOf(tenantId, secret);
    return {
      refresh: `${prefix}mw_customer_refresh_${ref}`,
      csrf: `${prefix}mw_customer_csrf_${ref}`,
    };
  }

  private scope(tenantId: string, id: string) {
    return {
      tenantId,
      branchId: id,
      provider: 'store-customer-device-rotation',
    };
  }

  private setCookies(
    response: Response,
    tenantId: string,
    refreshToken: string,
    csrfToken: string,
  ) {
    const names = this.names(
      tenantId,
      publicStoreTokenKeyring(this.config).current,
    );
    const options: CookieOptions = {
      secure: this.config.get('NODE_ENV') === 'production',
      sameSite: 'lax',
      maxAge: CUSTOMER_DEVICE_MS,
    };
    response.cookie(names.refresh, refreshToken, {
      ...options,
      httpOnly: true,
      path: '/api/public/v1',
    });
    response.cookie(names.csrf, csrfToken, {
      ...options,
      httpOnly: false,
      path: '/',
    });
  }

  private clearCookies(response: Response, tenantId: string) {
    for (const secret of publicStoreTokenKeyring(this.config).verification) {
      const names = this.names(tenantId, secret);
      const options: CookieOptions = {
        secure: this.config.get('NODE_ENV') === 'production',
        sameSite: 'lax',
      };
      response.clearCookie(names.refresh, {
        ...options,
        httpOnly: true,
        path: '/api/public/v1',
      });
      response.clearCookie(names.csrf, {
        ...options,
        httpOnly: false,
        path: '/',
      });
    }
  }

  private credentials(request: Request, tenantId: string) {
    this.assertTransport(request);
    const header = request.headers['x-customer-csrf'];
    if (!validToken(header)) throw sessionInvalid();
    for (const secret of publicStoreTokenKeyring(this.config).verification) {
      const names = this.names(tenantId, secret);
      const refresh: unknown = request.cookies?.[names.refresh];
      const csrf: unknown = request.cookies?.[names.csrf];
      if (validToken(refresh) && validToken(csrf) && equal(header, csrf))
        return { refresh, csrf };
    }
    throw sessionInvalid();
  }

  async attach(
    store: ResolvedStore,
    login: VerifiedLogin,
    request: Request,
    response: Response,
  ) {
    this.assertTransport(request);
    const now = new Date(),
      refresh = newSessionToken(),
      csrf = newSessionToken();
    const expiresAt = new Date(now.getTime() + CUSTOMER_ACCESS_MS);
    await this.prisma.$transaction(async (tx) => {
      await lockCustomerStoreIdentity(tx, store.tenantId, store.branchId);
      const session = await tx.storeCustomerSession.findFirst({
        where: {
          tenantId: store.tenantId,
          tokenHash: hashSessionToken(login.sessionToken),
          revokedAt: null,
          expiresAt: { gt: now },
        },
      });
      if (!session) throw sessionInvalid();
      await this.lockAccount(tx, store.tenantId, session.accountId);
      const account = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: session.accountId,
          erasedAt: null,
        },
      });
      if (!account) throw sessionInvalid();
      const device = await tx.storeCustomerDeviceSession.create({
        data: {
          tenantId: store.tenantId,
          accountId: account.id,
          refreshTokenHash: refresh.hash,
          csrfTokenHash: csrf.hash,
          expiresAt: new Date(now.getTime() + CUSTOMER_DEVICE_MS),
          lastSeenAt: now,
        },
      });
      const bound = await tx.storeCustomerSession.updateMany({
        where: {
          tenantId: store.tenantId,
          id: session.id,
          accountId: account.id,
          revokedAt: null,
          deviceSessionId: null,
        },
        data: { deviceSessionId: device.id, expiresAt },
      });
      if (bound.count !== 1) throw sessionInvalid();
    });
    this.setCookies(response, store.tenantId, refresh.token, csrf.token);
    return {
      ...login,
      sessionExpiresAt: expiresAt.toISOString(),
      persistent: true,
      csrfToken: csrf.token,
    };
  }

  private async lockAccount(
    tx: Prisma.TransactionClient,
    tenantId: string,
    accountId: string,
  ) {
    await tx.$queryRaw`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId"=${tenantId} AND "id"=${accountId} FOR UPDATE`;
  }

  async refresh(store: ResolvedStore, request: Request, response: Response) {
    const credentials = this.credentials(request, store.tenantId);
    const refreshHash = hashSessionToken(credentials.refresh),
      now = new Date();
    const candidate =
      (await this.prisma.storeCustomerDeviceSession.findFirst({
        where: { tenantId: store.tenantId, refreshTokenHash: refreshHash },
        select: { id: true, accountId: true },
      })) ??
      (await this.prisma.storeCustomerDeviceSession.findFirst({
        where: {
          tenantId: store.tenantId,
          previousRefreshTokenHash: refreshHash,
        },
        select: { id: true, accountId: true },
      }));
    if (!candidate) throw sessionInvalid();
    const result = await this.prisma.$transaction(async (tx) => {
      await lockCustomerStoreIdentity(tx, store.tenantId, store.branchId);
      await this.lockAccount(tx, store.tenantId, candidate.accountId);
      const device = await tx.storeCustomerDeviceSession.findFirst({
        where: {
          tenantId: store.tenantId,
          id: candidate.id,
          accountId: candidate.accountId,
        },
      });
      const account = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: candidate.accountId,
          erasedAt: null,
        },
      });
      if (
        !device ||
        !account ||
        device.revokedAt ||
        device.expiresAt <= now ||
        !equal(device.csrfTokenHash, hashSessionToken(credentials.csrf))
      )
        return null;
      const current = equal(device.refreshTokenHash, refreshHash);
      const previous = device.previousRefreshTokenHash === refreshHash;
      if (!current && !previous) return null;
      const retryable =
        device.rotationSecretRef &&
        device.rotationValidUntil &&
        device.rotationValidUntil > now;
      if (previous && !retryable) {
        await tx.storeCustomerDeviceSession.updateMany({
          where: {
            tenantId: store.tenantId,
            accountId: account.id,
            id: device.id,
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
            accountId: account.id,
            deviceSessionId: device.id,
            revokedAt: null,
          },
          data: { revokedAt: now },
        });
        return null;
      }
      let rotation: Rotation;
      if (retryable) {
        const raw: unknown = JSON.parse(
          await this.secrets.resolve(
            device.rotationSecretRef!,
            this.scope(store.tenantId, device.id),
          ),
        );
        if (!raw || typeof raw !== 'object') throw sessionInvalid();
        rotation = raw as Rotation;
        if (
          !validToken(rotation.refreshToken) ||
          !validToken(rotation.sessionToken) ||
          hashSessionToken(rotation.refreshToken) !== device.refreshTokenHash ||
          !Number.isFinite(Date.parse(rotation.sessionExpiresAt))
        )
          throw sessionInvalid();
      } else {
        const refresh = newSessionToken(),
          access = newSessionToken();
        const expiresAt = new Date(now.getTime() + CUSTOMER_ACCESS_MS);
        rotation = {
          refreshToken: refresh.token,
          sessionToken: access.token,
          sessionExpiresAt: expiresAt.toISOString(),
        };
        await tx.storeCustomerSession.create({
          data: {
            id: randomUUID(),
            tenantId: store.tenantId,
            accountId: account.id,
            deviceSessionId: device.id,
            tokenHash: access.hash,
            expiresAt,
            lastSeenAt: now,
          },
        });
        const rotated = await tx.storeCustomerDeviceSession.updateMany({
          where: {
            tenantId: store.tenantId,
            accountId: account.id,
            id: device.id,
            refreshTokenHash: refreshHash,
            revokedAt: null,
          },
          data: {
            previousRefreshTokenHash: refreshHash,
            refreshTokenHash: refresh.hash,
            rotationSecretRef: this.secrets.sealScoped(
              JSON.stringify(rotation),
              this.scope(store.tenantId, device.id),
            ),
            rotationValidUntil: new Date(
              now.getTime() + CUSTOMER_ROTATION_RETRY_MS,
            ),
            lastSeenAt: now,
            expiresAt: new Date(now.getTime() + CUSTOMER_DEVICE_MS),
          },
        });
        if (rotated.count !== 1) throw sessionInvalid();
      }
      await tx.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: account.id, erasedAt: null },
        data: { lastLoginAt: now },
      });
      await ensureCustomerBranchContact(
        tx,
        store.tenantId,
        store.branchId,
        account.id,
      );
      return { rotation, account };
    });
    if (!result) {
      this.clearCookies(response, store.tenantId);
      throw sessionInvalid();
    }
    this.setCookies(
      response,
      store.tenantId,
      result.rotation.refreshToken,
      credentials.csrf,
    );
    return {
      sessionToken: result.rotation.sessionToken,
      sessionExpiresAt: result.rotation.sessionExpiresAt,
      persistent: true,
      csrfToken: credentials.csrf,
      account: {
        customerContextRef: customerContextRefOf(result.account.id),
        name: result.account.name,
        phoneMasked: maskPhoneE164(result.account.phoneE164),
        since: result.account.createdAt.toISOString(),
        isNew: false,
      },
      reactivated: false,
      recoveryEmailVerified: result.account.recoveryEmailVerifiedAt !== null,
    };
  }

  async logout(
    store: ResolvedStore,
    request: Request,
    response: Response,
  ): Promise<void> {
    const credentials = this.credentials(request, store.tenantId),
      hash = hashSessionToken(credentials.refresh);
    await this.prisma.$transaction(async (tx) => {
      const row =
        (await tx.storeCustomerDeviceSession.findFirst({
          where: { tenantId: store.tenantId, refreshTokenHash: hash },
        })) ??
        (await tx.storeCustomerDeviceSession.findFirst({
          where: { tenantId: store.tenantId, previousRefreshTokenHash: hash },
        }));
      if (!row || !equal(row.csrfTokenHash, hashSessionToken(credentials.csrf)))
        return;
      await this.lockAccount(tx, store.tenantId, row.accountId);
      const now = new Date();
      await tx.storeCustomerDeviceSession.updateMany({
        where: {
          tenantId: store.tenantId,
          accountId: row.accountId,
          id: row.id,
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
          deviceSessionId: row.id,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    });
    this.clearCookies(response, store.tenantId);
  }
}
