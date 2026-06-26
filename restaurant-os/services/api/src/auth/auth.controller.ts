import {
  Body,
  Controller,
  Get,
  Ip,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { CookieOptions, Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { AuthService } from './auth.service';
import type { JwtPayload } from './auth.types';
import { CurrentUser } from './decorators/current-user.decorator';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { SuperAdminGuard } from './guards/super-admin.guard';

const ACCESS_COOKIE = 'access_token';
const REFRESH_COOKIE = 'refresh_token';
const PERSISTENCE_COOKIE = 'session_persistent';
const CSRF_COOKIE = 'csrf_token';
const REFRESH_PATH = '/api/auth';
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  private cookieBase(): CookieOptions {
    const isProd = this.configService.get<string>('NODE_ENV') === 'production';
    const configuredSameSite = this.configService.get<
      'lax' | 'strict' | 'none'
    >('AUTH_COOKIE_SAME_SITE');
    const sameSite = configuredSameSite ?? (isProd ? 'none' : 'lax');
    const partitioned =
      this.configService.get<string>('AUTH_COOKIE_PARTITIONED') === 'true' ||
      (isProd &&
        this.configService.get<string>('AUTH_COOKIE_PARTITIONED') !== 'false');

    return {
      httpOnly: true,
      sameSite,
      secure: isProd || sameSite === 'none' || partitioned,
      ...(partitioned ? { partitioned: true } : {}),
    };
  }

  private setAuthCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
    persistent: boolean,
  ) {
    const base = this.cookieBase();
    res.cookie(ACCESS_COOKIE, accessToken, {
      ...base,
      path: '/',
      ...(persistent ? { maxAge: COOKIE_MAX_AGE_MS } : {}),
    });
    res.cookie(REFRESH_COOKIE, refreshToken, {
      ...base,
      path: REFRESH_PATH,
      ...(persistent ? { maxAge: COOKIE_MAX_AGE_MS } : {}),
    });
    res.cookie(PERSISTENCE_COOKIE, persistent ? '1' : '0', {
      ...base,
      path: REFRESH_PATH,
      ...(persistent ? { maxAge: COOKIE_MAX_AGE_MS } : {}),
    });
    res.cookie(CSRF_COOKIE, randomBytes(32).toString('base64url'), {
      ...base,
      httpOnly: false,
      path: '/',
      ...(persistent ? { maxAge: COOKIE_MAX_AGE_MS } : {}),
    });
  }

  private clearAuthCookies(res: Response) {
    const base = this.cookieBase();
    res.clearCookie(ACCESS_COOKIE, { ...base, path: '/' });
    res.clearCookie(REFRESH_COOKIE, { ...base, path: REFRESH_PATH });
    res.clearCookie(PERSISTENCE_COOKIE, { ...base, path: REFRESH_PATH });
    res.clearCookie(CSRF_COOKIE, { ...base, httpOnly: false, path: '/' });
  }

  // Anti-brute-force: no maximo 5 tentativas de login por minuto por IP.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Ip() ip: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, user } = await this.authService.login(
      dto.email,
      dto.password,
      ip,
    );
    this.setAuthCookies(res, accessToken, refreshToken, dto.remember === true);
    return { user };
  }

  /**
   * Super-admin "entra" como um usuario de qualquer cliente.
   * Substitui a sessao atual pelos cookies do alvo. Sempre auditado.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(JwtAuthGuard, SuperAdminGuard)
  @Post('impersonate')
  async impersonate(
    @Body() body: { userId?: string },
    @CurrentUser() actor: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { accessToken, refreshToken, user } =
      await this.authService.impersonate(
        String(body?.userId ?? ''),
        actor.email,
      );
    this.setAuthCookies(res, accessToken, refreshToken, false);
    return { user, impersonating: true };
  }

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
    this.setAuthCookies(res, accessToken, refreshToken, persistent);
    return { user };
  }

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
