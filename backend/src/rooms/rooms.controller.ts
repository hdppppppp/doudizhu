import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { AuthGuard, CurrentUser, type User } from '../auth/auth.guard';
import { RoomsService } from './rooms.service';

// Authentication runs before conditional reads, including 304 responses. Hash
// the exact wire representation so the client can also verify its disk cache.
function conditional(data: unknown, response: Response, previous?: string) {
  const tag = '"' + createHash('sha256').update(JSON.stringify(data)).digest('hex') + '"';
  response.setHeader('ETag', tag);
  response.setHeader('Cache-Control', 'private, no-cache');
  response.vary('Authorization');
  if (previous?.split(',').some(value => [tag, 'W/' + tag, '*'].includes(value.trim()))) {
    response.status(304);
    return;
  }
  return data;
}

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
  async history(@CurrentUser() user: User, @Res({ passthrough: true }) response: Response,
    @Query('mode') mode?: string, @Query('before') before?: string, @Headers('if-none-match') previous?: string) {
    return conditional(await this.rooms.history(user, mode, before), response, previous);
  }

  @Get('history/:gameId/replay')
  async replay(@CurrentUser() user: User, @Param('gameId') gameId: string,
    @Res({ passthrough: true }) response: Response, @Headers('if-none-match') previous?: string) {
    return conditional(await this.rooms.replay(user, gameId), response, previous);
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
