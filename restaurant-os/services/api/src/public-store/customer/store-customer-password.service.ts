import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Prisma,
  StorefrontSlugStatus,
  type StoreCustomerAccount,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { CaptchaService } from '../../antifraud/captcha.service';
import { AuditLogService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/auth.types';
import { courierPortalOrigin } from '../../delivery/courier-run';
import { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import type { QuoteQuotaStore } from '../../common/quota-window.store';
import { PrismaService } from '../../database/prisma.service';
import { MailService } from '../../mail/mail.service';
import { resolvePublicStoreIpHashSalt } from '../../rate-limit/account-rate-limit.tracker';
import { ipBucketOf } from '../../security/client-ip';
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
import { assertCustomerPasswordAcceptable } from './customer-password-policy';
import {
  ensureCustomerBranchContact,
  lockCustomerStoreIdentity,
} from './store-customer-crm';
import { CustomerRegistrationCapService } from './customer-registration-cap';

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

/** O tamanho, em caracteres (code points) — a mesma regra da fronteira (DTO). */
function assertPasswordLength(password: string): void {
  const characterCount = Array.from(password).length;
  if (characterCount < 5 || characterCount > 128)
    throw new BadRequestException({
      code: 'CUSTOMER_PASSWORD_INVALID',
      message: 'Use uma senha de 5 a 128 caracteres.',
    });
}

/**
 * O TETO DE CADASTRO POR FILIAL (decisao D4 do dono, 02/10/2026).
 *
 * O telefone da conta nao e verificado (decisao de 30/09: senha em vez de SMS),
 * entao o unico freio contra alguem criar contas em serie com numeros alheios
 * eram os tetos por IP (30/h) e por telefone (5/h) — e IP se troca de graca. O
 * teto da FILIAL olha a loja em vez de olhar quem chega: acima do patamar de
 * AVISO a central operacional acende ("cadastros demais nesta hora"); acima do
 * TETO o cadastro e recusado ate a janela reabrir.
 *
 * Os numeros sao folgados de proposito: uma promocao no Instagram traz dezenas
 * de cadastros legitimos numa hora, e recusar cliente de verdade e o pior
 * desfecho. As duas envs mudam os numeros sem deploy de codigo.
 *
 * A leitura e a contagem moram em `customer-registration-cap.ts` desde a
 * correcao M1 (revisao de seguranca da R1+R2): o cadastro so CONSULTA antes e
 * so CONTA depois do commit, e o envio do pedido le o mesmo estado para "exigir
 * conta" nunca derrubar a venda quando o teto fecha.
 */
export {
  CUSTOMER_REGISTRATION_BRANCH_LIMIT,
  CUSTOMER_REGISTRATION_WINDOW_MS,
  DEFAULT_REGISTRATION_ALERT_PER_HOUR,
  DEFAULT_REGISTRATION_MAX_PER_HOUR,
} from './customer-registration-cap';

/** Validade do link de "redefinir acesso" emitido pela equipe (X9). */
export const STAFF_RESET_TTL_MS = 30 * 60_000;

/** Origem da loja em desenvolvimento, a mesma do portal do entregador. */
const DEV_STOREFRONT_ORIGIN = 'http://localhost:5176';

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
    /*
     * OS DOIS NOVOS DA ONDA R1, por ULTIMO e OPCIONAIS: os specs constroem este
     * servico por posicao com seis argumentos. A trilha e obrigatoria para o
     * "redefinir acesso" da equipe (sem ela a rota recusa, fechada); o sinal so
     * acende o alerta do teto de cadastro por filial (sem ele, o teto continua
     * recusando — so nao avisa).
     */
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly signals?: PublicStorefrontSignalsService,
    /*
     * O teto de cadastro por filial (M1). Por ULTIMO e opcional pela mesma
     * regra dos dois de cima; sem ele (spec montado por posicao) o servico
     * monta o seu com o MESMO contador, a mesma configuracao e o mesmo sinal —
     * nunca um teto desligado.
     */
    @Optional()
    private readonly registrationCap?: CustomerRegistrationCapService,
  ) {}

  private ownCap?: CustomerRegistrationCapService;
  private get cap(): CustomerRegistrationCapService {
    if (this.registrationCap) return this.registrationCap;
    this.ownCap ??= new CustomerRegistrationCapService(
      this.quota,
      this.config,
      this.signals,
    );
    return this.ownCap;
  }

  async register(
    store: ResolvedStore,
    dto: CustomerPasswordRegisterDto,
    ip: string,
  ): Promise<PasswordLogin> {
    /*
     * A SENHA NOVA E JULGADA ANTES DE TUDO QUE CUSTA (onda R1, X7): antes do
     * teto por IP/telefone e do captcha. A regra e publica (a loja a espelha)
     * e so gasta CPU; recusar depois do captcha queimaria o token de uso unico
     * e obrigaria o cliente a resolver o desafio de novo so para trocar de
     * senha. O telefone entra normalizado para a regra "nao use o seu numero".
     */
    this.assertNewPassword(
      dto.password,
      normalizeBrazilianMobile(dto.phone) ?? dto.phone,
    );
    /*
     * A VALIDACAO BARATA TAMBEM VEM ANTES DE TUDO QUE CUSTA (M1, revisao de
     * seguranca da R1+R2): nome, e-mail e aviso de privacidade sao conferidos
     * antes dos tetos e do captcha. Recusar depois deixava um cadastro
     * invalido gastar o teto por IP, o por telefone e a vaga da filial — e
     * queimava o captcha de quem so errou o e-mail.
     */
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
    const phone = await this.admit(store, dto, ip, 'register', 5);
    // O teto POR FILIAL vem DEPOIS do captcha (robo que nao passa no desafio
    // nao chega a consultar a loja) e aqui so CONSULTA: a vaga e contada depois
    // do commit (`countCommitted`), para cadastro que falha nao gastar nada.
    const scope = { tenantId: store.tenantId, branchId: store.branchId };
    await this.cap.assertOpen(scope);
    const passwordHash = await this.hashPassword(dto.password);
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
              // D5 (02/10/2026): o opt-in fica GRAVADO (e a vontade de quem
              // digitou), mas nao e utilizavel enquanto o telefone nao for
              // verificado — senao quem ocupa o numero de outra pessoa da
              // consentimento em nome dela. Ver `marketingConsentOf`.
              marketingOptInUsable: false,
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
    // So o cadastro que EXISTE gasta a vaga da filial (M1).
    await this.cap.countCommitted(scope);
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
    /** So para a trilha do link da equipe (M2): vira hash com sal da filial. */
    ip?: string,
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
    /*
     * QUEM PROVOU A PESSOA. O link do e-mail prova a posse do e-mail
     * CONFIRMADO, e por isso a troca exige o e-mail confirmado ainda la. O link
     * emitido pela EQUIPE ("redefinir acesso", X9) prova outra coisa: alguem da
     * loja conferiu a pessoa no balcao ou no telefone — e existe justamente para
     * a conta SEM e-mail. Para ele a exigencia de e-mail nao se aplica; o resto
     * (uso unico, 30 min, tenant, conta viva, sessoes revogadas) e identico.
     */
    const staffIssued = kind === 'PASSWORD_RESET' && row.staffIssued === true;
    let passwordHash: string | null = null;
    if (kind === 'PASSWORD_RESET') {
      // O telefone da conta entra na regra "nao use o seu numero" (X7). Lido
      // pelo id que o token aponta, no mesmo tenant — nunca por telefone livre.
      const owner = await this.prisma.storeCustomerAccount.findFirst({
        where: { tenantId: store.tenantId, id: row.accountId, erasedAt: null },
        select: { phoneE164: true },
      });
      if (!owner) throw invalidToken();
      this.assertNewPassword(password ?? '', owner.phoneE164);
      passwordHash = await this.hashPassword(password ?? '');
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, store.tenantId, row.accountId);
      const now = new Date();
      const account = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: store.tenantId,
          id: row.accountId,
          erasedAt: null,
          ...(staffIssued ? {} : { recoveryEmail: { not: null } }),
          ...(kind === 'PASSWORD_RESET' && !staffIssued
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
      /*
       * O USO DO LINK DA EQUIPE DEIXA TRILHA (M2, revisao de seguranca da
       * R1+R2). A emissao ja era auditada; o uso nao — e e no uso que a conta
       * troca de dono, se o link foi parar no WhatsApp errado. Na mesma
       * transacao da troca: sem trilha, sem troca. O IP vira um hash com o
       * sal da plataforma e a filial (correlaciona dois usos do mesmo lugar,
       * nunca devolve o endereco); o token nunca entra, so o id da linha.
       */
      if (staffIssued && this.audit) {
        await this.audit.createWithin(tx, {
          tenantId: store.tenantId,
          branchId: store.branchId,
          userId: null,
          action: 'customer.account.access_reset_completed',
          entity: 'StoreCustomerAccount',
          entityId: row.accountId,
          metadata: {
            staffIssued: true,
            tokenId: row.id,
            ipHash: ip
              ? createHmac('sha256', resolvePublicStoreIpHashSalt(this.config))
                  // O IP INTEIRO, e nao o balde /64 (revisao de engenharia da
                  // R3, E4). Esta e a trilha forense da redefinicao feita
                  // pela equipe, nao um teto: o balde so tiraria precisao. E
                  // o hash e uma construcao propria (HMAC com este sal), que
                  // NAO cruza com o `sourceIpHash` do pedido nem com os hashes
                  // dos tetos — sais e formatos diferentes.
                  .update(`${store.branchId}:${ip}`)
                  .digest('hex')
                  .slice(0, 32)
              : null,
          },
        });
      }
    });
  }

  /**
   * "REDEFINIR ACESSO" PELA EQUIPE (achado X9, contrato c1 da onda R1).
   *
   * O DEFEITO. A recuperacao so existia por e-mail confirmado, e o cadastro nao
   * pede e-mail: quem esquecia a senha perdia a conta, os pontos e o proprio
   * telefone (a unica saida era o encarregado ELIMINAR a conta, zerando tudo).
   *
   * A SAIDA. O atendente que conferiu a pessoa (no balcao, no telefone) gera um
   * link de UMA troca de senha, que vale 30 minutos e abre a loja direto no
   * formulario de senha nova (`#redefinir=<token>`). E o MESMO mecanismo da
   * recuperacao por e-mail — 256 bits, so o SHA-256 no banco, uso unico por
   * CAS, finalidade PASSWORD_RESET presa ao tenant e a conta — com a marca
   * `staffIssued`, que e o que dispensa o e-mail na troca. Pontos, historico
   * e enderecos FICAM; ao gravar a senha nova todas as sessoes e aparelhos da
   * conta sao revogados (`consumeLink`). Um link novo invalida o anterior, de
   * qualquer origem.
   *
   * O token sai SO nesta resposta (a rota nao guarda recibo: ONE_TIME_SECRET) e
   * nunca na trilha: a auditoria registra quem emitiu, para qual conta, por que
   * e ate quando valia.
   *
   * QUEM PODE TOMAR UMA CONTA (M2, revisao de seguranca da R1+R2). O link e uma
   * troca de senha escolhida por quem o recebe — nas maos erradas, a conta
   * (pontos, enderecos de casa, historico) muda de dono em silencio. Por isso:
   *
   *   - a emissao pede MOTIVO e os 4 ULTIMOS DIGITOS do telefone da conta, como
   *     a eliminacao: o atendente confere a pessoa e escreve por que; a trilha
   *     guarda os dois (os digitos so como "conferidos", nunca o numero);
   *   - conta com E-MAIL CONFIRMADO nao ganha link (409
   *     `CUSTOMER_ACCOUNT_SELF_RECOVERABLE`): a propria pessoa recupera pelo
   *     "Esqueci minha senha", sem ninguem da loja no meio — o link da equipe
   *     existe para a conta SEM e-mail;
   *   - o USO do link e auditado (`customer.account.access_reset_completed`,
   *     em `consumeLink`), e a conta mostra ao cliente "senha redefinida pela
   *     loja em …" (`passwordResetByStoreAt` no perfil).
   */
  async issueStaffReset(
    user: JwtPayload,
    accountId: string,
    request: { reason: string; phoneLast4: string },
  ): Promise<{ resetUrl: string; expiresAt: string }> {
    if (!this.audit)
      throw new ServiceUnavailableException({
        code: 'CUSTOMER_RESET_UNAVAILABLE',
        message:
          'Nao foi possivel gerar o link agora: a trilha de auditoria nao esta disponivel.',
      });
    const audit = this.audit;
    const reason = request.reason.replace(/\s+/g, ' ').trim();
    if (reason.length < 3)
      throw new BadRequestException({
        code: 'CUSTOMER_RESET_REASON_REQUIRED',
        message: 'Escreva o motivo do novo acesso.',
      });
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: user.tenantId, id: accountId },
      select: {
        id: true,
        erasedAt: true,
        passwordHash: true,
        preferredBranchId: true,
        phoneE164: true,
        recoveryEmail: true,
        recoveryEmailVerifiedAt: true,
      },
    });
    if (!account) throw new NotFoundException('Conta nao encontrada.');
    if (account.erasedAt !== null)
      throw new ConflictException({
        code: 'CUSTOMER_ACCOUNT_ALREADY_ERASED',
        message: 'Esta conta ja foi eliminada.',
      });
    if (!account.passwordHash)
      throw new ConflictException({
        code: 'CUSTOMER_ACCOUNT_WITHOUT_PASSWORD',
        message:
          'Esta conta entra pelo codigo enviado ao celular e nao tem senha para redefinir.',
      });
    if (account.recoveryEmail && account.recoveryEmailVerifiedAt !== null)
      throw new ConflictException({
        code: 'CUSTOMER_ACCOUNT_SELF_RECOVERABLE',
        message:
          'Esta conta tem e-mail confirmado: a propria pessoa recupera a senha em "Esqueci minha senha", na loja.',
      });
    const last4 = request.phoneLast4.replace(/\D+/g, '');
    if (
      last4.length !== 4 ||
      !account.phoneE164.replace(/\D+/g, '').endsWith(last4)
    )
      throw new BadRequestException({
        code: 'CUSTOMER_RESET_PHONE_MISMATCH',
        message:
          'Os 4 ultimos digitos nao conferem com o telefone da conta. Confira com a pessoa.',
      });

    const slug = await this.resetSlugFor(
      user.tenantId,
      user.branchId ?? null,
      account.preferredBranchId,
      account.id,
    );
    const origin = this.storefrontOrigin();
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + STAFF_RESET_TTL_MS);

    await this.prisma.$transaction(async (tx) => {
      await this.lockAccount(tx, user.tenantId, account.id);
      const current = await tx.storeCustomerAccount.findFirst({
        where: {
          tenantId: user.tenantId,
          id: account.id,
          erasedAt: null,
          passwordHash: { not: null },
        },
        select: { id: true },
      });
      if (!current)
        throw new ConflictException({
          code: 'CUSTOMER_ACCOUNT_CHANGED',
          message: 'A conta mudou enquanto o link era gerado. Tente de novo.',
        });
      // UM link vivo por conta: o anterior (do e-mail ou da equipe) morre aqui.
      await tx.storeCustomerAuthToken.updateMany({
        where: {
          tenantId: user.tenantId,
          accountId: account.id,
          kind: 'PASSWORD_RESET',
          consumedAt: null,
        },
        data: { consumedAt: now },
      });
      await tx.storeCustomerAuthToken.create({
        data: {
          tenantId: user.tenantId,
          accountId: account.id,
          kind: 'PASSWORD_RESET',
          staffIssued: true,
          tokenHash: tokenHash(token),
          expiresAt,
        },
        select: { id: true },
      });
      await audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: user.branchId ?? null,
        userId: user.sub,
        action: 'customer.account.access_reset_issued',
        entity: 'StoreCustomerAccount',
        entityId: account.id,
        metadata: {
          route: 'POST /v1/storefront/accounts/:id/reset-access',
          expiresAt: expiresAt.toISOString(),
          storeSlug: slug,
          reason,
          // Os digitos nunca entram: so que a conferencia foi feita.
          identityCheck: 'LAST4_DIGITS',
        },
      });
    });

    const url = new URL(`/pedir/${encodeURIComponent(slug)}`, origin);
    // Fragmento, e nao query: o fragmento nao sai do navegador (nem para o
    // servidor da loja, nem no Referer, nem no log de acesso). A loja o le e o
    // apaga da barra de endereco antes de qualquer outra coisa.
    url.hash = `redefinir=${token}`;
    return { resetUrl: url.toString(), expiresAt: expiresAt.toISOString() };
  }

  /**
   * Em qual loja o link abre: a da filial de quem esta atendendo (e onde a
   * pessoa esta sendo atendida); sem slug ativo nela, a filial preferida da
   * conta. Sem nenhuma das duas nao ha endereco para mandar — e isso e dito.
   */
  private async resetSlugFor(
    tenantId: string,
    staffBranchId: string | null,
    preferredBranchId: string | null,
    accountId: string,
  ): Promise<string> {
    for (const branchId of [staffBranchId, preferredBranchId]) {
      if (!branchId) continue;
      // O link volta para a loja onde o cliente comprou por ultimo.
      const lastTicket = await this.prisma.publicOrderTicket.findFirst({
        where: { tenantId, branchId, storeCustomerAccountId: accountId },
        orderBy: { createdAt: 'desc' },
        select: { brandId: true },
      });
      const brandSlug = lastTicket?.brandId
        ? await this.prisma.branchStorefrontSlug.findFirst({
            where: {
              tenantId,
              branchId,
              brandId: lastTicket.brandId,
              status: StorefrontSlugStatus.ACTIVE,
              // Marca fora do ar responde 404: o link cai na loja principal.
              brand: { isActive: true },
            },
            select: { slug: true },
          })
        : null;
      if (brandSlug) return brandSlug.slug;
      const row = await this.prisma.branchStorefrontSlug.findFirst({
        where: {
          tenantId,
          branchId,
          status: StorefrontSlugStatus.ACTIVE,
        },
        select: { slug: true },
        orderBy: [
          { brandId: { sort: 'asc', nulls: 'first' } },
          { createdAt: 'asc' },
        ],
      });
      if (row) return row.slug;
    }
    throw new ConflictException({
      code: 'STOREFRONT_SLUG_REQUIRED',
      message:
        'Defina o endereco da loja online desta filial antes de gerar o link de acesso.',
    });
  }

  /**
   * A ORIGEM DA LOJA para o link: a mesma do e-mail de recuperacao
   * (`CUSTOMER_ACCOUNT_PUBLIC_ORIGIN`) e, sem ela, a ultima de
   * `PUBLIC_STORE_ORIGIN` — que o preflight exige em producao e e o mesmo
   * endereco do link do entregador. Fora de producao cai na porta local.
   */
  private storefrontOrigin(): string {
    const accountOrigin = this.config.get<string>(
      'CUSTOMER_ACCOUNT_PUBLIC_ORIGIN',
    );
    if (accountOrigin && isRootHttpsOrigin(accountOrigin))
      return new URL(accountOrigin).origin;
    const storeOrigin = courierPortalOrigin(
      this.config.get<string>('PUBLIC_STORE_ORIGIN'),
    );
    if (storeOrigin) return storeOrigin;
    if ((this.config.get<string>('NODE_ENV') ?? 'development') !== 'production')
      return DEV_STOREFRONT_ORIGIN;
    throw new ServiceUnavailableException({
      code: 'CUSTOMER_RESET_ORIGIN_REQUIRED',
      message:
        'O endereco da loja online nao esta configurado; sem ele nao ha link para mandar.',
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
    //
    // O IP entra pelo BALDE (seg m10, onda R3): IPv4 igual a antes; IPv6 pelo
    // /64. As operadoras moveis entregam enderecos temporarios dentro do mesmo
    // /64, e quem girava o endereco escapava deste teto de 30 por hora em
    // cadastro, entrada e "esqueci a senha".
    for (const [subject, cap] of [
      [`ip:${ipBucketOf(ip)}`, 30],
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
    assertPasswordLength(password);
    return argon2.hash(password, HASH_OPTIONS);
  }

  /**
   * A SENHA QUE NASCE (cadastro e troca): o tamanho primeiro — "abc" precisa
   * ler "use de 5 a 128", e nao "senha comum" — e depois a regra das senhas
   * faceis de adivinhar (X7, `customer-password-policy.ts`). Nunca no login.
   */
  private assertNewPassword(password: string, phone: string | null): void {
    assertPasswordLength(password);
    assertCustomerPasswordAcceptable(password, phone);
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

/** `https://host[:porta]/` sem credencial, caminho, query nem fragmento. */
function isRootHttpsOrigin(raw: string): boolean {
  try {
    const origin = new URL(raw);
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
