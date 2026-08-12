import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Ip,
  NotFoundException,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import type { CookieOptions, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { AuthService } from './auth.service';
import type { JwtPayload } from './auth.types';
import { CurrentUser } from './decorators/current-user.decorator';
import { PublicRoute } from './decorators/public-route.decorator';
import { LoginDto } from './dto/login.dto';
import {
  CompleteAccountActionDto,
  RequestPasswordResetDto,
} from './dto/account-action.dto';
import {
  CompleteMfaLoginDto,
  ConfirmMfaEnrollmentDto,
  StartMfaEnrollmentDto,
  VerifyMfaFactorDto,
} from './dto/mfa.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { StepUpGuard } from './guards/step-up.guard';
import { SuperAdminGuard } from './guards/super-admin.guard';
import { MfaService } from './mfa.service';
import { IdentityActionService } from './identity-action.service';
import { parseDurationMs } from './duration.util';

const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';
const PERSISTENCE_COOKIE = 'session_persistent';
const CSRF_COOKIE = 'csrf_token';
const REFRESH_PATH = '/api/auth';
const DEFAULT_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

@SkipHttpIdempotency({
  reason: 'AUTH_PROTOCOL',
  justification:
    'Rotas de sessao alteram cookies ou consomem tokens de identidade; o receipt de corpo nao reproduz Set-Cookie com seguranca.',
})
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
    private readonly mfaService: MfaService,
    private readonly identityActions: IdentityActionService,
  ) {}

  @PublicRoute(
    'Recuperacao de senha: por definicao chamada por quem NAO consegue autenticar. ' +
      'Resposta uniforme (nao revela se o e-mail existe) e teto de 3/min por IP.',
  )
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('password-reset/request')
  requestPasswordReset(@Body() dto: RequestPasswordResetDto, @Ip() ip: string) {
    return this.identityActions.requestPasswordReset(dto.email, ip);
  }

  @PublicRoute(
    'Conclusao de acao de identidade (definir senha/ativar conta) pelo destinatario ' +
      'do e-mail, que ainda nao tem sessao. Autenticada pelo token de uso unico do link.',
  )
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('account-action/complete')
  completeAccountAction(@Body() dto: CompleteAccountActionDto) {
    return this.identityActions.complete(dto.token, dto.password);
  }

  private cookieBase(): CookieOptions {
    const isProd = this.configService.get<string>('NODE_ENV') === 'production';
    const configuredSameSite = this.configService.get<
      'lax' | 'strict' | 'none'
    >('AUTH_COOKIE_SAME_SITE');
    const sameSite = configuredSameSite ?? (isProd ? 'none' : 'lax');
    const partitioned =
      this.configService.get<string>('AUTH_COOKIE_PARTITIONED') === 'true';

    return {
      httpOnly: true,
      sameSite,
      secure: isProd || sameSite === 'none' || partitioned,
      ...(partitioned ? { partitioned: true } : {}),
    };
  }

  /**
   * "Manter conectado" so cumpre a promessa se o cookie viver tanto quanto o
   * refresh token persistido; por isso ambos derivam de JWT_REFRESH_EXPIRES_IN.
   */
  private cookieMaxAgeMs() {
    return parseDurationMs(
      this.configService.get<string>('JWT_REFRESH_EXPIRES_IN'),
      DEFAULT_COOKIE_MAX_AGE_MS,
    );
  }

  private setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
    persistent: boolean,
  ) {
    const base = this.cookieBase();
    const csrfToken = randomBytes(32).toString('base64url');
    const maxAge = this.cookieMaxAgeMs();

    res.cookie(ACCESS_COOKIE, accessToken, {
      ...base,
      path: '/',
      ...(persistent ? { maxAge } : {}),
    });
    res.cookie(REFRESH_COOKIE, refreshToken, {
      ...base,
      path: REFRESH_PATH,
      ...(persistent ? { maxAge } : {}),
    });
    res.cookie(PERSISTENCE_COOKIE, persistent ? '1' : '0', {
      ...base,
      path: REFRESH_PATH,
      ...(persistent ? { maxAge } : {}),
    });
    res.cookie(CSRF_COOKIE, csrfToken, {
      ...base,
      httpOnly: false,
      path: '/',
      ...(persistent ? { maxAge } : {}),
    });

    return csrfToken;
  }

  private setAccessCookie(
    res: Response,
    accessToken: string,
    persistent: boolean,
  ) {
    res.cookie(ACCESS_COOKIE, accessToken, {
      ...this.cookieBase(),
      path: '/',
      ...(persistent ? { maxAge: this.cookieMaxAgeMs() } : {}),
    });
  }

  private clearAuthCookies(res: Response) {
    const base = this.cookieBase();
    res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
    res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_PATH });
    res.clearCookie(PERSISTENCE_COOKIE, { ...base, path: REFRESH_PATH });
    res.clearCookie(CSRF_COOKIE, { ...base, httpOnly: false, path: '/' });
  }

  @PublicRoute(
    'Porta de entrada da sessao: exigir JWT aqui tornaria impossivel obter um. ' +
      'Protegida por teto de 5/min por IP, mensagem unica e hash-isca no caminho ' +
      'sem senha real (nao vaza existencia de conta por conteudo nem por tempo).',
  )
  // Anti-brute-force: no maximo 5 tentativas de login por minuto por IP.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(
      dto.email,
      dto.password,
      dto.remember === true,
      ip,
    );
    if (result.mfaRequired) {
      this.clearAuthCookies(res);
      return result;
    }

    const { accessToken, refreshToken, user } = result;
    const csrfToken = this.setAuthCookies(
      res,
      accessToken,
      refreshToken,
      dto.remember === true,
    );
    return { mfaRequired: false, user, csrfToken };
  }

  @PublicRoute(
    'Segundo fator do login: o usuario ainda nao tem token de acesso, so o ' +
      'challengeToken emitido no primeiro fator, que e o que autentica esta chamada.',
  )
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Post('mfa/login/complete')
  async completeMfaLogin(
    @Body() dto: CompleteMfaLoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, remember, user } =
      await this.authService.completeMfaLogin(dto.challengeToken, dto);
    const csrfToken = this.setAuthCookies(
      res,
      accessToken,
      refreshToken,
      remember,
    );
    return { user, csrfToken };
  }

  @UseGuards(JwtAuthGuard)
  @Get('mfa')
  mfaStatus(@CurrentUser() user: JwtPayload) {
    return this.mfaService.status(user.sub);
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'O inicio do cadastro MFA retorna segredo TOTP one-time que nao pode ser armazenado no receipt generico.',
  })
  @Post('mfa/enrollment')
  startMfaEnrollment(
    @CurrentUser() user: JwtPayload,
    @Body() dto: StartMfaEnrollmentDto,
  ) {
    return this.mfaService.startEnrollment(user.sub, dto.currentPassword);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  @SkipHttpIdempotency({
    reason: 'AUTH_PROTOCOL',
    justification:
      'A confirmacao MFA consome fator e limpa cookies; replay apenas do corpo nao reproduziria os cabecalhos de sessao.',
  })
  @Post('mfa/enrollment/confirm')
  async confirmMfaEnrollment(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ConfirmMfaEnrollmentDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.mfaService.confirmEnrollment(user.sub, dto.code);
    this.clearAuthCookies(res);
    return result;
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard)
  @Post('mfa/step-up')
  async stepUp(
    @CurrentUser() user: JwtPayload,
    @Body() dto: VerifyMfaFactorDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, verifiedAt } = await this.authService.stepUp(
      user,
      dto,
    );
    this.setAccessCookie(
      res,
      accessToken,
      req.cookies?.[PERSISTENCE_COOKIE] === '1',
    );
    return { success: true, verifiedAt };
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard, StepUpGuard)
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A regeneracao devolve codigos de recuperacao exibidos uma unica vez e nao pode persistir esses segredos no receipt.',
  })
  @Post('mfa/recovery-codes/regenerate')
  regenerateRecoveryCodes(@CurrentUser() user: JwtPayload) {
    return this.mfaService.regenerateRecoveryCodes(user);
  }

  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard, StepUpGuard)
  @Delete('mfa')
  async disableMfa(
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.mfaService.disable(user);
    this.clearAuthCookies(res);
    return result;
  }

  /**
   * Super-admin "entra" como um usuario de qualquer cliente.
   * Substitui a sessao atual pelos cookies do alvo. Sempre auditado.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard, SuperAdminGuard, StepUpGuard)
  @Post('impersonate')
  async impersonate(
    @Body() body: { userId?: string; reason?: string },
    @CurrentUser() actor: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.configService.get(key),
    );
    if (!release.IMPERSONATION_ENABLED) {
      // The initial beta must not advertise whether support impersonation is
      // merely disabled or unavailable. SUP-01 owns the eventual safe model.
      throw new NotFoundException();
    }
    const { accessToken, refreshToken, user } =
      await this.authService.impersonate(
        String(body?.userId ?? ''),
        actor,
        body?.reason,
      );
    const csrfToken = this.setAuthCookies(
      res,
      accessToken,
      refreshToken,
      false,
    );
    return { user, impersonating: true, csrfToken };
  }

  @PublicRoute(
    'Renovacao de sessao: e chamada JUSTAMENTE quando o access token expirou, ' +
      'entao exigir um seria contraditorio. Autenticada pelo cookie de refresh, ' +
      'que rotaciona a cada uso e cuja reapresentacao revoga a familia inteira.',
  )
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  async refresh(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const current = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    const persistent = req.cookies?.[PERSISTENCE_COOKIE] === '1';
    const { accessToken, refreshToken, user } =
      await this.authService.refresh(current);
    const csrfToken = this.setAuthCookies(
      res,
      accessToken,
      refreshToken,
      persistent,
    );
    return { user, csrfToken };
  }

  @PublicRoute(
    'Encerrar sessao precisa funcionar com token ja expirado ou invalido — caso ' +
      'contrario o usuario fica preso numa sessao que nao consegue derrubar. ' +
      'Opera apenas sobre o refresh apresentado e sempre limpa os cookies.',
  )
  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const current = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    await this.authService.logout(current);
    this.clearAuthCookies(res);
    return { success: true };
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@CurrentUser() user: JwtPayload) {
    return this.authService.getMe(user.sub);
  }
}
