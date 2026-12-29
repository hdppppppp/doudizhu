import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { RoomsController } from './rooms.controller';
import { RoomsService } from './rooms.service';
import { RoomsLive } from './rooms-live';
import { WalletModule } from '../wallet/wallet.module';

@Module({
  imports: [DatabaseModule, AuthModule, WalletModule],
  controllers: [RoomsController],
  providers: [RoomsService, RoomsLive],
  exports: [RoomsLive],
})
export class RoomsModule {}
