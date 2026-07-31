import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle, SkipThrottle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { Public } from '../security/decorators/public.decorator';
import { TurnstileService } from '../turnstile/turnstile.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    // SPRINT 4 — Turnstile soft mode (no-op si désactivé).
    private readonly turnstile: TurnstileService,
  ) {}

  // H2: all auth routes except /me are public (no JWT required)

  // 10 attempts per minute for login (brute-force protection)
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post('login')
  async login(@Body() loginDto: LoginDto, @Req() req: any) {
    // Turnstile : ne fait rien si TURNSTILE_LOGIN_ENABLED=false (flux inchangé).
    await this.turnstile.ensure('login', loginDto?.turnstileToken, req);
    return this.authService.login(loginDto);
  }

  @SkipThrottle()
  @UseGuards(JwtAuthGuard)
  @Get('me')
  async me(@Req() req: any) {
    return this.authService.me(req.user.sub);
  }

  // 5 registrations per minute per IP
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('register')
  async register(@Body() body: any, @Req() req: any) {
    const fwd = req?.headers?.['x-forwarded-for'];
    const ip = req?.ip || (Array.isArray(fwd) ? fwd[0] : fwd) || null;
    // Turnstile : ne fait rien si TURNSTILE_REGISTER_ENABLED=false (flux inchangé).
    await this.turnstile.ensure('register', body?.turnstileToken, req);
    return this.authService.register(body, ip);
  }

  // 3 verify-email attempts per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @Get('verify-email')
  async verifyEmail(@Query('token') token: string) {
    return this.authService.verifyEmail(token);
  }

  // 5 verify-email-code attempts per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('verify-email-code')
  async verifyEmailCode(@Body() body: { email: string; code: string }) {
    return this.authService.verifyEmailCode(body.email || '', body.code || '');
  }

  // 3 resend-verification-code requests per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @Post('resend-verification-code')
  async resendVerificationCode(@Body() body: { email: string }) {
    return this.authService.resendVerificationCode(body.email || '');
  }

  // 5 forgot-password requests per minute (anti-enumeration)
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('forgot-password')
  async forgotPassword(
    @Body() body: { email: string; turnstileToken?: string },
    @Req() req: any,
  ) {
    // Turnstile : ne fait rien si TURNSTILE_FORGOT_PASSWORD_ENABLED=false.
    await this.turnstile.ensure('forgot_password', body?.turnstileToken, req);
    return this.authService.forgotPassword(body.email || '');
  }

  // 5 reset-password attempts per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('reset-password')
  async resetPassword(@Body() body: { token: string; password: string }) {
    return this.authService.resetPassword(body.token, body.password);
  }

  // 10 Google OAuth attempts per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post('google')
  async googleLogin(@Body() body: { credential: string }, @Req() req: any) {
    return this.authService.googleLogin(body.credential, req?.ip);
  }

  // 10 Facebook OAuth attempts per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  @Post('facebook')
  async facebookLogin(@Body() body: { accessToken: string }, @Req() req: any) {
    return this.authService.facebookLogin(body.accessToken, req?.ip);
  }

  // 5 MFA verify attempts per minute (brute-force protection on TOTP)
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('verify-mfa')
  async verifyMfa(@Body() body: { partial_token: string; code: string }) {
    return this.authService.verifyMfa(body.partial_token, body.code);
  }

  // 3 setup-mfa requests per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 3 } })
  @Post('setup-mfa')
  async setupMfa(@Body() body: { partial_token: string }) {
    return this.authService.initMfaSetup(body.partial_token);
  }

  // 5 enable-mfa attempts per minute
  @Public()
  @Throttle({ default: { ttl: 60000, limit: 5 } })
  @Post('enable-mfa')
  async enableMfa(@Body() body: { partial_token: string; code: string }) {
    return this.authService.completeMfaSetup(body.partial_token, body.code);
  }
}
