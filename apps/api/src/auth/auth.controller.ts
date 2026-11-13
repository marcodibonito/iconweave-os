import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { z } from 'zod';
import { AuthService, type SessionStatus } from './auth.service.js';
import type { HttpRequest, HttpResponse } from './http.js';
import { clearSessionCookie, readCookie, SESSION_COOKIE, sessionCookie } from './session-cookie.js';

const loginBody = z.object({ token: z.string().min(1).max(512) });
const verifyBody = z.object({ code: z.string().regex(/^\d{6}$/, 'Il codice è di 6 cifre') });

type LoginBody = z.infer<typeof loginBody>;
type VerifyBody = z.infer<typeof verifyBody>;

interface StatusReply {
  status: SessionStatus;
}

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  /** Primo fattore: token del proprietario → sessione in attesa (10 minuti). */
  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: loginBody }) body: LoginBody,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StatusReply> {
    const session = await this.auth.login(body.token, readCookie(request.headers.cookie, SESSION_COOKIE));
    response.setHeader('Set-Cookie', sessionCookie(session.token, session.maxAgeSeconds, this.auth.cookieSecure));
    return { status: 'pending' };
  }

  /** Secondo fattore: codice TOTP → sessione attiva (12 ore) con un token nuovo. */
  @Post('verify')
  @HttpCode(200)
  async verify(
    @Body({ schema: verifyBody }) body: VerifyBody,
    @Req() request: HttpRequest,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StatusReply> {
    const session = await this.auth.verify(readCookie(request.headers.cookie, SESSION_COOKIE), body.code);
    response.setHeader('Set-Cookie', sessionCookie(session.token, session.maxAgeSeconds, this.auth.cookieSecure));
    return { status: 'active' };
  }

  /** Uscita: revoca la sessione sul server e cancella il cookie. */
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() request: HttpRequest, @Res({ passthrough: true }) response: HttpResponse): Promise<StatusReply> {
    await this.auth.logout(readCookie(request.headers.cookie, SESSION_COOKIE));
    response.setHeader('Set-Cookie', clearSessionCookie(this.auth.cookieSecure));
    return { status: 'none' };
  }

  /** Stato della sessione: nessuna, in attesa o attiva. */
  @Get('session')
  async session(@Req() request: HttpRequest): Promise<StatusReply> {
    return { status: await this.auth.status(readCookie(request.headers.cookie, SESSION_COOKIE)) };
  }
}
