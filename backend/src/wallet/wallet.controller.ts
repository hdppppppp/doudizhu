import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentUser, type User } from '../auth/auth.guard';
import { WalletService } from './wallet.service';

@UseGuards(AuthGuard)
@Controller('v1/wallet')
export class WalletController {
  constructor(private readonly wallets: WalletService) {}
  @Post('activate') @HttpCode(200) activate(@CurrentUser() user: User) { return this.wallets.activate(user); }
  @Get() get(@CurrentUser() user: User) { return this.wallets.get(user); }
  @Get('entries') entries(@CurrentUser() user: User, @Query('cursor') cursor?: string) { return this.wallets.entries(user,cursor); }
  @Post('claims/daily') @HttpCode(200) daily(@CurrentUser() user: User,@Body() body: unknown) { return this.wallets.claim(user,'daily',body); }
  @Post('claims/relief') @HttpCode(200) relief(@CurrentUser() user: User,@Body() body: unknown) { return this.wallets.claim(user,'relief',body); }
  @Post('purchases') @HttpCode(200) purchase(@CurrentUser() user: User,@Body() body: unknown) { return this.wallets.purchase(user,body); }
  @Post('avatar-frame') @HttpCode(200) equipFrame(@CurrentUser() user: User,@Body() body: unknown) { return this.wallets.equipFrame(user,body); }
  @Post('recorder/start') @HttpCode(200) offlineRecorder(@CurrentUser() user: User,@Body() body: unknown) { return this.wallets.offlineRecorder(user,body); }
}
