import { Body, Controller, Get, HttpCode, Ip, Post, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentSession } from './auth.guard';
import { AuthService, type Session } from './auth.service';

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  register(@Body() body: unknown, @Ip() ip: string) {
    return this.auth.register(body, ip);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown, @Ip() ip: string) {
    return this.auth.login(body, ip);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentSession() session: Session) {
    return { user: session.user, expiresAt: session.expiresAt };
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(AuthGuard)
  logout(@CurrentSession() session: Session) {
    return this.auth.logout(session);
  }
}
