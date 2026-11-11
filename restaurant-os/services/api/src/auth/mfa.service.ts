import { authSecuritySignals } from './auth-security-signals';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import type { JwtPayload } from './auth.types';
import { MfaFactorType, type VerifyMfaFactorDto } from './dto/mfa.dto';
import {
  type EncryptedMfaSecret,
  MfaCryptoService,
} from './mfa-crypto.service';
import { TotpProviderService } from './totp-provider.service';
import { persistedIpPseudonym } from '../observability/persisted-pseudonym';
import {
  accountLockoutPolicy,
  registerFailedAuthAttempt,
} from './account-lockout';

/**
 * TETO DE FATORES ERRADOS POR DESAFIO DE LOGIN.
 *
 * Achado AUTH-04 (auditoria de 02/09/2026): o desafio nao contava tentativas
 * e o segundo fator errado nao armava o lockout da conta. Duas barreiras
 * passaram a existir, e as duas sao necessarias:
 *
 *   1. POR DESAFIO (esta constante): no teto o desafio e APAGADO e quem esta
 *      adivinhando volta ao primeiro fator — precisa da senha de novo, que tem
 *      o seu proprio contador. Cinco e o bastante para quem digitou errado
 *      duas vezes e pegou o codigo seguinte; e pouco para quem esta varrendo
 *      10^6 codigos.
 *   2. POR CONTA (`account-lockout.ts`): cada falha tambem incrementa
 *      `User.failedLoginAttempts` e, em `LOGIN_LOCKOUT_MAX_ATTEMPTS`, arma
 *      `loginLockedUntil` exatamente como a senha errada faz. E o que fecha a
 *      rotacao de IPs: o throttle de `POST /auth/mfa/login/complete` e por
 *      endereco, e endereco troca.
 *
 * Constante, e nao variavel de ambiente: uma env nova precisaria entrar em
 * `config/env.schema.ts` (o zod descarta chave desconhecida em silencio), e o
 * numero fica melhor ao lado da razao dele — mesmo argumento de
 * `provisional-credential.ts`.
 */
export const MFA_CHALLENGE_MAX_ATTEMPTS = 5;

/**
 * TOLERANCIA DE RELOGIO DO TOTP — `[passado, futuro]` em segundos, um periodo
 * para cada lado.
 *
 * Era `[30, 0]`: um periodo para tras e NENHUM para frente. Celular adiantado
 * gera o codigo do periodo SEGUINTE, e o servidor o recusava — ate 02/09/2026
 * isso custava uma nova digitacao, e so. Foi o AUTH-04 que mudou o preco: agora
 * todo segundo fator errado incrementa `User.failedLoginAttempts` e, no teto,
 * arma `loginLockedUntil`. Quem tem o relogio adiantado passou a perder o login
 * em TODOS os dispositivos por 15 minutos, sem atacante nenhum e sem nada
 * errado do lado dele. Quando a falha ganhou consequencia de conta, a
 * tolerancia teve de ganhar o lado que faltava.
 *
 * O QUE ISSO CUSTA EM SEGURANCA: o conjunto aceito por tentativa vai de dois
 * codigos para tres em 10^6 — de 2e-6 para 3e-6. Diante das barreiras que o
 * AUTH-04 instalou (5 erros por desafio, 10 por conta a cada 15 minutos) a
 * diferenca e ruido. E o replay continua fechado pelo outro mecanismo, que nao
 * e a tolerancia: `afterTimeStep`/`lastUsedTimeStep` exige passo ESTRITAMENTE
 * crescente, entao um codigo aceito no futuro queima aquele passo em vez de
 * abrir uma janela.
 *
 * E a recomendacao do proprio otplib para 2FA ("Standard, most 2FA
 * implementations": `epochTolerance: 30`) e o que a RFC 6238 secao 6 admite.
 */
const TOTP_EPOCH_TOLERANCE: [number, number] = [30, 30];

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_BYTES = 10;
const RECOVERY_HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
} as const;

type LoginSubject = {
  id: string;
  tenantId: string;
  branchId: string | null;
  email: string;
  name: string;
  authVersion: number;
};

type PreparedFactor =
  | {
      kind: 'totp';
      previousTimeStep: bigint | null;
      nextTimeStep: bigint;
      rotatedEnvelope?: EncryptedMfaSecret;
    }
  | { kind: 'recovery'; recoveryCodeId: string };

/**
 * Recusas de fator COM codigo. A tela traduz pelo `code` (a frase e a mesma
 * para log e spec). Sem codigo, todo 401 do step-up virava "a confirmacao
 * expirou" no cliente.
 */
function fatorInvalido(message: string) {
  return new UnauthorizedException({
    statusCode: 401,
    code: 'MFA_FACTOR_INVALID',
    message,
  });
}
/**
 * O CODIGO DO GERENTE JA FOI USADO (aprovacao na tela do caixa, 11/11/2026).
 * Codigo VALIDO, mas do passo de tempo ja consumido: e repeticao, nao palpite.
 */
export function codigoJaUsado() {
  return new UnauthorizedException({
    statusCode: 401,
    code: 'MFA_CODE_ALREADY_USED',
    message: 'Esse código já foi usado. Espere o próximo aparecer no app.',
  });
}

function recuperacaoInvalida(message: string) {
  return new UnauthorizedException({
    statusCode: 401,
    code: 'MFA_RECOVERY_CODE_INVALID',
    message,
  });
}

@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly crypto: MfaCryptoService,
    private readonly totp: TotpProviderService,
  ) {}

  async status(userId: string) {
    const [credential, enrollment, recoveryCodesRemaining] = await Promise.all([
      this.prisma.multiFactorCredential.findUnique({
        where: { userId },
        select: { enabledAt: true },
      }),
      this.prisma.mfaEnrollment.findUnique({
        where: { userId },
        select: { expiresAt: true },
      }),
      this.prisma.mfaRecoveryCode.count({
        where: { userId, usedAt: null },
      }),
    ]);

    return {
      enabled: Boolean(credential),
      enabledAt: credential?.enabledAt ?? null,
      enrollmentExpiresAt:
        enrollment && enrollment.expiresAt > new Date()
          ? enrollment.expiresAt
          : null,
      recoveryCodesRemaining,
    };
  }

  async isEnabled(userId: string) {
    return Boolean(
      await this.prisma.multiFactorCredential.findUnique({
        where: { userId },
        select: { userId: true },
      }),
    );
  }

  async startEnrollment(userId: string, currentPassword: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        email: true,
        passwordHash: true,
        status: true,
        mfaCredential: { select: { userId: true } },
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException('Sessão revogada.');
    }

    let passwordIsValid: boolean;
    try {
      passwordIsValid = await argon2.verify(user.passwordHash, currentPassword);
    } catch {
      passwordIsValid = false;
    }
    if (!passwordIsValid) {
      throw new UnauthorizedException('Senha atual inválida.');
    }
    if (user.mfaCredential) {
      throw new ConflictException('MFA já está habilitado para esta conta.');
    }

    const secret = await this.totp.generateSecret();
    const issuer = this.configService.get<string>(
      'MFA_ISSUER',
      'MaWall Restaurant OS',
    );
    const otpauthUri = await this.totp.generateUri({
      issuer,
      label: user.email,
      secret,
    });
    const envelope = this.crypto.encrypt(user.id, secret);
    const expiresAt = new Date(
      Date.now() +
        this.configService.get<number>('MFA_ENROLLMENT_TTL_SECONDS', 600) *
          1000,
    );

    await this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, user.tenantId, user.id);
      const activeCredential = await tx.multiFactorCredential.findUnique({
        where: { userId: user.id },
        select: { userId: true },
      });
      if (activeCredential) {
        throw new ConflictException('MFA já está habilitado para esta conta.');
      }
      await tx.mfaEnrollment.upsert({
        where: { userId: user.id },
        create: { userId: user.id, ...envelope, expiresAt },
        update: { ...envelope, expiresAt },
      });
      await tx.auditLog.create({
        data: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          userId: user.id,
          action: 'auth.mfa_enrollment_started',
          entity: 'User',
          entityId: user.id,
          metadata: { expiresAt: expiresAt.toISOString() },
        },
      });
    });

    // O URI contém o segredo de provisionamento e só é retornado neste passo.
    return { otpauthUri, expiresAt };
  }

  async confirmEnrollment(userId: string, token: string) {
    const enrollment = await this.prisma.mfaEnrollment.findUnique({
      where: { userId },
      include: {
        user: {
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            status: true,
          },
        },
      },
    });

    if (
      !enrollment ||
      enrollment.expiresAt <= new Date() ||
      enrollment.user.status !== UserStatus.ACTIVE
    ) {
      throw new BadRequestException({
        statusCode: 400,
        code: 'MFA_ENROLLMENT_EXPIRED',
        message: 'Inscrição MFA inexistente ou expirada. Inicie novamente.',
      });
    }

    const secret = this.crypto.decrypt(userId, enrollment);
    const verification = await this.totp.verify({
      secret,
      token,
      epochTolerance: TOTP_EPOCH_TOLERANCE,
    });
    if (!verification.valid) {
      throw fatorInvalido('Código MFA inválido.');
    }

    const recoveryCodes = this.generateRecoveryCodes();
    const recoveryCodeHashes = await this.hashRecoveryCodes(recoveryCodes);
    const lastUsedTimeStep = BigInt(verification.timeStep);
    const promotedEnvelope = this.crypto.encrypt(userId, secret);

    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockUser(tx, enrollment.user.tenantId, userId);
        const lockedUser = await tx.user.findUnique({
          where: { id: userId },
          select: { status: true },
        });
        if (!lockedUser || lockedUser.status !== UserStatus.ACTIVE) {
          throw new UnauthorizedException('Sessão revogada.');
        }
        const claimed = await tx.mfaEnrollment.deleteMany({
          where: {
            userId,
            updatedAt: enrollment.updatedAt,
            expiresAt: { gt: new Date() },
          },
        });
        if (claimed.count !== 1) {
          throw new ConflictException('Inscrição MFA já foi consumida.');
        }

        await tx.multiFactorCredential.create({
          data: {
            userId,
            ...promotedEnvelope,
            lastUsedTimeStep,
          },
        });
        await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
        await tx.mfaRecoveryCode.createMany({
          data: recoveryCodeHashes.map((codeHash) => ({ userId, codeHash })),
        });
        await tx.mfaLoginChallenge.deleteMany({ where: { userId } });
        await tx.refreshToken.deleteMany({ where: { userId } });
        await tx.user.update({
          where: { id: userId },
          data: { authVersion: { increment: 1 } },
        });
        await tx.auditLog.create({
          data: {
            tenantId: enrollment.user.tenantId,
            branchId: enrollment.user.branchId,
            userId,
            action: 'auth.mfa_enabled',
            entity: 'User',
            entityId: userId,
            metadata: { recoveryCodeCount: recoveryCodes.length },
          },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('MFA já está habilitado para esta conta.');
      }
      throw error;
    }

    return {
      enabled: true,
      recoveryCodes,
      reauthenticationRequired: true,
    };
  }

  async regenerateRecoveryCodes(actor: JwtPayload) {
    if (!(await this.isEnabled(actor.sub))) {
      throw new BadRequestException('MFA não está habilitado.');
    }

    const recoveryCodes = this.generateRecoveryCodes();
    const hashes = await this.hashRecoveryCodes(recoveryCodes);

    await this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, actor.tenantId, actor.sub);
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: actor.sub } });
      await tx.mfaRecoveryCode.createMany({
        data: hashes.map((codeHash) => ({ userId: actor.sub, codeHash })),
      });
      await this.createAudit(tx, actor, 'auth.mfa_recovery_codes_regenerated', {
        recoveryCodeCount: recoveryCodes.length,
      });
    });

    // Nunca existe endpoint de releitura: estes valores aparecem uma única vez.
    return { recoveryCodes };
  }

  async disable(actor: JwtPayload) {
    await this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, actor.tenantId, actor.sub);
      const deleted = await tx.multiFactorCredential.deleteMany({
        where: { userId: actor.sub },
      });
      if (deleted.count !== 1) {
        throw new BadRequestException('MFA não está habilitado.');
      }

      await tx.mfaEnrollment.deleteMany({ where: { userId: actor.sub } });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: actor.sub } });
      await tx.mfaLoginChallenge.deleteMany({ where: { userId: actor.sub } });
      await tx.refreshToken.deleteMany({ where: { userId: actor.sub } });
      await tx.user.update({
        where: { id: actor.sub },
        data: { authVersion: { increment: 1 } },
      });
      await this.createAudit(tx, actor, 'auth.mfa_disabled');
    });

    return { success: true, reauthenticationRequired: true };
  }

  async createLoginChallenge(
    user: LoginSubject,
    remember: boolean,
    ip?: string,
  ) {
    if (!(await this.isEnabled(user.id))) return null;

    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashOpaqueToken(rawToken);
    const expiresAt = new Date(
      Date.now() +
        this.configService.get<number>('MFA_CHALLENGE_TTL_SECONDS', 300) * 1000,
    );

    await this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, user.tenantId, user.id);
      // Só o challenge de login mais recente permanece utilizável.
      await tx.mfaLoginChallenge.deleteMany({ where: { userId: user.id } });
      await tx.mfaLoginChallenge.create({
        data: {
          userId: user.id,
          tokenHash,
          authVersion: user.authVersion,
          remember,
          /*
           * PSEUDONIMO do endereco. Ver `AccountActionToken.requestedIpRef` e
           * `persisted-pseudonym.ts`: o desafio de login precisa responder "e o
           * mesmo remetente de novo?", e nao "quem e".
           */
          ipRef: persistedIpPseudonym(
            ip,
            'auth.mfa-challenge',
            this.configService.get<string>('LOG_PSEUDONYM_KEY'),
          ),
          expiresAt,
        },
      });
    });

    return { challengeToken: rawToken, expiresAt };
  }

  async completeLoginChallenge(
    rawChallengeToken: string,
    factor: VerifyMfaFactorDto,
  ) {
    const tokenHash = this.hashOpaqueToken(rawChallengeToken);
    const challenge = await this.prisma.mfaLoginChallenge.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            id: true,
            tenantId: true,
            branchId: true,
            email: true,
            name: true,
            authVersion: true,
            status: true,
            failedLoginAttempts: true,
            loginLockedUntil: true,
          },
        },
      },
    });

    if (
      !challenge ||
      challenge.consumedAt ||
      challenge.expiresAt <= new Date() ||
      challenge.user.status !== UserStatus.ACTIVE ||
      challenge.authVersion !== challenge.user.authVersion
    ) {
      throw new UnauthorizedException('Challenge MFA inválido ou expirado.');
    }

    // Lockout por conta, checado ANTES de avaliar o fator — mesma regra do
    // login por senha: durante a janela de bloqueio o atacante nao recebe
    // feedback de acerto ou erro. O bloqueio pode ter sido armado pela senha
    // ou pelo proprio segundo fator; para o desafio, tanto faz.
    if (
      challenge.user.loginLockedUntil &&
      challenge.user.loginLockedUntil.getTime() > Date.now()
    ) {
      await this.auditSecondFactorFailure(challenge.user, {
        factor: factor.type,
        context: 'login',
        reason: 'account_locked',
        ipRef: challenge.ipRef,
      });
      throw new UnauthorizedException(
        'Conta temporariamente bloqueada por excesso de tentativas. Tente novamente mais tarde.',
      );
    }

    let prepared: PreparedFactor;
    try {
      prepared = await this.prepareFactor(challenge.userId, factor);
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        await this.registerFailedSecondFactor({
          user: challenge.user,
          factor: factor.type,
          context: 'login',
          challenge: { id: challenge.id, ipRef: challenge.ipRef },
        });
      }
      throw error;
    }
    const consumedAt = new Date();

    await this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, challenge.user.tenantId, challenge.userId);
      const claimed = await tx.mfaLoginChallenge.updateMany({
        where: {
          id: challenge.id,
          tokenHash,
          authVersion: challenge.authVersion,
          consumedAt: null,
          expiresAt: { gt: consumedAt },
          user: {
            authVersion: challenge.authVersion,
            status: UserStatus.ACTIVE,
          },
        },
        data: { consumedAt },
      });
      if (claimed.count !== 1) {
        throw new UnauthorizedException('Challenge MFA já foi consumido.');
      }

      await this.consumePreparedFactor(
        tx,
        challenge.userId,
        prepared,
        challenge.user,
      );
      // Segundo fator correto zera o contador, como a senha correta zera o
      // dela: as falhas que sobraram eram desta mesma pessoa errando o dedo.
      if (
        challenge.user.failedLoginAttempts > 0 ||
        challenge.user.loginLockedUntil
      ) {
        await tx.user.updateMany({
          where: { id: challenge.user.id, tenantId: challenge.user.tenantId },
          data: { failedLoginAttempts: 0, loginLockedUntil: null },
        });
      }
      await tx.auditLog.create({
        data: {
          tenantId: challenge.user.tenantId,
          branchId: challenge.user.branchId,
          userId: challenge.user.id,
          action: 'auth.login',
          entity: 'auth',
          entityId: challenge.user.id,
          metadata: {
            mfa: true,
            factor: prepared.kind,
            /*
             * A COLUNA JA E O PSEUDONIMO — nao ha mais o que pseudonimizar.
             *
             * Antes esta linha lia o endereco em texto claro da coluna e o
             * transformava aqui, o que deixava a trilha correta e a tabela
             * errada sobre o mesmo dado. Agora a transformacao acontece na
             * escrita do desafio, e a auditoria apenas carrega adiante o que ja
             * chegou pseudonimizado.
             */
            ipRef: challenge.ipRef,
          },
        },
      });
    });

    return {
      user: challenge.user,
      remember: challenge.remember,
      verifiedAt: Math.floor(consumedAt.getTime() / 1000),
    };
  }

  async stepUp(actor: JwtPayload, factor: VerifyMfaFactorDto) {
    const subject = {
      id: actor.sub,
      tenantId: actor.tenantId,
      branchId: actor.branchId,
    };
    const verifiedAt = await this.verifySubjectFactor(
      subject,
      factor,
      (tx, kind) =>
        this.createAudit(tx, actor, 'auth.mfa_step_up', { factor: kind }),
    );
    return { verifiedAt };
  }

  /**
   * O GERENTE CONFIRMA NA TELA DO CAIXA (10/11/2026; trava revista em 11/11).
   *
   * So TOTP (o codigo de recuperacao e do titular e nao se digita na tela de
   * outra pessoa), e o passo de tempo do TOTP e consumido: o mesmo codigo nao
   * aprova duas vezes.
   *
   * O CODIGO ERRADO AQUI NAO TOCA A TRAVA DE LOGIN DO GERENTE. Na primeira
   * versao esta rota reusava `verifySubjectFactor`, e qualquer sessao (um
   * garcom) trancava o login do dono com dez codigos errados - a mesma
   * alavanca de negacao de servico que o AUTH-04 desarmou, agora entre
   * pessoas. A falha volta como resultado (a trilha de quem pediu), e a trava
   * e so das APROVACOES (`ApprovalGrantService.approvalsLock`).
   */
  /*
   * CODIGO JA USADO NAO E PALPITE (11/11/2026). O gerente que aprova duas
   * coisas seguidas (desconto e taxa da mesma entrega), ou que acabou de entrar
   * com o codigo da tela do app, digita o MESMO codigo dentro dos 30 s. Ele e
   * valido, mas o passo de tempo ja foi consumido: responder "codigo errado" e
   * contar na trava das aprovacoes mentia e trancava o par por engano. Aqui:
   * - recusado o TOTP, confere-se se ele seria valido SEM `afterTimeStep` (a
   *   mesma tolerancia) e de um passo ja consumido. Se for, `reused`: 401
   *   `MFA_CODE_ALREADY_USED`, trilha propria, fora das contagens da trava;
   * - a corrida de dois pedidos com o mesmo codigo novo (o segundo perde o
   *   consumo do passo dentro da transacao) recebe a MESMA resposta.
   * O codigo repetido NUNCA aprova: a resposta e sempre recusa.
   *
   * POR QUE NAO ABRE ORACULO. So recebe esta resposta o palpite IGUAL a um
   * codigo valido cujo passo ja foi gasto - e esse codigo ja nao vale para
   * nada (nunca vai aprovar, e o proximo passo e outro numero). Saber que "o
   * 123456 de agora ha pouco ja foi usado" nao ajuda a acertar o proximo. Todo
   * outro palpite continua `MFA_FACTOR_INVALID` e continua contando na trava.
   * So nesta rota: o login e o step-up proprio ficam como estao.
   *
   * RODA DENTRO DA TRANSACAO DE QUEM APROVA (serializada por gerente em
   * `ApprovalGrantService.approve`) e DEVOLVE o resultado em vez de lancar:
   * a linha da falha precisa ficar commitada mesmo com a recusa.
   */
  async verifyApproverCodeWithin(
    tx: Prisma.TransactionClient,
    approver: { id: string; tenantId: string; branchId: string | null },
    code: string,
  ): Promise<
    | { kind: 'ok' }
    | { kind: 'invalid'; error: UnauthorizedException }
    | { kind: 'reused' }
  > {
    let prepared: PreparedFactor;
    try {
      prepared = await this.prepareFactor(
        approver.id,
        { type: MfaFactorType.TOTP, code },
        tx,
      );
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      if (await this.isSpentTotp(tx, approver.id, code)) {
        return { kind: 'reused' };
      }
      return { kind: 'invalid', error };
    }
    await this.lockUser(tx, approver.tenantId, approver.id);
    try {
      await this.consumePreparedFactor(tx, approver.id, prepared, approver);
    } catch (error) {
      // A corrida: outro pedido gastou este passo entre a leitura e o consumo.
      if (error instanceof UnauthorizedException) return { kind: 'reused' };
      throw error;
    }
    return { kind: 'ok' };
  }

  /** O TOTP seria valido sem `afterTimeStep`, e o passo dele ja foi gasto. */
  private async isSpentTotp(
    client: Prisma.TransactionClient,
    userId: string,
    code: string,
  ): Promise<boolean> {
    if (!/^\d{6}$/.test(code)) return false;
    const credential = await client.multiFactorCredential.findUnique({
      where: { userId },
    });
    if (!credential || credential.lastUsedTimeStep === null) return false;
    const verification = await this.totp.verify({
      secret: this.crypto.decrypt(userId, credential),
      token: code,
      epochTolerance: TOTP_EPOCH_TOLERANCE,
    });
    return (
      verification.valid &&
      BigInt(verification.timeStep) <= credential.lastUsedTimeStep
    );
  }

  private async verifySubjectFactor(
    subject: { id: string; tenantId: string; branchId: string | null },
    factor: VerifyMfaFactorDto,
    onVerified: (
      tx: Prisma.TransactionClient,
      kind: PreparedFactor['kind'],
    ) => Promise<unknown>,
  ): Promise<number> {
    /*
     * O LOCKOUT E LIDO ANTES DE AVALIAR O FATOR — espelho do que
     * `completeLoginChallenge` ja faz.
     *
     * Ate 03/09/2026 esta rota so ALIMENTAVA o contador da conta e nunca o
     * CONSULTAVA: com `loginLockedUntil` 15 minutos no futuro, o step-up
     * seguia avaliando o codigo e devolvendo `verifiedAt`. Nem aqui nem em
     * `AuthService.stepUp` (que confere `requireDirectAccountSession` e
     * `findAuthUserById`, e este so filtra `status !== ACTIVE`) alguem lia a
     * coluna. Tres danos vinham dai, todos na rota que guarda dinheiro:
     *
     *   1. a adivinhacao de TOTP que o AUTH-04 fechou no login continuava
     *      aberta aqui — so restava o throttle de 5/min por IP, o mesmo que
     *      rotacao de endereco derrota (ver `MFA_CHALLENGE_MAX_ATTEMPTS`);
     *   2. o lockout virava alavanca de NEGACAO DE SERVICO: quem sequestrou
     *      uma sessao errava dez codigos de step-up, re-armava 15 minutos de
     *      bloqueio do LOGIN e repetia — o titular nao entrava para revogar a
     *      sessao do atacante. Antes do AUTH-04 um step-up errado nao
     *      encostava na conta; foi a ligacao nova que criou a alavanca, e
     *      recusar durante a janela e o que a desarma;
     *   3. o step-up CERTO nao zerava nada, entao o residuo de falhas migrava
     *      para a porta de login.
     *
     * A chave e a COMPOSTA `tenantId_id`, a mesma de `account-lockout.ts`:
     * `User` e tenant-scoped e uma leitura por id puro dependeria de o uuid
     * nunca colidir entre inquilinos.
     */
    const account = await this.prisma.user.findUnique({
      where: { tenantId_id: { tenantId: subject.tenantId, id: subject.id } },
      select: { failedLoginAttempts: true, loginLockedUntil: true },
    });
    if (!account) {
      throw new UnauthorizedException('Sessão revogada.');
    }
    if (
      account.loginLockedUntil &&
      account.loginLockedUntil.getTime() > Date.now()
    ) {
      await this.auditSecondFactorFailure(subject, {
        factor: factor.type,
        context: 'step_up',
        reason: 'account_locked',
        ipRef: null,
      });
      // No step-up a sessao ja provou identidade: dizer ao titular que a conta
      // esta trancada, e por quanto tempo, e o comportamento certo (nao ha
      // oraculo aqui — o oraculo e o login, que continua generico). Sem o
      // codigo, a tela caia em "a confirmacao expirou, tente de novo" — falso,
      // e a repeticao gastava o contador do bloqueio.
      throw new UnauthorizedException({
        statusCode: 401,
        code: 'ACCOUNT_TEMPORARILY_LOCKED',
        message:
          'Conta temporariamente bloqueada por excesso de tentativas. Tente novamente mais tarde.',
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((account.loginLockedUntil.getTime() - Date.now()) / 1000),
        ),
      });
    }

    let prepared: PreparedFactor;
    try {
      prepared = await this.prepareFactor(subject.id, factor);
    } catch (error) {
      // O step-up e a mesma superficie de adivinhacao do login (throttle por
      // IP, 5/min): quem tem uma sessao sequestrada e tenta escalar para o
      // dinheiro tambem gasta o contador da conta.
      if (error instanceof UnauthorizedException) {
        await this.registerFailedSecondFactor({
          user: subject,
          factor: factor.type,
          context: 'step_up',
        });
      }
      throw error;
    }
    const verifiedAt = Math.floor(Date.now() / 1000);

    await this.prisma.$transaction(async (tx) => {
      await this.lockUser(tx, subject.tenantId, subject.id);
      await this.consumePreparedFactor(tx, subject.id, prepared, subject);
      // Segundo fator correto zera o contador, aqui como no login por senha e
      // no `completeLoginChallenge`: as falhas que sobraram eram desta mesma
      // pessoa errando o dedo, e deixa-las de pe faria o residuo do step-up
      // vencer o titular na porta de login.
      if (account.failedLoginAttempts > 0 || account.loginLockedUntil) {
        await tx.user.updateMany({
          where: { id: subject.id, tenantId: subject.tenantId },
          data: { failedLoginAttempts: 0, loginLockedUntil: null },
        });
      }
      await onVerified(tx, prepared.kind);
    });

    return verifiedAt;
  }

  private async prepareFactor(
    userId: string,
    factor: VerifyMfaFactorDto,
    // A aprovacao do gerente le DENTRO da transacao serializada: pela conexao
    // de fora, transacoes na fila da trava esgotariam o pool.
    client: Pick<
      Prisma.TransactionClient,
      'multiFactorCredential' | 'mfaRecoveryCode'
    > = this.prisma,
  ): Promise<PreparedFactor> {
    const credential = await client.multiFactorCredential.findUnique({
      where: { userId },
    });
    if (!credential) {
      throw new UnauthorizedException('MFA não está habilitado.');
    }

    if (factor.type === MfaFactorType.TOTP) {
      if (!/^\d{6}$/.test(factor.code)) {
        throw fatorInvalido('Código MFA inválido.');
      }
      const secret = this.crypto.decrypt(userId, credential);
      const verification = await this.totp.verify({
        secret,
        token: factor.code,
        epochTolerance: TOTP_EPOCH_TOLERANCE,
        ...(credential.lastUsedTimeStep === null
          ? {}
          : { afterTimeStep: Number(credential.lastUsedTimeStep) }),
      });
      if (!verification.valid) {
        throw fatorInvalido('Código MFA inválido ou já utilizado.');
      }
      return {
        kind: 'totp',
        previousTimeStep: credential.lastUsedTimeStep,
        nextTimeStep: BigInt(verification.timeStep),
        ...(this.crypto.needsRotation(credential.keyVersion)
          ? { rotatedEnvelope: this.crypto.encrypt(userId, secret) }
          : {}),
      };
    }

    if (factor.type !== MfaFactorType.RECOVERY) {
      throw fatorInvalido('Fator MFA inválido.');
    }

    const normalized = this.normalizeRecoveryCode(factor.code);
    if (!/^[A-F0-9]{20}$/.test(normalized)) {
      throw recuperacaoInvalida('Código de recuperação inválido.');
    }
    const candidates = await client.mfaRecoveryCode.findMany({
      where: { userId, usedAt: null },
      select: { id: true, codeHash: true },
      take: RECOVERY_CODE_COUNT,
    });
    for (const candidate of candidates) {
      try {
        if (await argon2.verify(candidate.codeHash, normalized)) {
          return { kind: 'recovery', recoveryCodeId: candidate.id };
        }
      } catch {
        // Hash corrompido não reduz a validação a um caminho inseguro.
      }
    }
    throw recuperacaoInvalida('Código de recuperação inválido.');
  }

  private async consumePreparedFactor(
    tx: Prisma.TransactionClient,
    userId: string,
    prepared: PreparedFactor,
    actor: {
      tenantId: string;
      branchId: string | null;
      id?: string;
      sub?: string;
    },
  ) {
    if (prepared.kind === 'totp') {
      const consumed = await tx.multiFactorCredential.updateMany({
        where: {
          userId,
          lastUsedTimeStep: prepared.previousTimeStep,
        },
        data: {
          lastUsedTimeStep: prepared.nextTimeStep,
          ...(prepared.rotatedEnvelope ?? {}),
        },
      });
      if (consumed.count !== 1) {
        throw new UnauthorizedException('Código MFA já foi utilizado.');
      }
      return;
    }

    const consumed = await tx.mfaRecoveryCode.updateMany({
      where: {
        id: prepared.recoveryCodeId,
        userId,
        usedAt: null,
      },
      data: { usedAt: new Date() },
    });
    if (consumed.count !== 1) {
      throw new UnauthorizedException(
        'Código de recuperação já foi utilizado.',
      );
    }

    await tx.auditLog.create({
      data: {
        tenantId: actor.tenantId,
        branchId: actor.branchId,
        userId: actor.id ?? actor.sub ?? userId,
        action: 'auth.mfa_recovery_code_used',
        entity: 'User',
        entityId: userId,
      },
    });
  }

  /**
   * O SEGUNDO FATOR ERRADO CUSTA TRES COISAS: uma tentativa no desafio, uma
   * falha na conta e uma linha na trilha. Ver `MFA_CHALLENGE_MAX_ATTEMPTS`.
   *
   * Tudo aqui e best-effort: a resposta ja e um 401, e falha de banco no
   * contador nao pode promove-la a 500 — a mesma regra de
   * `registerFailedPasswordAttempt`. Falhar ABERTO no contador do desafio,
   * porem, nao existe: se o incremento nao pode ser lido, o desafio e tratado
   * como esgotado, nunca como ilimitado.
   */
  private async registerFailedSecondFactor(input: {
    user: { id: string; tenantId: string; branchId: string | null };
    factor: MfaFactorType;
    context: 'login' | 'step_up';
    challenge?: { id: string; ipRef: string | null };
  }) {
    let challengeAttempts: number | null = null;
    let challengeInvalidated = false;
    if (input.challenge) {
      try {
        const updated = await this.prisma.mfaLoginChallenge.update({
          where: { id: input.challenge.id },
          data: { attempts: { increment: 1 } },
          select: { attempts: true },
        });
        challengeAttempts = updated.attempts;
      } catch {
        // Desafio ja sumiu (consumido ou apagado em paralelo) ou banco fora:
        // esgotado, nunca ilimitado.
        challengeAttempts = MFA_CHALLENGE_MAX_ATTEMPTS;
      }
      if (challengeAttempts >= MFA_CHALLENGE_MAX_ATTEMPTS) {
        try {
          const removed = await this.prisma.mfaLoginChallenge.deleteMany({
            where: { id: input.challenge.id, consumedAt: null },
          });
          challengeInvalidated = removed.count > 0;
        } catch {
          challengeInvalidated = false;
        }
      }
    }

    const outcome = await registerFailedAuthAttempt(
      this.prisma,
      accountLockoutPolicy(this.configService),
      input.user,
    );

    await this.auditSecondFactorFailure(input.user, {
      factor: input.factor,
      context: input.context,
      reason: outcome.lockedNow ? 'invalid_factor_lockout' : 'invalid_factor',
      challengeAttempts,
      challengeInvalidated,
      accountAttempts: outcome.attempts,
      lockedNow: outcome.lockedNow,
      ipRef: input.challenge?.ipRef ?? null,
    });
  }

  /**
   * `auth.mfa_failed` — a linha que nao existia. Fora de transacao e sem
   * lancar: e trilha de uma recusa, e a recusa ja esta decidida.
   */
  private async auditSecondFactorFailure(
    user: { id: string; tenantId: string; branchId: string | null },
    metadata: {
      factor: MfaFactorType;
      context: 'login' | 'step_up';
      reason: 'invalid_factor' | 'invalid_factor_lockout' | 'account_locked';
      challengeAttempts?: number | null;
      challengeInvalidated?: boolean;
      accountAttempts?: number;
      lockedNow?: boolean;
      ipRef: string | null;
    },
  ) {
    authSecuritySignals.record('mfa_failure');
    if (metadata.lockedNow) authSecuritySignals.record('account_lockout');
    await this.prisma.auditLog
      .create({
        data: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          userId: user.id,
          action: 'auth.mfa_failed',
          entity: 'auth',
          entityId: user.id,
          metadata: {
            factor: metadata.factor,
            context: metadata.context,
            reason: metadata.reason,
            challengeAttempts: metadata.challengeAttempts ?? null,
            challengeInvalidated: metadata.challengeInvalidated ?? false,
            accountAttempts: metadata.accountAttempts ?? null,
            lockedNow: metadata.lockedNow ?? false,
            ipRef: metadata.ipRef,
          },
        },
      })
      .catch(() => {
        /* trilha e best-effort — a recusa ja aconteceu */
      });
  }

  private generateRecoveryCodes() {
    return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
      const plain = randomBytes(RECOVERY_CODE_BYTES)
        .toString('hex')
        .toUpperCase();
      return plain.match(/.{1,5}/g)?.join('-') ?? plain;
    });
  }

  private hashRecoveryCodes(codes: string[]) {
    return Promise.all(
      codes.map((code) =>
        argon2.hash(this.normalizeRecoveryCode(code), RECOVERY_HASH_OPTIONS),
      ),
    );
  }

  private normalizeRecoveryCode(code: string) {
    return code.replace(/-/g, '').trim().toUpperCase();
  }

  private hashOpaqueToken(raw: string) {
    return createHash('sha256').update(raw).digest('hex');
  }

  private identityRef(value: string) {
    return pseudonymousOperationalRef(
      value,
      this.configService.get<string>('LOG_PSEUDONYM_KEY'),
    );
  }

  private createAudit(
    tx: Prisma.TransactionClient,
    actor: JwtPayload,
    action: string,
    metadata?: Prisma.InputJsonValue,
  ) {
    return tx.auditLog.create({
      data: {
        tenantId: actor.tenantId,
        branchId: actor.branchId,
        userId: actor.sub,
        action,
        entity: 'User',
        entityId: actor.sub,
        metadata,
      },
    });
  }

  private async lockUser(
    tx: Prisma.TransactionClient,
    tenantId: string,
    userId: string,
  ) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id"
      FROM "User"
      WHERE "id" = ${userId}
        AND "tenantId" = ${tenantId}
      FOR UPDATE
    `);
    if (rows.length !== 1) {
      throw new UnauthorizedException('Usuário não encontrado.');
    }
  }
}
