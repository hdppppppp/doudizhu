import 'reflect-metadata';
import {
  ArgumentsHost, Catch, Controller, ExceptionFilter, Get, HttpException, Logger, Module,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response, NextFunction } from 'express';
import { AuthModule } from './auth/auth.module';
import { DatabaseModule } from './database/database.module';
import { DatabaseService } from './database/database.service';
import { RoomsModule } from './rooms/rooms.module';
import { RoomsLive } from './rooms/rooms-live';
import { WalletModule } from './wallet/wallet.module';

@Controller()
class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Get('health')
  async health() {
    try {
      await this.db.query('SELECT 1');
      return { status: 'ok' };
    } catch {
      throw new HttpException({ error: 'DATABASE_UNAVAILABLE' }, 503);
    }
  }
}

@Module({
  imports: [DatabaseModule, AuthModule, WalletModule, RoomsModule],
  controllers: [HealthController],
})
export class AppModule {}

@Catch()
class ApiFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    // Express body-parser can reject a request before Nest handles the route.
    const parserError = exception instanceof Error && 'type' in exception ? exception.type : null;
    const status = exception instanceof HttpException ? exception.getStatus() :
      parserError === 'entity.too.large' ? 413 :
        parserError === 'encoding.unsupported' || parserError === 'charset.unsupported' ? 415 : 500;
    const body = exception instanceof HttpException ? exception.getResponse() : null;
    const code = typeof body === 'object' && body && 'error' in body ? body.error : null;
    const fallback = status === 404 ? 'NOT_FOUND' : status === 413 ? 'BODY_TOO_LARGE' :
      status < 500 ? 'BAD_REQUEST' : 'INTERNAL_ERROR';
    if (status === 500) {
      // Never log HTTP bodies, SQL parameters or PostgreSQL connection strings.
      Logger.error(exception instanceof Error ? exception.name : 'Unknown error', 'HTTP');
    }
    response.status(status).json({
      error: typeof code === 'string' && /^[A-Z_]+$/.test(code) ? code : fallback,
    });
  }
}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    abortOnError: false,
    logger: ['error', 'warn'],
  });
  app.disable('x-powered-by');
  app.disable('etag');
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useBodyParser('json', { limit: '8kb' });
  app.useGlobalFilters(new ApiFilter());
  app.get(RoomsLive).attach(app.getHttpServer());
  return app;
}
