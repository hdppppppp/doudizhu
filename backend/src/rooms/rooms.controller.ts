import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentUser, type User } from '../auth/auth.guard';
import { RoomsService } from './rooms.service';

@UseGuards(AuthGuard)
@Controller('v1/rooms')
export class RoomsController {
  constructor(private readonly rooms: RoomsService) {}

  @Post()
  @HttpCode(200)
  create(@CurrentUser() user: User, @Headers('x-rongxia-economy') version?: string) {
    return this.rooms.create(user,false,undefined,version === '1');
  }

  @Post('quick')
  @HttpCode(200)
  quick(@CurrentUser() user: User, @Body() body: unknown, @Headers('x-rongxia-economy') version?: string) {
    return this.rooms.create(user, true, body, version === '1');
  }

  @Get('current')
  current(@CurrentUser() user: User, @Headers('x-rongxia-economy') version?: string) {
    return this.rooms.read(user,undefined,version === '1');
  }

  @Get('history')
  history(@CurrentUser() user: User, @Query('mode') mode?: string, @Query('before') before?: string) {
    return this.rooms.history(user, mode, before);
  }

  @Get(':code')
  preview(@CurrentUser() user: User, @Param('code') code: string, @Headers('x-rongxia-economy') version?: string) {
    return this.rooms.read(user, code,version === '1');
  }

  @Post(':id/:action')
  @HttpCode(200)
  command(
    @CurrentUser() user: User, @Param('id') id: string, @Param('action') action: string,
    @Body() body: unknown, @Headers('x-rongxia-economy') version?: string,
  ) {
    return this.rooms.command(user, id, action, body,version === '1');
  }
}
